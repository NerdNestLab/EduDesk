use std::io::Read;
use std::path::PathBuf;

use rusqlite::Connection;
use sha2::{Digest, Sha256};

use super::*;

const PNG: &[u8] = b"\x89PNG\r\n\x1a\nnot really a picture";

fn sha(bytes: &[u8]) -> String {
    crate::archive::hex(&Sha256::digest(bytes))
}

/// A workspace with one well-filled course, a second course, students and their records.
fn workspace() -> (tempfile::TempDir, Connection) {
    let dir = tempfile::tempdir().unwrap();
    let c = crate::ai::test_db();
    let h = sha(PNG);
    let blob = blob_path(&files_dir(dir.path()), &h, "png");
    fs::create_dir_all(blob.parent().unwrap()).unwrap();
    fs::write(&blob, PNG).unwrap();
    c.execute_batch(&format!(
        "INSERT INTO academic_years (id, name, start_date, end_date) VALUES ('y1', '2025-26', '2025-09-01', '2026-06-30');
         INSERT INTO terms (id, academic_year_id, name, start_date, end_date) VALUES ('t1', 'y1', 'Spring', '2026-01-10', '2026-05-30');
         INSERT INTO courses (id, code, name, term_id, description) VALUES
           ('c1', 'BIO 201', 'Cell Biology', 't1', 'Cells and how they work'), ('c2', 'CHEM 101', 'Chemistry', NULL, '');
         INSERT INTO students (id, given_name, family_name) VALUES ('s1', 'Maria', 'López'), ('s2', 'Tom', 'Chen');
         INSERT INTO enrollments (student_id, course_id) VALUES ('s1', 'c1'), ('s2', 'c1');
         INSERT INTO outcomes (id, course_id, code, text, position) VALUES
           ('o1', 'c1', 'LO1', 'Explain respiration', 0), ('o2', 'c1', 'LO2', 'Compare cell types', 1);
         INSERT INTO curriculum_nodes (id, course_id, parent_id, kind, title, position) VALUES
           ('u1', 'c1', NULL, 'unit', 'Energy', 0),
           ('l1', 'c1', 'u1', 'lesson', 'Respiration', 0),
           ('l2', 'c1', 'u1', 'lesson', 'Photosynthesis', 1),
           ('l9', 'c2', NULL, 'lesson', 'Atoms', 0);
         INSERT INTO lessons (id, status, planned_date, teacher_notes) VALUES
           ('l1', 'taught', '2026-02-02T09:00:00', 'Maria needs the word bank'), ('l2', 'ready', NULL, ''), ('l9', 'draft', NULL, '');
         INSERT INTO lesson_objectives (id, lesson_id, text, outcome_id, position) VALUES
           ('ob1', 'l1', 'Describe glycolysis', 'o1', 0);
         INSERT INTO lesson_sections (id, lesson_id, kind, title, content_text) VALUES
           ('l1:content', 'l1', 'content', 'Content', 'Glycolysis, then ask Tom Chen to recap.'),
           ('l1:reflection', 'l1', 'reflection', 'Reflection', 'Went well.');
         INSERT INTO lesson_components (id, lesson_id, section_id, kind, title, minutes) VALUES
           ('cmp1', 'l1', 'l1:content', 'lecture', 'Mini-lecture', 15);
         INSERT INTO file_blobs (sha256, size_bytes, ext, mime) VALUES ('{h}', {n}, 'png', 'image/png');
         INSERT INTO resources (id, title, kind, course_id, blob_sha256) VALUES
           ('r1', 'Mitochondrion diagram', 'image', 'c1', '{h}'),
           ('r2', 'Khan video', 'link', NULL, NULL),
           ('r3', 'Unrelated', 'link', 'c2', NULL);
         INSERT INTO tags (id, name) VALUES ('tg1', 'genetics');
         INSERT INTO resource_tags (resource_id, tag_id) VALUES ('r1', 'tg1');
         INSERT INTO lesson_resources (lesson_id, resource_id) VALUES ('l2', 'r2');
         INSERT INTO standards_frameworks (id, name) VALUES ('fw1', 'NGSS');
         INSERT INTO standards (id, framework_id, code, text) VALUES
           ('st1', 'fw1', 'HS-LS1-7', 'Cellular respiration'), ('st2', 'fw1', 'HS-LS2-1', 'Carrying capacity');
         INSERT INTO outcome_standards (outcome_id, standard_id) VALUES ('o1', 'st1');
         INSERT INTO rubrics (id, course_id, title) VALUES ('rb1', 'c1', 'Lab report');
         INSERT INTO rubric_levels (id, rubric_id, label, points) VALUES ('rl1', 'rb1', 'Good', 3);
         INSERT INTO rubric_criteria (id, rubric_id, title, outcome_id) VALUES ('rc1', 'rb1', 'Method', 'o1');
         INSERT INTO rubric_descriptors (criterion_id, level_id, text) VALUES ('rc1', 'rl1', 'Clear steps');
         INSERT INTO questions (id, course_id, kind, stem, lesson_id, rubric_id) VALUES
           ('q1', 'c1', 'short', 'What does glycolysis make?', 'l1', 'rb1');
         INSERT INTO question_tags (question_id, tag) VALUES ('q1', 'energy');
         INSERT INTO question_outcomes (question_id, outcome_id) VALUES ('q1', 'o1');
         INSERT INTO assessments (id, course_id, title) VALUES ('as1', 'c1', 'Quiz 1');
         INSERT INTO assessment_items (id, assessment_id, kind, question_id) VALUES ('it1', 'as1', 'question', 'q1');
         INSERT INTO documents (id, course_id, kind, title) VALUES ('d1', 'c1', 'presentation', 'Respiration slides');
         INSERT INTO slides (id, document_id, position, layout, content_json) VALUES
           ('sl1', 'd1', 0, 'title-image',
            '{{\"title\":{{\"type\":\"text\",\"paras\":[]}},\"image\":{{\"type\":\"image\",\"sha256\":\"{h}\",\"ext\":\"png\",\"w\":4,\"h\":3}}}}');
         INSERT INTO document_media (document_id, sha256) VALUES ('d1', '{h}');
         INSERT INTO concept_maps (id, course_id, title) VALUES ('m1', 'c1', 'Energy map');
         INSERT INTO concept_nodes (id, map_id, label, resource_ids_json, outcome_id) VALUES
           ('n1', 'm1', 'ATP', '[\"r1\",\"r_gone\"]', 'o1'), ('n2', 'm1', 'Glucose', '[]', NULL);
         INSERT INTO concept_edges (id, map_id, from_id, to_id, label) VALUES ('e1', 'm1', 'n2', 'n1', 'makes');
         INSERT INTO lesson_adaptations (id, lesson_id, level, title, content_json) VALUES
           ('ad1', 'l1', 'support', 'Support',
            '{{\"objectives\":[{{\"text\":\"Name the products\",\"bloom\":\"remember\",\"basedOn\":\"ob1\"}}],\"notes\":\"For Maria\"}}');
         INSERT INTO grade_categories (id, course_id, name, weight) VALUES ('gc1', 'c1', 'Quizzes', 40);
         INSERT INTO grade_columns (id, course_id, category_id, assessment_id, title, max_points) VALUES
           ('col1', 'c1', 'gc1', 'as1', 'Quiz 1', 10);
         INSERT INTO grade_scores (column_id, student_id, points) VALUES ('col1', 's1', 7);
         INSERT INTO attendance_sessions (id, course_id, date) VALUES ('at1', 'c1', '2026-02-02');
         INSERT INTO attendance_records (session_id, student_id, status) VALUES ('at1', 's1', 'present');",
        n = PNG.len()
    ))
    .unwrap();
    (dir, c)
}

fn all() -> Options {
    Options {
        gradebook: true,
        dates_and_notes: false,
        ..Options::default()
    }
}

fn export_to(c: &Connection, dir: &Path, o: &Options) -> (PathBuf, Manifest) {
    let dest = dir.join("Cell Biology.edupkg");
    let m = export(c, dir, "c1", o, &dest).unwrap();
    (dest, m)
}

fn entry_text(path: &Path, name: &str) -> String {
    let mut zip = zip::ZipArchive::new(fs::File::open(path).unwrap()).unwrap();
    let mut s = String::new();
    zip.by_name(name).unwrap().read_to_string(&mut s).unwrap();
    s
}

fn one<T: rusqlite::types::FromSql>(c: &Connection, sql: &str, p: &str) -> T {
    c.query_row(sql, [p], |r| r.get(0)).unwrap()
}

/// Write a package with this manifest and content (checksums made to match), files copied from `from`.
fn repack(from: &Path, to: &Path, edit: impl FnOnce(&mut Manifest, &mut Content)) {
    let mut zip = zip::ZipArchive::new(fs::File::open(from).unwrap()).unwrap();
    let mut m = read_manifest(&mut zip).unwrap();
    let mut content = read_content(&mut zip, &m).unwrap();
    let original = m.files.clone();
    edit(&mut m, &mut content);
    let raw = serde_json::to_vec(&content).unwrap();
    m.content = Entry {
        path: CONTENT_ENTRY.into(),
        size: raw.len() as u64,
        sha256: sha(&raw),
    };
    let mut out = zip::ZipWriter::new(fs::File::create(to).unwrap());
    let o = SimpleFileOptions::default();
    out.start_file(CONTENT_ENTRY, o).unwrap();
    out.write_all(&raw).unwrap();
    for (i, f) in m.files.clone().into_iter().enumerate() {
        let mut bytes = Vec::new();
        zip.by_name(&original.get(i).unwrap_or(&f).path)
            .unwrap()
            .read_to_end(&mut bytes)
            .unwrap();
        out.start_file(&f.path, o).unwrap();
        out.write_all(&bytes).unwrap();
    }
    out.start_file(MANIFEST_ENTRY, o).unwrap();
    out.write_all(&serde_json::to_vec(&m).unwrap()).unwrap();
    out.finish().unwrap();
}

fn refused(c: &mut Connection, path: &Path) -> String {
    match inspect(c, path) {
        Err(AppError::Validation(m)) => m,
        other => panic!("expected the package to be refused, got {other:?}"),
    }
}

#[test]
fn a_package_holds_the_course_and_nothing_about_students() {
    let (dir, c) = workspace();
    let (path, m) = export_to(&c, dir.path(), &all());
    assert_eq!(m.title, "BIO 201 Cell Biology");
    assert_eq!(m.source.course_id, "c1");
    assert_eq!(m.files.len(), 1);
    assert_eq!(
        m.counts["curriculum_nodes"], 3,
        "the other course's lesson is not in it"
    );
    assert_eq!(
        m.counts["resources"], 2,
        "the course's own item and the one a lesson cites"
    );
    assert_eq!(
        m.counts["standards"], 1,
        "only the standard the course meets"
    );
    assert_eq!(m.counts["lesson_sections"], 1, "the reflection stays here");
    assert!(!m.counts.contains_key("assessment_versions"));

    let content = entry_text(&path, CONTENT_ENTRY);
    for private in [
        "Maria",
        "López",
        "Tom Chen",
        "\"s1\"",
        "grade_scores",
        "attendance",
        "enrollments",
        "word bank",
        "Went well",
        "Spring",
    ] {
        assert!(
            !content.contains(private),
            "{private} must not be in the package"
        );
    }
    assert!(content.contains("ask [student] to recap"));
    assert!(
        content.contains("For [student]"),
        "names inside JSON content are hidden too"
    );
    assert!(
        !content.contains("2026-02-02T09:00:00"),
        "lesson dates stay unless asked for"
    );

    let with_dates = Options {
        dates_and_notes: true,
        ..all()
    };
    let (path, m) = export_to(&c, dir.path(), &with_dates);
    assert_eq!(m.counts["lesson_sections"], 2);
    let content = entry_text(&path, CONTENT_ENTRY);
    assert!(content.contains("2026-02-02T09:00:00"));
    assert!(content.contains("[student] needs the word bank"));

    let lean = Options {
        library: false,
        assessments: false,
        documents: false,
        concept_maps: false,
        adaptations: false,
        standards: false,
        gradebook: false,
        dates_and_notes: false,
    };
    let s = summary(&c, "c1", &lean).unwrap();
    assert_eq!(s.files, 0);
    assert!(!s.counts.contains_key("questions") && !s.counts.contains_key("resources"));
    assert_eq!(s.counts["lessons"], 2);
}

#[test]
fn importing_on_another_computer_brings_everything_with_new_ids() {
    let (dir, c) = workspace();
    let (path, _) = export_to(&c, dir.path(), &all());
    let other = tempfile::tempdir().unwrap();
    let mut fresh = crate::ai::test_db();

    let p = inspect(&mut fresh, &path).unwrap();
    assert_eq!(p.title, "BIO 201 Cell Biology");
    assert_eq!((p.files, p.files_present, p.library_matches), (1, 0, 0));
    assert!(
        p.previous.is_empty() && p.original_here.is_none() && p.same_package_imported_at.is_none()
    );
    let courses: i64 = one(&fresh, "SELECT count(*) FROM courses WHERE ?1 = ?1", "");
    assert_eq!(courses, 0, "opening a package changes nothing");

    let done = import(&mut fresh, other.path(), &path, &Choices::default()).unwrap();
    assert_eq!(done.files_added, 1);
    assert_eq!(done.course_name, "Cell Biology");
    assert_ne!(done.course_id, "c1");
    let blob = blob_path(&files_dir(other.path()), &sha(PNG), "png");
    assert_eq!(fs::read(blob).unwrap(), PNG);

    let id = done.course_id.as_str();
    let master: i64 = one(&fresh, "SELECT is_master FROM courses WHERE id = ?1", id);
    assert_eq!(master, 1, "without a term it is a master course");
    let lessons: i64 = one(
        &fresh,
        "SELECT count(*) FROM curriculum_nodes WHERE course_id = ?1 AND kind = 'lesson'",
        id,
    );
    assert_eq!(lessons, 2);
    let parent_ok: i64 = one(
        &fresh,
        "SELECT count(*) FROM curriculum_nodes l JOIN curriculum_nodes u ON u.id = l.parent_id WHERE l.course_id = ?1 AND u.course_id = ?1",
        id,
    );
    assert_eq!(parent_ok, 2);
    let section: String = one(
        &fresh,
        "SELECT s.id FROM lesson_sections s JOIN curriculum_nodes n ON n.id = s.lesson_id WHERE n.course_id = ?1",
        id,
    );
    assert!(section.ends_with(":content") && !section.starts_with("l1"));
    let comp_section: String = one(
        &fresh,
        "SELECT section_id FROM lesson_components WHERE ?1 = ?1",
        "",
    );
    assert_eq!(comp_section, section);

    // JSON that names other rows points at the new ones.
    let objective: String = one(&fresh, "SELECT id FROM lesson_objectives WHERE ?1 = ?1", "");
    let adaptation: String = one(
        &fresh,
        "SELECT content_json FROM lesson_adaptations WHERE ?1 = ?1",
        "",
    );
    assert!(adaptation.contains(&objective), "{adaptation}");
    let r1: String = one(
        &fresh,
        "SELECT id FROM resources WHERE title = ?1",
        "Mitochondrion diagram",
    );
    let pinned: String = one(
        &fresh,
        "SELECT resource_ids_json FROM concept_nodes WHERE label = ?1",
        "ATP",
    );
    assert_eq!(
        pinned,
        format!("[\"{r1}\"]"),
        "an item that no longer exists is dropped"
    );
    let std_code: String = one(
        &fresh,
        "SELECT s.code FROM standards s JOIN outcome_standards x ON x.standard_id = s.id WHERE ?1 = ?1",
        "",
    );
    assert_eq!(std_code, "HS-LS1-7");
    let item_q: String = one(
        &fresh,
        "SELECT q.stem FROM assessment_items i JOIN questions q ON q.id = i.question_id WHERE ?1 = ?1",
        "",
    );
    assert_eq!(item_q, "What does glycolysis make?");
    let col: (String, String) = fresh
        .query_row(
            "SELECT g.title, a.title FROM grade_columns g JOIN assessments a ON a.id = g.assessment_id",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(col, ("Quiz 1".into(), "Quiz 1".into()));
    let pending: String = one(
        &fresh,
        "SELECT text_status FROM file_blobs WHERE sha256 = ?1",
        &sha(PNG),
    );
    assert_eq!(pending, "none", "pictures have no text to extract");
    for none in [
        "students",
        "grade_scores",
        "attendance_sessions",
        "attendance_records",
        "enrollments",
    ] {
        let n: i64 = fresh
            .query_row(&format!("SELECT count(*) FROM {none}"), [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 0, "{none}");
    }
    let hits = crate::search::search(&fresh, "glycolysis", 10).unwrap();
    assert!(!hits.is_empty(), "the search index includes the new course");
    let h = history(&fresh).unwrap();
    assert_eq!(h.len(), 1);
    assert!(h[0].course_present);
}

#[test]
fn importing_beside_the_original_reuses_the_library_and_standards() {
    let (dir, mut c) = workspace();
    let (path, m) = export_to(&c, dir.path(), &all());
    let p = inspect(&mut c, &path).unwrap();
    assert_eq!(p.original_here.as_deref(), Some("Cell Biology"));
    assert_eq!((p.files_present, p.library_matches), (1, 1));
    assert_eq!(p.frameworks_matching, vec!["NGSS".to_string()]);

    let choices = Choices {
        term_id: Some("t1".into()),
        name: Some("  Cell Biology (copy) ".into()),
        ..Choices::default()
    };
    let done = import(&mut c, dir.path(), &path, &choices).unwrap();
    assert_eq!(done.course_name, "Cell Biology (copy)");
    assert_eq!((done.files_added, done.library_reused), (0, 1));
    let resources: i64 = one(
        &c,
        "SELECT count(*) FROM resources WHERE title = ?1",
        "Mitochondrion diagram",
    );
    assert_eq!(resources, 1, "the same file is not added twice");
    let frameworks: i64 = one(
        &c,
        "SELECT count(*) FROM standards_frameworks WHERE name = ?1",
        "NGSS",
    );
    let standards: i64 = one(
        &c,
        "SELECT count(*) FROM standards WHERE code = ?1",
        "HS-LS1-7",
    );
    assert_eq!((frameworks, standards), (1, 1));
    let tags: i64 = one(&c, "SELECT count(*) FROM tags WHERE name = ?1", "genetics");
    assert_eq!(tags, 1);
    let term: String = one(
        &c,
        "SELECT term_id FROM courses WHERE id = ?1",
        &done.course_id,
    );
    assert_eq!(term, "t1");
    let source: String = one(
        &c,
        "SELECT source_course_id FROM courses WHERE id = ?1",
        &done.course_id,
    );
    assert_eq!(source, "c1");
    let enrolled: i64 = one(
        &c,
        "SELECT count(*) FROM enrollments WHERE course_id = ?1",
        &done.course_id,
    );
    assert_eq!(enrolled, 0);

    // A second copy without reusing: new library items and a second framework.
    let path2 = dir.path().join("again.edupkg");
    fs::copy(&path, &path2).unwrap();
    inspect(&mut c, &path2).unwrap();
    let separate = Choices {
        reuse_library: false,
        reuse_frameworks: false,
        ..Choices::default()
    };
    import(&mut c, dir.path(), &path2, &separate).unwrap();
    let resources: i64 = one(
        &c,
        "SELECT count(*) FROM resources WHERE title = ?1",
        "Mitochondrion diagram",
    );
    let frameworks: i64 = one(
        &c,
        "SELECT count(*) FROM standards_frameworks WHERE name = ?1",
        "NGSS",
    );
    assert_eq!((resources, frameworks), (2, 2));

    let p = inspect(&mut c, &path).unwrap();
    assert_eq!(p.previous.len(), 2);
    assert!(p.same_package_imported_at.is_some());
    assert_eq!(p.package_id, m.package_id);
}

#[test]
fn replacing_an_earlier_import_sends_it_to_the_trash() {
    let (dir, c) = workspace();
    let (path, _) = export_to(&c, dir.path(), &all());
    let other = tempfile::tempdir().unwrap();
    let mut fresh = crate::ai::test_db();
    let first = import(&mut fresh, other.path(), &path, &Choices::default()).unwrap();
    // A lesson changed since.
    fresh
        .execute("UPDATE curriculum_nodes SET title = 'Respiration (edited)', updated_at = '2999-01-01T00:00:00Z' WHERE course_id = ?1 AND title = 'Respiration'", [&first.course_id])
        .unwrap();
    let p = inspect(&mut fresh, &path).unwrap();
    assert_eq!(p.previous.len(), 1);
    assert_eq!(p.previous[0].changed_since, 1);

    let wrong = Choices {
        replace_import_id: Some("imp_nope".into()),
        ..Choices::default()
    };
    assert!(matches!(
        import(&mut fresh, other.path(), &path, &wrong),
        Err(AppError::Validation(_))
    ));

    let replace = Choices {
        replace_import_id: Some(p.previous[0].import_id.clone()),
        ..Choices::default()
    };
    let second = import(&mut fresh, other.path(), &path, &replace).unwrap();
    assert_eq!(
        second.replaced_course_id.as_deref(),
        Some(first.course_id.as_str())
    );
    let deleted: Option<String> = one(
        &fresh,
        "SELECT deleted_at FROM courses WHERE id = ?1",
        &first.course_id,
    );
    assert!(deleted.is_some());
    crate::trash::restore(&mut fresh, crate::trash::Kind::Course, &first.course_id).unwrap();
    let h = history(&fresh).unwrap();
    assert_eq!(h.len(), 2);
}

#[test]
fn damaged_or_dishonest_packages_are_refused() {
    let (dir, c) = workspace();
    let (path, _) = export_to(&c, dir.path(), &all());
    let mut fresh = crate::ai::test_db();
    let bad = dir.path().join("bad.edupkg");

    // Not a zip at all.
    fs::write(&bad, b"hello").unwrap();
    assert!(refused(&mut fresh, &bad).contains("not an EduDesk course package"));

    // Contents changed after the manifest was written.
    {
        let mut zip = zip::ZipArchive::new(fs::File::open(&path).unwrap()).unwrap();
        let mut out = zip::ZipWriter::new(fs::File::create(&bad).unwrap());
        for i in 0..zip.len() {
            let mut e = zip.by_index(i).unwrap();
            let name = e.name().unwrap().to_string();
            let mut bytes = Vec::new();
            e.read_to_end(&mut bytes).unwrap();
            if name == CONTENT_ENTRY {
                bytes = String::from_utf8(bytes)
                    .unwrap()
                    .replace("Respiration", "Inspiration")
                    .into_bytes();
            }
            out.start_file(&name, SimpleFileOptions::default()).unwrap();
            out.write_all(&bytes).unwrap();
        }
        out.finish().unwrap();
    }
    assert!(inspect(&mut fresh, &bad).is_err());

    // A column this database does not have.
    repack(&path, &bad, |_, c| {
        c.tables.get_mut("outcomes").unwrap()[0].insert("evil".into(), "x".into());
    });
    assert!(refused(&mut fresh, &bad).contains("outcomes.evil"));

    // A table no package may hold.
    repack(&path, &bad, |_, c| {
        c.tables.insert("students".into(), vec![Map::new()]);
    });
    assert!(refused(&mut fresh, &bad).contains("unknown table students"));

    // A lesson pointing at a course on this computer instead of the package's.
    repack(&path, &bad, |_, c| {
        c.tables.get_mut("curriculum_nodes").unwrap()[1].insert("course_id".into(), "c2".into());
    });
    assert!(refused(&mut fresh, &bad).contains("curriculum_nodes.course_id"));

    // Content the manifest says was left out.
    repack(&path, &bad, |m, _| m.options.assessments = false);
    assert!(refused(&mut fresh, &bad).contains("leaves out"));

    // Two courses.
    repack(&path, &bad, |_, c| {
        let mut extra = c.tables["courses"][0].clone();
        extra.insert("id".into(), "c3".into());
        c.tables.get_mut("courses").unwrap().push(extra);
    });
    assert!(refused(&mut fresh, &bad).contains("exactly the one course"));

    // A file the contents name but the package does not hold.
    repack(&path, &bad, |m, _| m.files.clear());
    assert!(refused(&mut fresh, &bad).contains("files do not match"));

    // A newer format.
    repack(&path, &bad, |m, _| m.format_version = FORMAT_VERSION + 1);
    assert!(refused(&mut fresh, &bad).contains("newer EduDesk"));

    // An adapted lesson that does not read.
    repack(&path, &bad, |_, c| {
        c.tables.get_mut("lesson_adaptations").unwrap()[0]
            .insert("content_json".into(), "{\"hack\":1}".into());
    });
    assert!(refused(&mut fresh, &bad).contains("adapted lesson"));

    // Nothing was added by any of these.
    let n: i64 = one(&fresh, "SELECT count(*) FROM courses WHERE ?1 = ?1", "");
    assert_eq!(n, 0);

    // A file entry outside files/ is never read.
    repack(&path, &bad, |m, _| m.files[0].path = "../evil.png".into());
    assert!(refused(&mut fresh, &bad).contains("unexpected entry"));
}

#[test]
fn import_needs_an_existing_term() {
    let (dir, c) = workspace();
    let (path, _) = export_to(&c, dir.path(), &all());
    let mut fresh = crate::ai::test_db();
    let choices = Choices {
        term_id: Some("t9".into()),
        ..Choices::default()
    };
    assert!(matches!(
        import(&mut fresh, dir.path(), &path, &choices),
        Err(AppError::Validation(_))
    ));
}
