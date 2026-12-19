use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write as _};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};

use ed25519_dalek::SigningKey;
use serde_json::json;

use super::tool::{build, sign_index};
use super::*;

/// An answer: status, extra headers, body.
type Answer = (u16, Vec<(String, String)>, Vec<u8>);
type Files = Arc<Mutex<HashMap<String, Answer>>>;

/// A web server on this computer that answers from a table of paths; anything else is a 404.
#[derive(Clone)]
struct Server {
    base: String,
    files: Files,
    seen: Arc<Mutex<Vec<String>>>,
}

impl Server {
    fn start() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        let files: Files = Arc::default();
        let seen: Arc<Mutex<Vec<String>>> = Arc::default();
        let (f, s) = (files.clone(), seen.clone());
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { continue };
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut first = String::new();
                if reader.read_line(&mut first).is_err() {
                    continue;
                }
                let mut head = first.clone();
                loop {
                    let mut l = String::new();
                    if reader.read_line(&mut l).unwrap_or(0) == 0 || l == "\r\n" {
                        break;
                    }
                    head.push_str(&l);
                }
                s.lock().unwrap().push(head);
                let path = first.split_whitespace().nth(1).unwrap_or("/").to_string();
                let answer = f.lock().unwrap().get(&path).cloned();
                let (status, headers, body) =
                    answer.unwrap_or((404, Vec::new(), b"not here".to_vec()));
                let mut out = format!(
                    "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n",
                    body.len()
                );
                for (k, v) in headers {
                    out.push_str(&format!("{k}: {v}\r\n"));
                }
                out.push_str("\r\n");
                let _ = stream.write_all(out.as_bytes());
                let _ = stream.write_all(&body);
            }
        });
        Server { base, files, seen }
    }

    fn put(&self, path: &str, body: impl Into<Vec<u8>>) {
        self.files
            .lock()
            .unwrap()
            .insert(path.into(), (200, Vec::new(), body.into()));
    }

    fn redirect(&self, path: &str, to: &str) {
        self.files.lock().unwrap().insert(
            path.into(),
            (302, vec![("Location".into(), to.into())], Vec::new()),
        );
    }

    fn url(&self, path: &str) -> Url {
        Url::parse(&format!("{}{path}", self.base)).unwrap()
    }
}

fn key(n: u8) -> String {
    B64.encode([n; 32])
}

fn sha(b: &[u8]) -> String {
    hex(&Sha256::digest(b))
}

fn entry(id: &str, kind: &str, file: &str, bytes: &[u8]) -> serde_json::Value {
    json!({
        "id": id, "kind": kind, "title": format!("Title {id}"), "summary": "A summary",
        "subjects": ["Biology", "biology", "Chemistry"], "levels": ["Grade 10"], "language": "en",
        "licence": "CC BY 4.0", "author": "A school", "version": "1.0.0",
        "file": file, "size": bytes.len(), "sha256": sha(bytes)
    })
}

fn index_json(updated: &str, entries: Vec<serde_json::Value>) -> Vec<u8> {
    serde_json::to_vec(&json!({
        "format": "edlibrary", "formatVersion": 1, "name": "Science Department",
        "description": "Shared by the science teachers", "homepage": "https://example.org/",
        "updated": updated, "entries": entries
    }))
    .unwrap()
}

/// Publish a signed library at `/lib/` on `s`.
fn publish(s: &Server, index: &[u8], secret: &str) {
    s.put("/lib/index.json", index.to_vec());
    s.put("/lib/index.json.sig", sign_index(index, secret).unwrap());
}

const PKG: &[u8] = b"pretend this is a course package";

#[test]
fn signatures_cover_every_byte_of_the_index() {
    let ix = index_json(
        "2026-12-01T10:00:00Z",
        vec![entry("bio", "package", "bio.edupkg", PKG)],
    );
    let sig = sign_index(&ix, &key(1)).unwrap();
    let public = verify_index(&ix, &sig).unwrap();
    assert_eq!(
        public,
        B64.encode(SigningKey::from_bytes(&[1; 32]).verifying_key().to_bytes())
    );
    // One changed byte, an added space, or another key's signature: all refused.
    let mut changed = ix.clone();
    let at = changed.iter().position(|&b| b == b'S').unwrap();
    changed[at] = b's';
    assert!(
        verify_index(&changed, &sig)
            .unwrap_err()
            .to_string()
            .contains("does not match")
    );
    let mut spaced = ix.clone();
    spaced.push(b' ');
    assert!(verify_index(&spaced, &sig).is_err());
    let mut other: SignatureFile = serde_json::from_slice(&sig).unwrap();
    other.public_key = B64.encode(SigningKey::from_bytes(&[9; 32]).verifying_key().to_bytes());
    assert!(verify_index(&ix, &serde_json::to_vec(&other).unwrap()).is_err());
    other.algorithm = "rsa".into();
    assert!(
        verify_index(&ix, &serde_json::to_vec(&other).unwrap())
            .unwrap_err()
            .to_string()
            .contains("unknown signature type")
    );
    assert!(verify_index(&ix, b"not json").is_err());
}

#[test]
fn an_index_is_checked_entry_by_entry() {
    let ok = parse_index(&index_json(
        "2026-12-01T10:00:00+01:00",
        vec![
            entry("bio", "package", "files/bio.edupkg", PKG),
            entry(
                "count",
                "plugin",
                "https://cdn.example.org/count.edplugin?v=2",
                b"zip",
            ),
        ],
    ))
    .unwrap();
    assert_eq!(ok.name, "Science Department");
    assert_eq!(ok.updated.to_rfc3339(), "2026-12-01T09:00:00+00:00");
    // Repeated subjects (any case) are listed once.
    assert_eq!(ok.entries[0].subjects, vec!["Biology", "Chemistry"]);

    let refused = |e: serde_json::Value| {
        parse_index(&index_json("2026-12-01T10:00:00Z", vec![e]))
            .unwrap_err()
            .to_string()
    };
    let mut e = entry("bio", "course", "bio.edupkg", PKG);
    assert!(refused(e.clone()).contains("kind"));
    e = entry("bio", "package", "bio.zip", PKG);
    assert!(refused(e).contains("not a .edupkg file"));
    e = entry("bio", "plugin", "bio.edupkg", PKG);
    assert!(refused(e).contains("not a .edplugin file"));
    e = entry("Bio Course", "package", "bio.edupkg", PKG);
    assert!(refused(e).contains("id"));
    e = entry("bio", "package", "bio.edupkg", PKG);
    e["sha256"] = json!("abc");
    assert!(refused(e.clone()).contains("SHA-256"));
    e["sha256"] = json!(sha(PKG));
    e["size"] = json!(0);
    assert!(refused(e.clone()).contains("size"));
    e["kind"] = json!("plugin");
    e["file"] = json!("x.edplugin");
    e["size"] = json!(MAX_PLUGIN + 1);
    assert!(refused(e.clone()).contains("size"));
    e = entry("bio", "package", "bio.edupkg", PKG);
    e["title"] = json!("  ");
    assert!(refused(e.clone()).contains("title is empty"));
    e["title"] = json!("Bell\u{7}");
    assert!(refused(e).contains("control characters"));

    let two = index_json(
        "2026-12-01T10:00:00Z",
        vec![
            entry("bio", "package", "a.edupkg", PKG),
            entry("bio", "package", "b.edupkg", PKG),
        ],
    );
    assert!(parse_index(&two).unwrap_err().to_string().contains("twice"));
    assert!(parse_index(&index_json("yesterday", vec![])).is_err());
    let mut v: serde_json::Value =
        serde_json::from_slice(&index_json("2026-12-01T10:00:00Z", vec![])).unwrap();
    v["formatVersion"] = json!(2);
    assert!(
        parse_index(&serde_json::to_vec(&v).unwrap())
            .unwrap_err()
            .to_string()
            .contains("newer EduDesk")
    );
    v["formatVersion"] = json!(1);
    v["format"] = json!("edupkg");
    assert!(parse_index(&serde_json::to_vec(&v).unwrap()).is_err());
    v["format"] = json!("edlibrary");
    v["homepage"] = json!("http://example.org");
    assert!(parse_index(&serde_json::to_vec(&v).unwrap()).is_err());
}

#[test]
fn only_https_addresses_or_this_computer() {
    let a = |s: &str| index_address(s).map(|u| u.to_string());
    assert_eq!(
        a("library.example.org").unwrap(),
        "https://library.example.org/index.json"
    );
    assert_eq!(
        a("https://example.org/science/").unwrap(),
        "https://example.org/science/index.json"
    );
    assert_eq!(
        a("https://example.org/science/catalogue.json#top").unwrap(),
        "https://example.org/science/catalogue.json"
    );
    assert_eq!(
        a("http://127.0.0.1:8000").unwrap(),
        "http://127.0.0.1:8000/index.json"
    );
    assert_eq!(
        a("http://localhost/lib").unwrap(),
        "http://localhost/lib/index.json"
    );
    assert!(a("http://example.org/lib").is_err());
    assert!(a("http://192.168.1.10/lib").is_err());
    assert!(a("ftp://example.org/lib").is_err());
    assert!(a("file:///C:/lib/index.json").is_err());
    assert!(a("https://user:secret@example.org/").is_err());
    assert!(a("   ").is_err());
    assert_eq!(
        signature_address(&index_address("https://example.org/a/").unwrap()).as_str(),
        "https://example.org/a/index.json.sig"
    );

    let e = |file: &str| Entry {
        file: file.into(),
        ..parse_index(&index_json(
            "2026-12-01T10:00:00Z",
            vec![entry("bio", "package", "bio.edupkg", PKG)],
        ))
        .unwrap()
        .entries
        .remove(0)
    };
    let https = index_address("https://example.org/lib/").unwrap();
    let local = index_address("http://127.0.0.1:9/lib/").unwrap();
    assert_eq!(
        entry_address(&https, &e("files/bio.edupkg"))
            .unwrap()
            .as_str(),
        "https://example.org/lib/files/bio.edupkg"
    );
    assert_eq!(
        entry_address(&https, &e("https://cdn.example.net/bio.edupkg"))
            .unwrap()
            .as_str(),
        "https://cdn.example.net/bio.edupkg"
    );
    assert!(entry_address(&https, &e("http://example.org/bio.edupkg")).is_err());
    assert!(entry_address(&https, &e("http://127.0.0.1/bio.edupkg")).is_err());
    assert!(entry_address(&https, &e("file:///C:/bio.edupkg")).is_err());
    assert!(entry_address(&local, &e("bio.edupkg")).is_ok());
    assert!(entry_address(&local, &e("http://example.org/bio.edupkg")).is_err());
}

#[test]
fn a_library_is_added_with_its_key_pinned_and_refreshed_only_forward() {
    let s = Server::start();
    let c = crate::ai::test_db();
    let address = index_address(&format!("{}/lib/", s.base)).unwrap();

    // Not there, then not signed: nothing is added.
    assert!(matches!(fetch(&address), Err(AppError::NotFound(_))));
    let ix = index_json(
        "2026-12-01T10:00:00Z",
        vec![entry("bio", "package", "bio.edupkg", PKG)],
    );
    s.put("/lib/index.json", ix.clone());
    assert!(
        fetch(&address)
            .unwrap_err()
            .to_string()
            .contains("not signed")
    );

    publish(&s, &ix, &key(1));
    let f = fetch(&address).unwrap();
    let p = preview(&c, &f).unwrap();
    assert_eq!((p.packages, p.plugins, p.already.clone()), (1, 0, None));
    assert_eq!(p.fingerprint, crate::plugins::fingerprint(&f.key));
    // The key the teacher saw must be the one added.
    assert!(add(&c, &f, &key(5)).is_err());
    let lib = add(&c, &f, &p.public_key).unwrap();
    assert_eq!(lib.entries.len(), 1);
    assert_eq!(lib.entries[0].downloaded, None);
    assert!(
        add(&c, &f, &p.public_key)
            .unwrap_err()
            .to_string()
            .contains("already")
    );
    assert_eq!(preview(&c, &f).unwrap().already, Some(lib.id.clone()));

    // Requests carry nothing about the teacher: a plain GET with EduDesk's name.
    let seen = s.seen.lock().unwrap().join("\n").to_lowercase();
    assert!(seen.contains("user-agent: edudesk/"));
    assert!(!seen.contains("cookie") && !seen.contains("authorization"));

    // A newer index signed by the same key is taken.
    let newer = index_json(
        "2026-12-02T10:00:00Z",
        vec![
            entry("bio", "package", "bio.edupkg", PKG),
            entry("chem", "package", "chem.edupkg", PKG),
        ],
    );
    publish(&s, &newer, &key(1));
    let lib = refresh(
        &c,
        &lib.id,
        &fetch(&address_of(&c, &lib.id).unwrap()).unwrap(),
    )
    .unwrap();
    assert_eq!(lib.entries.len(), 2);
    assert!(lib.updated.starts_with("2026-12-02T10:00:00"));

    // An older one (a replay) is refused, and so is another key; the stored copy stays.
    publish(&s, &ix, &key(1));
    let e = refresh(&c, &lib.id, &fetch(&address).unwrap())
        .unwrap_err()
        .to_string();
    assert!(e.contains("older index"), "{e}");
    publish(&s, &index_json("2026-12-09T10:00:00Z", vec![]), &key(2));
    let e = refresh(&c, &lib.id, &fetch(&address).unwrap())
        .unwrap_err()
        .to_string();
    assert!(e.contains("another key"), "{e}");
    assert_eq!(one(&c, &lib.id).unwrap().entries.len(), 2);

    // A redirect is not followed on this computer's plain http.
    s.redirect("/moved/index.json", "http://example.org/index.json");
    assert!(fetch(&s.url("/moved/index.json")).is_err());

    // Removing the library forgets what was downloaded from it.
    record_download(&c, &lib.id, &lib.entries[0].entry).unwrap();
    assert!(one(&c, &lib.id).unwrap().entries[0].downloaded.is_some());
    remove(&c, &lib.id).unwrap();
    let left: i64 = c
        .query_row("SELECT count(*) FROM community_downloads", [], |r| r.get(0))
        .unwrap();
    assert_eq!(left, 0);
    assert!(remove(&c, &lib.id).is_err());
}

#[test]
fn a_damaged_stored_index_is_reported_not_trusted() {
    let c = crate::ai::test_db();
    c.execute(
        "INSERT INTO community_libraries (id, address, name, public_key, index_json, index_updated, fetched_at)
         VALUES ('lib1', 'https://example.org/index.json', 'X', ?1, '{\"format\":\"other\"}', '2026-01-01', '2026-01-01')",
        [key(1)],
    )
    .unwrap();
    let lib = one(&c, "lib1").unwrap();
    assert!(lib.problem.is_some() && lib.entries.is_empty());
    assert!(
        super::entry(&c, "lib1", "bio")
            .unwrap_err()
            .to_string()
            .contains("Refresh")
    );
}

#[test]
fn downloads_must_match_the_signed_size_and_hash() {
    let s = Server::start();
    let dir = tempfile::tempdir().unwrap();
    s.put("/f/bio.edupkg", PKG.to_vec());
    let u = s.url("/f/bio.edupkg");
    let mut calls = Vec::new();
    let p = download(
        &u,
        PKG.len() as u64,
        &sha(PKG),
        dir.path(),
        "bio.edupkg",
        |a, b| calls.push((a, b)),
    )
    .unwrap();
    assert_eq!(fs::read(&p).unwrap(), PKG);
    assert_eq!(calls.last(), Some(&(PKG.len() as u64, PKG.len() as u64)));

    let only = |d: &Path| fs::read_dir(d).unwrap().count();
    let bad = tempfile::tempdir().unwrap();
    let e = download(
        &u,
        PKG.len() as u64,
        &sha(b"other"),
        bad.path(),
        "x.edupkg",
        |_, _| {},
    )
    .unwrap_err()
    .to_string();
    assert!(e.contains("SHA-256"), "{e}");
    let e = download(&u, 5, &sha(PKG), bad.path(), "x.edupkg", |_, _| {})
        .unwrap_err()
        .to_string();
    assert!(e.contains("larger"), "{e}");
    let e = download(
        &u,
        PKG.len() as u64 + 10,
        &sha(PKG),
        bad.path(),
        "x.edupkg",
        |_, _| {},
    )
    .unwrap_err()
    .to_string();
    assert!(e.contains("complete"), "{e}");
    assert!(matches!(
        download(
            &s.url("/f/gone.edupkg"),
            3,
            &sha(PKG),
            bad.path(),
            "x.edupkg",
            |_, _| {}
        ),
        Err(AppError::NotFound(_))
    ));
    // Nothing half-downloaded is left behind.
    assert_eq!(only(bad.path()), 0);
}

#[test]
fn a_plugin_from_a_library_is_checked_like_any_plugin() {
    let s = Server::start();
    let c = crate::ai::test_db();
    let tmp = tempfile::tempdir().unwrap();
    let plugin = tmp.path().join("count.edplugin");
    let folder =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../examples/plugins/lesson-word-count");
    crate::plugins::tool::pack(&folder, &plugin, None).unwrap();
    let bytes = fs::read(&plugin).unwrap();
    s.put("/lib/files/count.edplugin", bytes.clone());
    let ix = index_json(
        "2026-12-01T10:00:00Z",
        vec![entry("count", "plugin", "files/count.edplugin", &bytes)],
    );
    publish(&s, &ix, &key(3));
    let f = fetch(&index_address(&format!("{}/lib", s.base)).unwrap()).unwrap();
    let lib = add(&c, &f, &f.key.clone()).unwrap();

    let (u, e) = super::entry(&c, &lib.id, "count").unwrap();
    let data = tempfile::tempdir().unwrap();
    let dl = downloads_dir(data.path()).join("dl_1");
    let name = download_name(&u, &e);
    assert_eq!(name, "count.edplugin");
    let p = download(&u, e.size, &e.sha256, &dl, &name, |_, _| {}).unwrap();
    let checked = crate::plugins::check_bundle(crate::plugins::read_zip(&p).unwrap()).unwrap();
    // The library's signature says where it came from, not who made the plugin.
    assert_eq!(checked.trust.level, "unsigned");
    record_download(&c, &lib.id, &e).unwrap();
    let after = one(&c, &lib.id).unwrap();
    assert_eq!(
        after.entries[0].downloaded.as_ref().unwrap().version,
        "1.0.0"
    );

    // Old downloads are tidied, except the one being previewed.
    let other = downloads_dir(data.path()).join("dl_0");
    fs::create_dir_all(&other).unwrap();
    tidy_downloads(data.path(), &[p.parent().unwrap().to_path_buf()]);
    assert!(p.exists() && !other.exists());
    tidy_downloads(data.path(), &[]);
    assert!(!p.exists());
    assert!(super::entry(&c, &lib.id, "gone").is_err());
}

#[test]
fn download_names_are_safe() {
    let e = |kind: &str| Entry {
        id: "fallback".into(),
        kind: kind.into(),
        title: "T".into(),
        summary: String::new(),
        subjects: vec![],
        levels: vec![],
        language: String::new(),
        licence: String::new(),
        author: String::new(),
        version: String::new(),
        updated: String::new(),
        tags: vec![],
        file: String::new(),
        size: 1,
        sha256: String::new(),
    };
    let n = |u: &str, k: &str| download_name(&Url::parse(u).unwrap(), &e(k));
    assert_eq!(
        n("https://x.org/a/Cell%20Biology.edupkg", "package"),
        "Cell Biology.edupkg"
    );
    assert_eq!(
        n("https://x.org/a/..%2F..%2Fevil.edupkg", "package"),
        "_.._evil.edupkg"
    );
    assert_eq!(
        n("https://x.org/a/con:x.edplugin", "plugin"),
        "con_x.edplugin"
    );
    assert_eq!(n("https://x.org/a/CON.edupkg", "package"), "CON_.edupkg");
    assert_eq!(
        n("https://x.org/a/com1.edplugin", "plugin"),
        "com1_.edplugin"
    );
    assert_eq!(n("https://x.org/", "plugin"), "fallback.edplugin");
    assert_eq!(n("https://x.org/a/b.exe", "package"), "b.edupkg");
}

#[test]
fn the_build_tool_fills_in_sizes_and_hashes() {
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir_all(dir.path().join("files")).unwrap();
    fs::write(dir.path().join("files/bio.edupkg"), PKG).unwrap();
    let mut source = json!({
        "name": "Science Department",
        "entries": [
            {"id": "bio", "kind": "package", "title": "Cell Biology", "file": "files/bio.edupkg"},
            {"id": "far", "kind": "plugin", "title": "Hosted elsewhere",
             "file": "https://cdn.example.org/far.edplugin", "size": 10, "sha256": sha(b"x")}
        ]
    });
    fs::write(
        dir.path().join("library.json"),
        serde_json::to_vec(&source).unwrap(),
    )
    .unwrap();
    let summary = build(dir.path(), &key(4), "2026-12-19T08:00:00Z").unwrap();
    assert!(
        summary.contains("1 package(s), 1 plugin(s), signed"),
        "{summary}"
    );
    let ix = fs::read(dir.path().join("index.json")).unwrap();
    let sig = fs::read(dir.path().join("index.json.sig")).unwrap();
    verify_index(&ix, &sig).unwrap();
    let parsed = parse_index(&ix).unwrap();
    assert_eq!(parsed.entries[0].size, PKG.len() as u64);
    assert_eq!(parsed.entries[0].sha256, sha(PKG));

    source["entries"][0]["file"] = json!("../outside.edupkg");
    fs::write(
        dir.path().join("library.json"),
        serde_json::to_vec(&source).unwrap(),
    )
    .unwrap();
    assert!(
        build(dir.path(), &key(4), "2026-12-19T08:00:00Z")
            .unwrap_err()
            .contains("inside")
    );
    source["entries"][0]["file"] = json!("files/missing.edupkg");
    fs::write(
        dir.path().join("library.json"),
        serde_json::to_vec(&source).unwrap(),
    )
    .unwrap();
    assert!(build(dir.path(), &key(4), "2026-12-19T08:00:00Z").is_err());
    assert!(build(dir.path(), "not a key", "2026-12-19T08:00:00Z").is_err());
}
