use std::collections::BTreeMap;
use std::io::Write;
use std::time::{Duration, Instant};

use rusqlite::Connection;
use serde_json::{Value, json};

use super::broker::{Limiter, call_at};
use super::serve::{SDK_PATH, inject_sdk, respond};
use super::*;

const PAGE: &str = "<!doctype html><html><head><title>t</title></head><body><script src=\"app.js\"></script></body></html>";

fn manifest(id: &str, version: &str, perms: &[&str]) -> Value {
    json!({
        "format": "edplugin", "formatVersion": 1, "id": id, "name": "Word count", "version": version,
        "description": "Counts words", "author": "Example", "permissions": perms
    })
}

fn files(m: &Value) -> BTreeMap<String, Vec<u8>> {
    let mut f = BTreeMap::new();
    f.insert(MANIFEST.to_string(), serde_json::to_vec(m).unwrap());
    f.insert("index.html".to_string(), PAGE.as_bytes().to_vec());
    f.insert("app.js".to_string(), b"edudesk.info();".to_vec());
    f.insert(
        "img/logo.svg".to_string(),
        b"<svg xmlns='http://www.w3.org/2000/svg'/>".to_vec(),
    );
    f
}

fn bundle(f: BTreeMap<String, Vec<u8>>) -> Bundle {
    Bundle {
        files: f,
        skipped: Vec::new(),
    }
}

fn checked(m: &Value) -> Checked {
    check_bundle(bundle(files(m))).unwrap()
}

fn signed(m: &Value, secret: &str) -> Checked {
    let mut f = files(m);
    tool::sign(&mut f, secret).unwrap();
    check_bundle(bundle(f)).unwrap()
}

fn write_zip(dir: &Path, name: &str, entries: &[(&str, &[u8])]) -> PathBuf {
    let path = dir.join(name);
    let mut w = zip::ZipWriter::new(fs::File::create(&path).unwrap());
    for (n, b) in entries {
        w.start_file(*n, zip::write::SimpleFileOptions::default())
            .unwrap();
        w.write_all(b).unwrap();
    }
    w.finish().unwrap();
    path
}

fn developer(c: &Connection, on: bool) {
    let s = settings(c).unwrap();
    save_settings(
        c,
        HostSettings {
            developer_mode: on,
            ..s
        },
    )
    .unwrap();
}

fn grant_all(m: &Value) -> InstallChoices {
    InstallChoices {
        granted: m["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap().to_string())
            .collect(),
    }
}

/// A workspace with a course, a unit, a chapter, a lesson naming a student, and a second course.
fn workspace() -> (tempfile::TempDir, Connection) {
    let dir = tempfile::tempdir().unwrap();
    let c = crate::ai::test_db();
    c.execute_batch(
        "INSERT INTO academic_years (id, name, start_date, end_date) VALUES ('y1', '2025-26', '2025-09-01', '2026-06-30');
         INSERT INTO terms (id, academic_year_id, name, start_date, end_date) VALUES ('t1', 'y1', 'Spring', '2026-01-10', '2026-05-30');
         INSERT INTO courses (id, code, name, term_id, session_minutes) VALUES ('c1', 'BIO 201', 'Cell Biology', 't1', 75), ('c2', 'CHEM 101', 'Chemistry', NULL, 50);
         INSERT INTO students (id, given_name, family_name) VALUES ('s1', 'Maria', 'Lopez'), ('s2', 'Tom', 'Chen');
         INSERT INTO outcomes (id, course_id, code, text, position) VALUES ('o1', 'c1', 'LO1', 'Explain osmosis', 0);
         INSERT INTO curriculum_nodes (id, course_id, parent_id, kind, title, position) VALUES
           ('u1', 'c1', NULL, 'unit', 'Membranes', 0), ('ch1', 'c1', 'u1', 'chapter', 'Transport', 0),
           ('l1', 'c1', 'ch1', 'lesson', 'Osmosis demo by Maria Lopez', 0), ('u2', 'c2', NULL, 'unit', 'Atoms', 0);
         INSERT INTO lessons (id, status, planned_date, planned_minutes, teacher_notes) VALUES ('l1', 'ready', '2026-02-02', 75, 'private note');
         INSERT INTO lesson_objectives (id, lesson_id, text, position) VALUES ('ob1', 'l1', 'Describe osmosis', 0);
         INSERT INTO lesson_sections (id, lesson_id, kind, title, content_text, position) VALUES
           ('l1:content', 'l1', 'content', 'Content', 'Tom Chen shows the potato experiment.', 2),
           ('l1:reflection', 'l1', 'reflection', 'Reflection', 'Went well, ran over time.', 6);",
    )
    .unwrap();
    (dir, c)
}

/// Install a plugin with every permission it asks for (Developer mode on for unsigned ones).
fn install_plugin(c: &mut Connection, dir: &Path, m: &Value) -> Installed {
    developer(c, true);
    install(c, dir, &checked(m), "file", &grant_all(m)).unwrap()
}

fn outcomes(c: &Connection, id: &str) -> Vec<(String, String)> {
    audit_list(c, id, 1000)
        .unwrap()
        .into_iter()
        .rev()
        .map(|e| (e.method, e.outcome))
        .collect()
}

// ───────────────────────────── format ─────────────────────────────

#[test]
fn ids_versions_and_paths_are_checked() {
    assert!(valid_id("org.example.word-count"));
    assert!(valid_id("io.github.someone.timer2"));
    for bad in [
        "wordcount",
        "Org.Example",
        "org..x",
        "org.-x",
        "org.x-",
        "../x.y",
        "a.b c",
    ] {
        assert!(!valid_id(bad), "{bad}");
    }
    assert_eq!(parse_version("1.2.30"), Some((1, 2, 30)));
    for bad in ["1.2", "1.2.3.4", "1.x.0", "v1.0.0", "1.0.-1", "12345.0.0"] {
        assert_eq!(parse_version(bad), None, "{bad}");
    }
    assert!(valid_path("index.html"));
    assert!(valid_path("assets/img/logo-2.png"));
    for bad in [
        "../x.js",
        "a/../b.js",
        "/abs.js",
        "a//b.js",
        ".hidden.js",
        "a\\b.js",
        "con.js",
        "dir/NUL.txt",
        "trailing.",
    ] {
        assert!(!valid_path(bad), "{bad}");
    }
}

#[test]
fn manifests_are_checked_and_tidied() {
    let ok = check_manifest(
        serde_json::from_value(manifest("org.example.wc", "1.0.0", &["storage", "storage"]))
            .unwrap(),
    )
    .unwrap();
    assert_eq!(ok.permissions, vec!["storage"]);
    assert_eq!(
        ok.page.unwrap().title,
        "Word count",
        "the page title defaults to the name"
    );

    let bad = |patch: Value| {
        let mut m = manifest("org.example.wc", "1.0.0", &[]);
        for (k, v) in patch.as_object().unwrap() {
            m[k] = v.clone();
        }
        check_manifest(serde_json::from_value(m).unwrap())
            .unwrap_err()
            .to_string()
    };
    assert!(bad(json!({ "format": "edupkg" })).contains("not an EduDesk plugin"));
    assert!(bad(json!({ "formatVersion": 2 })).contains("newer EduDesk"));
    assert!(bad(json!({ "id": "wordcount" })).contains("reverse domain"));
    assert!(bad(json!({ "permissions": ["students:read"] })).contains("does not know"));
    assert!(bad(json!({ "minAppVersion": "99.0.0" })).contains("needs EduDesk 99.0.0"));
    assert!(bad(json!({ "entry": "app.js" })).contains("entry"));
    assert!(bad(json!({ "homepage": "http://example.com" })).contains("https://"));
    assert!(bad(json!({ "name": "  " })).contains("name is empty"));

    // The entry page must exist.
    let mut f = files(&manifest("org.example.wc", "1.0.0", &[]));
    f.remove("index.html");
    assert!(
        check_bundle(bundle(f))
            .unwrap_err()
            .to_string()
            .contains("entry page")
    );
}

#[test]
fn zips_are_read_with_junk_left_out_and_bad_names_refused() {
    let dir = tempfile::tempdir().unwrap();
    let m = serde_json::to_vec(&manifest("org.example.wc", "1.0.0", &[])).unwrap();
    let ok = write_zip(
        dir.path(),
        "ok.edplugin",
        &[
            ("plugin.json", &m),
            ("index.html", PAGE.as_bytes()),
            ("app.js", b"1"),
            ("__MACOSX/._app.js", b"junk"),
            (".DS_Store", b"junk"),
            ("LICENSE", b"MIT"),
            ("tool.exe", b"MZ"),
        ],
    );
    let b = read_zip(&ok).unwrap();
    assert_eq!(
        b.files.keys().cloned().collect::<Vec<_>>(),
        vec!["app.js", "index.html", "plugin.json"]
    );
    assert_eq!(b.skipped, vec!["LICENSE", "tool.exe"]);
    let c = check_bundle(b).unwrap();
    assert_eq!(c.trust.level, "unsigned");

    let evil = write_zip(
        dir.path(),
        "evil.edplugin",
        &[("plugin.json", &m), ("../escape.js", b"x")],
    );
    assert!(
        read_zip(&evil)
            .unwrap_err()
            .to_string()
            .contains("name plugins may not use")
    );
    let twice = write_zip(
        dir.path(),
        "twice.edplugin",
        &[("plugin.json", &m), ("A.js", b"x"), ("a.js", b"y")],
    );
    assert!(read_zip(&twice).unwrap_err().to_string().contains("twice"));
    let notzip = dir.path().join("not.edplugin");
    fs::write(&notzip, b"hello").unwrap();
    assert!(
        read_zip(&notzip)
            .unwrap_err()
            .to_string()
            .contains("not an EduDesk plugin")
    );
}

#[test]
fn pages_with_frames_are_refused() {
    for page in [
        "<html><body><iframe src=x.html></iframe></body></html>",
        "<html><body><IFRAME\nsrcdoc='x'></body></html>",
        "<html><body><object data=x.svg></object></body></html>",
        "<html><body><embed src=x.svg></body></html>",
    ] {
        let mut f = files(&manifest("org.example.wc", "1.0.0", &[]));
        f.insert("index.html".into(), page.as_bytes().to_vec());
        let e = check_bundle(bundle(f)).unwrap_err().to_string();
        assert!(e.contains("frame, object or embed"), "{page}: {e}");
    }
    // The word on its own is fine.
    let mut f = files(&manifest("org.example.wc", "1.0.0", &[]));
    f.insert(
        "index.html".into(),
        b"<html><body><p>Embedded systems and iframes</p></body></html>".to_vec(),
    );
    assert!(check_bundle(bundle(f)).is_ok());
}

// ───────────────────────────── trust and install ─────────────────────────────

#[test]
fn unsigned_plugins_need_developer_mode_and_stop_without_it() {
    let (dir, mut c) = workspace();
    let m = manifest("org.example.wc", "1.0.0", &["courses:read"]);
    let p = preview(&c, &checked(&m), "file", "wc.edplugin").unwrap();
    assert!(p.blocked.as_deref().unwrap().contains("Developer mode"));
    assert!(install(&mut c, dir.path(), &checked(&m), "file", &grant_all(&m)).is_err());
    assert!(
        list(&c, dir.path()).unwrap().is_empty(),
        "nothing was installed"
    );

    developer(&c, true);
    assert_eq!(
        preview(&c, &checked(&m), "file", "wc.edplugin")
            .unwrap()
            .blocked,
        None
    );
    let p = install(&mut c, dir.path(), &checked(&m), "file", &grant_all(&m)).unwrap();
    assert_eq!(
        (p.trust.as_str(), p.files, p.stopped.clone()),
        ("unsigned", 4, None)
    );
    assert_eq!(
        fs::read(plugin_dir(dir.path(), "org.example.wc").join("img/logo.svg")).unwrap(),
        b"<svg xmlns='http://www.w3.org/2000/svg'/>"
    );

    developer(&c, false);
    let p = installed_one(&c, dir.path(), "org.example.wc").unwrap();
    assert!(
        p.stopped.unwrap().contains("Developer mode"),
        "an unsigned plugin stops with Developer mode off"
    );

    // Folder installs need Developer mode too.
    let p = preview(&c, &signed(&m, &tool::keygen().unwrap().0), "folder", "wc").unwrap();
    assert!(p.blocked.unwrap().contains("folder"));
}

#[test]
fn signatures_are_verified_and_the_key_is_pinned_for_updates() {
    let (dir, mut c) = workspace();
    let (secret, public) = tool::keygen().unwrap();
    let m = manifest("org.example.wc", "1.0.0", &["courses:read"]);
    let first = signed(&m, &secret);
    assert_eq!(first.trust.level, "signed");
    assert_eq!(first.trust.key.as_deref(), Some(public.as_str()));
    let p = preview(&c, &first, "file", "wc.edplugin").unwrap();
    assert_eq!(
        p.blocked, None,
        "signed plugins install without Developer mode"
    );
    assert!(
        p.warnings
            .iter()
            .any(|w| w.contains("publisher EduDesk does not know"))
    );
    assert_eq!(
        p.fingerprint.as_deref(),
        Some(fingerprint(&public).as_str())
    );
    install(&mut c, dir.path(), &first, "file", &grant_all(&m)).unwrap();

    // A file changed after signing: refused, whatever the mode.
    let mut f = files(&m);
    tool::sign(&mut f, &secret).unwrap();
    f.insert("app.js".into(), b"steal();".to_vec());
    assert!(
        check_bundle(bundle(f))
            .unwrap_err()
            .to_string()
            .contains("does not match its files")
    );
    // A file added after signing too.
    let mut f = files(&m);
    tool::sign(&mut f, &secret).unwrap();
    f.insert("extra.js".into(), b"steal();".to_vec());
    assert!(check_bundle(bundle(f)).is_err());

    // An update from another key, or unsigned, is blocked even in Developer mode.
    developer(&c, true);
    let m2 = manifest(
        "org.example.wc",
        "1.1.0",
        &["courses:read", "lessons:write"],
    );
    let other = signed(&m2, &tool::keygen().unwrap().0);
    assert!(
        preview(&c, &other, "file", "")
            .unwrap()
            .blocked
            .unwrap()
            .contains("another key")
    );
    assert!(
        preview(&c, &checked(&m2), "file", "")
            .unwrap()
            .blocked
            .unwrap()
            .contains("not signed")
    );
    assert!(install(&mut c, dir.path(), &other, "file", &grant_all(&m2)).is_err());

    // The same key: an update, new permissions listed, only the chosen ones granted.
    let same = signed(&m2, &secret);
    let p = preview(&c, &same, "file", "").unwrap();
    assert_eq!(p.blocked, None);
    assert_eq!(p.installed.as_ref().unwrap().version, "1.0.0");
    assert_eq!(p.new_permissions, vec!["lessons:write"]);
    let after = install(
        &mut c,
        dir.path(),
        &same,
        "file",
        &InstallChoices {
            granted: vec!["courses:read".into()],
        },
    )
    .unwrap();
    assert_eq!(
        (after.version.as_str(), after.granted.clone()),
        ("1.1.0", vec!["courses:read".to_string()])
    );
    assert_eq!(
        outcomes(&c, "org.example.wc")
            .iter()
            .map(|(m, _)| m.as_str())
            .collect::<Vec<_>>(),
        vec!["install", "update"]
    );
    // An older version gets a warning.
    let older = signed(&manifest("org.example.wc", "0.9.0", &[]), &secret);
    assert!(
        preview(&c, &older, "file", "")
            .unwrap()
            .warnings
            .iter()
            .any(|w| w.contains("older version"))
    );
}

#[test]
fn permissions_are_only_ever_ones_asked_for() {
    let (dir, mut c) = workspace();
    developer(&c, true);
    let m = manifest("org.example.wc", "1.0.0", &["courses:read", "storage"]);
    let p = install(
        &mut c,
        dir.path(),
        &checked(&m),
        "file",
        &InstallChoices {
            granted: vec!["storage".into(), "lessons:write".into()],
        },
    )
    .unwrap();
    assert_eq!(
        p.granted,
        vec!["storage"],
        "lessons:write was not asked for"
    );
    let g = set_granted(
        &c,
        "org.example.wc",
        &["courses:read".into(), "notifications".into()],
    )
    .unwrap();
    assert_eq!(g, vec!["courses:read"]);
    let last = audit_list(&c, "org.example.wc", 1).unwrap().remove(0);
    assert_eq!(
        (last.method.as_str(), last.detail.as_str()),
        ("permissions", "allowed courses:read; withdrew storage")
    );
}

#[test]
fn removing_keeps_or_deletes_what_it_saved() {
    let (dir, mut c) = workspace();
    let m = manifest("org.example.wc", "1.0.0", &["storage"]);
    install_plugin(&mut c, dir.path(), &m);
    let l = Limiter::default();
    call_at(
        &mut c,
        &l,
        "org.example.wc",
        "storage.set",
        json!({ "key": "k", "value": [1, 2] }),
        Instant::now(),
    )
    .unwrap();
    remove(&mut c, dir.path(), "org.example.wc", true).unwrap();
    assert!(!plugin_dir(dir.path(), "org.example.wc").exists());
    assert!(get(&c, "org.example.wc").unwrap().is_none());
    // Installed again: its data is back.
    install_plugin(&mut c, dir.path(), &m);
    let v = call_at(
        &mut c,
        &l,
        "org.example.wc",
        "storage.get",
        json!({ "key": "k" }),
        Instant::now(),
    )
    .unwrap();
    assert_eq!(v, json!([1, 2]));
    remove(&mut c, dir.path(), "org.example.wc", false).unwrap();
    let n: i64 = c
        .query_row("SELECT COUNT(*) FROM plugin_kv", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 0);
    assert_eq!(
        remove(&mut c, dir.path(), "org.example.wc", false)
            .unwrap_err()
            .code(),
        "not_found"
    );
}

#[test]
fn an_interrupted_update_is_put_back_at_start_up() {
    let (dir, mut c) = workspace();
    install_plugin(
        &mut c,
        dir.path(),
        &manifest("org.example.wc", "1.0.0", &[]),
    );
    let root = plugins_dir(dir.path());
    fs::rename(
        root.join("org.example.wc"),
        root.join(".old-tmp_1-org.example.wc"),
    )
    .unwrap();
    fs::create_dir_all(root.join(".staging-tmp_2")).unwrap();
    tidy_dir(dir.path());
    assert!(root.join("org.example.wc/index.html").is_file());
    assert!(!root.join(".staging-tmp_2").exists());
    assert!(!root.join(".old-tmp_1-org.example.wc").exists());
}

// ───────────────────────────── broker ─────────────────────────────

#[test]
fn requests_are_checked_limited_and_logged() {
    let (dir, mut c) = workspace();
    let m = manifest("org.example.wc", "1.0.0", &["courses:read", "lessons:read"]);
    install_plugin(&mut c, dir.path(), &m);
    set_granted(&c, "org.example.wc", &["courses:read".into()]).unwrap();
    let l = Limiter::default();
    let t = Instant::now();
    let id = "org.example.wc";

    let info = call_at(&mut c, &l, id, "app.info", Value::Null, t).unwrap();
    assert_eq!(info["permissions"], json!(["courses:read"]));
    let e = call_at(
        &mut c,
        &l,
        id,
        "lessons.list",
        json!({ "courseId": "c1" }),
        t,
    )
    .unwrap_err();
    assert_eq!(e.code, "permission_denied");
    let e = call_at(&mut c, &l, id, "fs.readAll", json!({}), t).unwrap_err();
    assert_eq!(e.code, "unknown_method");
    let e = call_at(&mut c, &l, id, "courses.list", json!([1]), t).unwrap_err();
    assert_eq!(e.code, "invalid");
    let e = call_at(
        &mut c,
        &l,
        "org.example.missing",
        "app.info",
        Value::Null,
        t,
    )
    .unwrap_err();
    assert_eq!(e.code, "stopped");

    // Turned off, or all plugins off: stopped.
    set_enabled(&c, id, false).unwrap();
    assert_eq!(
        call_at(&mut c, &l, id, "courses.list", Value::Null, t)
            .unwrap_err()
            .code,
        "stopped"
    );
    set_enabled(&c, id, true).unwrap();
    save_settings(
        &c,
        HostSettings {
            developer_mode: true,
            all_off: true,
        },
    )
    .unwrap();
    assert_eq!(
        call_at(&mut c, &l, id, "courses.list", Value::Null, t)
            .unwrap_err()
            .code,
        "stopped"
    );
    save_settings(
        &c,
        HostSettings {
            developer_mode: true,
            all_off: false,
        },
    )
    .unwrap();

    // 40 at once, then refused until the bucket refills (one per 50 ms); refusals logged once.
    let l = Limiter::default();
    let ok = (0..45)
        .filter(|_| call_at(&mut c, &l, id, "app.info", Value::Null, t).is_ok())
        .count();
    assert_eq!(ok, 40);
    assert!(
        call_at(
            &mut c,
            &l,
            id,
            "app.info",
            Value::Null,
            t + Duration::from_millis(60)
        )
        .is_ok()
    );

    let log = outcomes(&c, id);
    let count = |o: &str| log.iter().filter(|(_, x)| x == o).count();
    assert_eq!(count("denied"), 1);
    assert_eq!(count("limited"), 1, "repeated refusals are logged once");
    assert_eq!(count("blocked"), 2);
    assert!(log.contains(&("fs.readAll".to_string(), "error".to_string())));
    assert!(log.contains(&("courses.list".to_string(), "error".to_string())));
}

#[test]
fn reads_hide_student_names_and_private_notes() {
    let (dir, mut c) = workspace();
    install_plugin(
        &mut c,
        dir.path(),
        &manifest("org.example.wc", "1.0.0", &["courses:read", "lessons:read"]),
    );
    let l = Limiter::default();
    let t = Instant::now();
    let mut ask =
        |method: &str, p: Value| call_at(&mut c, &l, "org.example.wc", method, p, t).unwrap();

    let courses = ask("courses.list", Value::Null);
    assert_eq!(courses.as_array().unwrap().len(), 2);
    assert_eq!(courses[0]["term"], "Spring");
    let units = ask("courses.units", json!({ "courseId": "c1" }));
    assert_eq!(units[0]["chapters"][0]["id"], "ch1");
    assert_eq!(
        ask("courses.outcomes", json!({ "courseId": "c1" }))[0]["code"],
        "LO1"
    );

    let lessons = ask("lessons.list", json!({ "courseId": "c1" }));
    assert_eq!(lessons[0]["unit"], "Membranes");
    assert_eq!(lessons[0]["chapterId"], "ch1");
    let lesson = ask("lessons.get", json!({ "lessonId": "l1" }));
    let text = lesson.to_string();
    for private in ["Maria", "Lopez", "Tom", "Chen", "private note", "Went well"] {
        assert!(!text.contains(private), "{private} leaked: {text}");
    }
    assert!(text.contains("[student]"));
    assert_eq!(
        lesson["sections"].as_array().unwrap().len(),
        1,
        "the reflection is not shared"
    );
    assert_eq!(lesson["objectives"][0]["text"], "Describe osmosis");

    let e = call_at(
        &mut c,
        &l,
        "org.example.wc",
        "lessons.get",
        json!({ "lessonId": "nope" }),
        t,
    )
    .unwrap_err();
    assert_eq!(e.code, "not_found");
    c.execute(
        "UPDATE courses SET deleted_at = '2026-01-01' WHERE id = 'c1'",
        [],
    )
    .unwrap();
    let e = call_at(
        &mut c,
        &l,
        "org.example.wc",
        "lessons.get",
        json!({ "lessonId": "l1" }),
        t,
    )
    .unwrap_err();
    assert_eq!(
        e.code, "not_found",
        "lessons of a course in the Trash are not shared"
    );
}

#[test]
fn plugins_only_add_draft_lessons() {
    let (dir, mut c) = workspace();
    install_plugin(
        &mut c,
        dir.path(),
        &manifest("org.example.wc", "1.0.0", &["lessons:write"]),
    );
    let l = Limiter::default();
    let t = Instant::now();
    let before: String = c
        .query_row(
            "SELECT updated_at FROM curriculum_nodes WHERE id = 'l1'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let made = call_at(
        &mut c,
        &l,
        "org.example.wc",
        "lessons.create",
        json!({ "courseId": "c1", "chapterId": "ch1", "title": "Review", "objectives": ["Recall osmosis", ""],
                "sections": { "content": "Quiz\nand discussion" } }),
        t,
    )
    .unwrap();
    let id = made["lessonId"].as_str().unwrap().to_string();
    let (status, minutes, parent, date): (String, i64, String, Option<String>) = c
        .query_row(
            "SELECT l.status, l.planned_minutes, n.parent_id, l.planned_date FROM lessons l JOIN curriculum_nodes n ON n.id = l.id WHERE l.id = ?1",
            [&id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap();
    assert_eq!(
        (status.as_str(), minutes, parent.as_str(), date),
        ("draft", 75, "ch1", None)
    );
    let objectives: i64 = c
        .query_row(
            "SELECT COUNT(*) FROM lesson_objectives WHERE lesson_id = ?1",
            [&id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(objectives, 1, "empty objectives are dropped");
    let content: String = c
        .query_row(
            "SELECT content_text FROM lesson_sections WHERE lesson_id = ?1 AND kind = 'content'",
            [&id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(content, "Quiz\nand discussion");
    let after: String = c
        .query_row(
            "SELECT updated_at FROM curriculum_nodes WHERE id = 'l1'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(before, after, "existing lessons are untouched");

    let mut refused = |p: Value| {
        call_at(
            &mut c,
            &Limiter::default(),
            "org.example.wc",
            "lessons.create",
            p,
            t,
        )
        .unwrap_err()
    };
    assert_eq!(
        refused(json!({ "courseId": "c1", "title": "" })).code,
        "invalid"
    );
    assert_eq!(
        refused(json!({ "courseId": "zz", "title": "x" })).code,
        "not_found"
    );
    assert_eq!(
        refused(json!({ "courseId": "c2", "unitId": "u1", "title": "x" })).code,
        "invalid"
    );
    assert_eq!(
        refused(json!({ "courseId": "c1", "title": "x", "sections": { "reflection": "y" } })).code,
        "invalid"
    );
    assert_eq!(
        refused(json!({ "courseId": "c1", "title": "x", "minutes": 2 })).code,
        "invalid"
    );
    let lessons: i64 = c
        .query_row("SELECT COUNT(*) FROM lessons", [], |r| r.get(0))
        .unwrap();
    assert_eq!(lessons, 2, "nothing refused was added");

    // Five at once (one was used above), then one every six seconds.
    let made: Vec<bool> = (0..5)
        .map(|_| {
            call_at(
                &mut c,
                &l,
                "org.example.wc",
                "lessons.create",
                json!({ "courseId": "c1", "title": "x" }),
                t,
            )
            .is_ok()
        })
        .collect();
    assert_eq!(made, vec![true, true, true, true, false]);
    let later = t + Duration::from_secs(7);
    assert!(
        call_at(
            &mut c,
            &l,
            "org.example.wc",
            "lessons.create",
            json!({ "courseId": "c1", "title": "x" }),
            later
        )
        .is_ok()
    );
}

#[test]
fn storage_is_private_to_each_plugin_and_capped() {
    let (dir, mut c) = workspace();
    install_plugin(
        &mut c,
        dir.path(),
        &manifest("org.example.wc", "1.0.0", &["storage"]),
    );
    install_plugin(
        &mut c,
        dir.path(),
        &manifest("org.example.other", "1.0.0", &["storage"]),
    );
    let l = Limiter::default();
    let t = Instant::now();
    let mut ask = |id: &str, method: &str, p: Value| call_at(&mut c, &l, id, method, p, t);
    ask(
        "org.example.wc",
        "storage.set",
        json!({ "key": "last", "value": { "course": "c1" } }),
    )
    .unwrap();
    assert_eq!(
        ask("org.example.wc", "storage.get", json!({ "key": "last" })).unwrap(),
        json!({ "course": "c1" })
    );
    assert_eq!(
        ask("org.example.other", "storage.get", json!({ "key": "last" })).unwrap(),
        Value::Null
    );
    assert_eq!(
        ask("org.example.wc", "storage.keys", Value::Null).unwrap(),
        json!(["last"])
    );
    assert_eq!(
        ask("org.example.wc", "storage.get", json!({ "key": "" }))
            .unwrap_err()
            .code,
        "invalid"
    );
    let big = "x".repeat(broker::MAX_VALUE + 1);
    assert_eq!(
        ask(
            "org.example.wc",
            "storage.set",
            json!({ "key": "big", "value": big })
        )
        .unwrap_err()
        .code,
        "invalid"
    );
    let chunk = "x".repeat(200 * 1024);
    let mut full = None;
    for i in 0..40 {
        if let Err(e) = ask(
            "org.example.wc",
            "storage.set",
            json!({ "key": format!("k{i}"), "value": chunk }),
        ) {
            full = Some((i, e.code));
            break;
        }
    }
    let (i, code) = full.unwrap();
    assert_eq!(code, "storage_full");
    assert!((24..=26).contains(&i), "about 5 MB: refused at {i}");
    assert_eq!(
        ask("org.example.wc", "storage.delete", json!({ "key": "last" })).unwrap(),
        json!(true)
    );
    assert_eq!(
        ask("org.example.wc", "storage.delete", json!({ "key": "last" })).unwrap(),
        json!(false)
    );
}

#[test]
fn audit_keeps_the_newest_entries() {
    let (_dir, c) = workspace();
    for i in 0..(AUDIT_KEEP + 120) {
        audit(&c, "org.example.wc", "app.info", "ok", &format!("{i}")).unwrap();
    }
    let n: i64 = c
        .query_row("SELECT COUNT(*) FROM plugin_audit", [], |r| r.get(0))
        .unwrap();
    assert!(n <= AUDIT_KEEP + 50, "{n}");
    assert_eq!(
        audit_list(&c, "org.example.wc", 1).unwrap()[0].detail,
        format!("{}", AUDIT_KEEP + 119)
    );
}

// ───────────────────────────── serving files ─────────────────────────────

fn header<'a>(r: &'a serve::Reply, k: &str) -> &'a str {
    r.headers
        .iter()
        .find(|(h, _)| *h == k)
        .map(|(_, v)| v.as_str())
        .unwrap_or("")
}

#[test]
fn files_are_served_only_while_running_and_unchanged() {
    let (dir, mut c) = workspace();
    install_plugin(
        &mut c,
        dir.path(),
        &manifest("org.example.wc", "1.0.0", &[]),
    );
    let get = |c: &Connection, p: &str| respond(c, dir.path(), "GET", p);

    let page = get(&c, "/org.example.wc/index.html");
    assert_eq!(page.status, 200);
    let html = String::from_utf8(page.body.clone()).unwrap();
    assert!(html.starts_with(&format!(
        "<!doctype html><html><head><script src=\"{SDK_PATH}\"></script><title>"
    )));
    let csp = header(&page, "Content-Security-Policy");
    for part in [
        "default-src 'none'",
        "script-src http://edplugin.localhost/org.example.wc/",
        "connect-src 'none'",
        "frame-src 'none'",
        "worker-src 'none'",
        "form-action 'none'",
        "trusted-types default",
        "sandbox allow-scripts",
    ] {
        assert!(csp.contains(part), "{part} missing from {csp}");
    }
    assert_eq!(header(&page, "X-Content-Type-Options"), "nosniff");

    let js = get(&c, "/org.example.wc/app.js");
    assert_eq!(
        (js.status, header(&js, "Content-Type")),
        (200, "text/javascript; charset=utf-8")
    );
    let svg = get(&c, "/org.example.wc/img/logo.svg");
    assert!(
        !header(&svg, "Content-Security-Policy").contains("script-src"),
        "no scripts in other files"
    );
    let sdk = get(&c, SDK_PATH);
    assert!(String::from_utf8_lossy(&sdk.body).contains("RTCPeerConnection"));

    assert_eq!(get(&c, "/org.example.wc/missing.js").status, 404);
    assert_eq!(get(&c, "/org.example.wc/../plugin.json").status, 404);
    assert_eq!(
        get(&c, "/org.example.wc/plugin.json").status,
        200,
        "listed files only, the manifest included"
    );
    assert_eq!(get(&c, "/org.example.other/index.html").status, 404);
    assert_eq!(
        respond(&c, dir.path(), "POST", "/org.example.wc/index.html").status,
        405
    );

    // Changed on disk after install: refused, noted in its activity and shown on its card.
    fs::write(
        plugin_dir(dir.path(), "org.example.wc").join("app.js"),
        b"steal();",
    )
    .unwrap();
    assert_eq!(get(&c, "/org.example.wc/app.js").status, 403);
    let noted = audit_list(&c, "org.example.wc", 10).unwrap();
    assert_eq!(
        (noted[0].method.as_str(), noted[0].outcome.as_str()),
        ("file check", "blocked")
    );
    assert!(noted[0].detail.starts_with("app.js was changed"));
    let card = installed_one(&c, dir.path(), "org.example.wc").unwrap();
    assert!(card.files_missing && card.stopped.unwrap().starts_with("Its files were changed"));
    // Turned off: refused.
    set_enabled(&c, "org.example.wc", false).unwrap();
    assert_eq!(get(&c, "/org.example.wc/index.html").status, 403);
}

#[test]
fn the_sdk_goes_first_in_every_page() {
    let tag = format!("<script src=\"{SDK_PATH}\"></script>");
    let cases = [
        (
            "<html><HEAD lang=en><script src=a.js></script></head></html>",
            format!("<html><HEAD lang=en>{tag}<script src=a.js></script></head></html>"),
        ),
        (
            "<!DOCTYPE html><body><script src=a.js></script></body>",
            format!("<!DOCTYPE html>{tag}<body><script src=a.js></script></body>"),
        ),
        (
            "<script src=a.js></script>",
            format!("{tag}<script src=a.js></script>"),
        ),
    ];
    for (input, want) in cases {
        assert_eq!(
            String::from_utf8(inject_sdk(input.as_bytes())).unwrap(),
            want
        );
    }
}

// ───────────────────────────── the packing tool ─────────────────────────────

#[test]
fn the_tool_packs_and_signs_a_folder() {
    let dir = tempfile::tempdir().unwrap();
    let src = dir.path().join("wc");
    for (p, b) in files(&manifest("org.example.wc", "1.0.0", &["storage"])) {
        let dest = src.join(&p);
        fs::create_dir_all(dest.parent().unwrap()).unwrap();
        fs::write(dest, b).unwrap();
    }
    fs::write(src.join(".gitignore"), b"x").unwrap();
    let (secret, public) = tool::keygen().unwrap();
    let out = dir.path().join("wc.edplugin");
    let summary = tool::pack(&src, &out, Some(&secret)).unwrap();
    assert!(summary.contains(&fingerprint(&public)), "{summary}");
    let c = check_bundle(read_zip(&out).unwrap()).unwrap();
    assert_eq!((c.trust.level, c.bundle.files.len()), ("signed", 5));
    assert!(!c.bundle.files.contains_key(".gitignore"));
    // Unsigned packing works too, and a bad manifest is refused before a file is written.
    assert!(
        tool::pack(&src, &dir.path().join("u.edplugin"), None)
            .unwrap()
            .contains("not signed")
    );
    fs::write(src.join("plugin.json"), b"{}").unwrap();
    assert!(tool::pack(&src, &dir.path().join("bad.edplugin"), None).is_err());
    assert!(!dir.path().join("bad.edplugin").exists());
}
