use super::*;

fn db() -> Connection {
    let c = crate::ai::test_db();
    c.execute_batch(
        "INSERT INTO courses (id, code, name) VALUES ('c1', 'BIO 201', 'Cell Biology'), ('c2', 'SCI 110', 'Science');",
    )
    .unwrap();
    c
}

fn student(id: &str, given: &str, family: &str) -> Student {
    Student {
        id: id.into(),
        given_name: given.into(),
        family_name: family.into(),
        preferred_name: String::new(),
        pronouns: String::new(),
        student_number: String::new(),
        email: String::new(),
        guardian_name: String::new(),
        guardian_contact: String::new(),
        notes: String::new(),
        support_notes: String::new(),
        status: "active".into(),
        left_on: None,
        enrollments: Vec::new(),
        is_sample: false,
        updated_at: String::new(),
    }
}

fn ids(v: &[&str]) -> Vec<String> {
    v.iter().map(|s| s.to_string()).collect()
}

fn rows_about(c: &Connection, id: &str) -> i64 {
    let mut n = 0;
    for table in [
        "students",
        "enrollments",
        "group_members",
        "attendance_records",
        "participation",
        "grade_scores",
    ] {
        let col = if table == "students" {
            "id"
        } else {
            "student_id"
        };
        n += c
            .query_row(
                &format!("SELECT count(*) FROM {table} WHERE {col} = ?1"),
                [id],
                |r| r.get::<_, i64>(0),
            )
            .unwrap();
    }
    n
}

/// A student with something in every table: two courses, a group, attendance, participation.
fn full_record(c: &mut Connection, id: &str, given: &str, family: &str) {
    let mut s = student(id, given, family);
    s.email = format!("{}@school.example", given.to_lowercase());
    s.student_number = format!("N-{id}");
    s.support_notes = "Extra time in tests".into();
    save(c, &s).unwrap();
    enroll(c, "c1", &ids(&[id]), Some("2026-09-01")).unwrap();
    enroll(c, "c2", &ids(&[id]), None).unwrap();
}

#[test]
fn erasing_a_student_removes_every_record_about_them_and_nothing_else() {
    let mut c = db();
    full_record(&mut c, "s1", "Maria", "López");
    full_record(&mut c, "s2", "Tom", "Chen");
    save_group_set(
        &mut c,
        "c1",
        "Lab pairs",
        &[Group {
            id: "g1".into(),
            course_id: String::new(),
            set_name: String::new(),
            name: "Pair 1".into(),
            position: 0,
            members: ids(&["s1", "s2"]),
        }],
    )
    .unwrap();
    save_session(
        &mut c,
        &AttendanceSession {
            id: "a1".into(),
            course_id: "c1".into(),
            date: "2026-10-05".into(),
            title: String::new(),
            records: vec![
                AttendanceRecord {
                    student_id: "s1".into(),
                    status: "late".into(),
                    minutes_late: Some(5),
                    note: "bus".into(),
                },
                AttendanceRecord {
                    student_id: "s2".into(),
                    status: "present".into(),
                    minutes_late: None,
                    note: String::new(),
                },
            ],
        },
    )
    .unwrap();
    for (pid, sid) in [("p1", "s1"), ("p2", "s1"), ("p3", "s2")] {
        add_participation(
            &mut c,
            &Participation {
                id: pid.into(),
                student_id: sid.into(),
                course_id: "c1".into(),
                date: "2026-10-05".into(),
                kind: "question".into(),
                points: 1,
                note: String::new(),
                created_at: String::new(),
            },
        )
        .unwrap();
    }
    // Grades (Milestone 9): two for s1, one for s2.
    c.execute_batch(
        "INSERT INTO grade_columns (id, course_id, title, max_points) VALUES ('q1', 'c1', 'Quiz 1', 10), ('q2', 'c1', 'Quiz 2', 10);
         INSERT INTO grade_scores (column_id, student_id, points, comment) VALUES ('q1', 's1', 7, 'see me'), ('q2', 's1', NULL, ''), ('q1', 's2', 9, '');
         UPDATE grade_scores SET status = 'missing' WHERE column_id = 'q2';",
    )
    .unwrap();
    assert_eq!(rows_about(&c, "s1"), 1 + 2 + 1 + 1 + 2 + 2);

    let report = erase(&mut c, &ids(&["s1"])).unwrap();
    assert_eq!(report.students, 1);
    assert_eq!(report.records, 2 + 1 + 1 + 2 + 2);
    assert_eq!(rows_about(&c, "s1"), 0);
    // Nothing else changed: the other student, the group, the register, the grade columns and
    // the courses remain.
    assert_eq!(rows_about(&c, "s2"), 1 + 2 + 1 + 1 + 1 + 1);
    let columns: i64 = c
        .query_row("SELECT count(*) FROM grade_columns", [], |r| r.get(0))
        .unwrap();
    assert_eq!(columns, 2);
    assert_eq!(groups(&c, "c1").unwrap()[0].members, ids(&["s2"]));
    assert_eq!(session(&c, "a1").unwrap().records.len(), 1);
    let courses: i64 = c
        .query_row("SELECT count(*) FROM courses", [], |r| r.get(0))
        .unwrap();
    assert_eq!(courses, 2);
    // No trace of the erased student's details anywhere in the database's own text.
    assert!(
        private_terms(&c)
            .unwrap()
            .iter()
            .all(|t| !t.contains("López"))
    );
    assert!(erase(&mut c, &[]).is_err());
}

#[test]
fn erasure_reaches_backups_and_keeps_them_restorable() {
    let mut c = db();
    let dir = tempfile::tempdir().unwrap();
    full_record(&mut c, "s1", "Maria", "López");
    full_record(&mut c, "s2", "Tom", "Chen");
    let before = backup::create(&c, dir.path(), "manual", None).unwrap();
    let mut report = erase(&mut c, &ids(&["s1"])).unwrap();
    erase_in_backups(dir.path(), &ids(&["s1"]), &mut report).unwrap();
    assert_eq!(report.backups_cleaned, 1);
    assert!(report.backups_failed.is_empty());
    // The backup still passes its checksum check, and holds Tom but not Maria.
    let info = backup::validate(dir.path(), &before.file).unwrap();
    assert_ne!(info.sha256, before.sha256);
    let b = Connection::open(dir.path().join(&before.file)).unwrap();
    assert_eq!(rows_about(&b, "s1"), 0);
    assert_eq!(rows_about(&b, "s2"), 3);
    drop(b);
    // The erased name is not left in the file's free pages.
    let bytes = std::fs::read(dir.path().join(&before.file)).unwrap();
    let hay = String::from_utf8_lossy(&bytes);
    assert!(!hay.contains("maria@school.example"));
    assert!(hay.contains("tom@school.example"));
    // A second pass finds nothing more to do.
    let mut again = EraseReport::default();
    erase_in_backups(dir.path(), &ids(&["s1"]), &mut again).unwrap();
    assert_eq!(again.backups_cleaned, 0);
}

/// Backups made before the gradebook (schema v10) have no grade tables; erasure still cleans them.
#[test]
fn erasure_cleans_backups_made_before_the_gradebook() {
    let dir = tempfile::tempdir().unwrap();
    let old = crate::db::tests::database_at_version(&dir.path().join("old.db"), 10);
    old.execute_batch(
        "INSERT INTO courses (id, code, name) VALUES ('c1', 'BIO', 'Bio');
         INSERT INTO students (id, given_name, family_name) VALUES ('s1', 'Maria', 'López'), ('s2', 'Tom', 'Chen');
         INSERT INTO enrollments (student_id, course_id) VALUES ('s1', 'c1'), ('s2', 'c1');",
    )
    .unwrap();
    let backups = dir.path().join("backups");
    std::fs::create_dir_all(&backups).unwrap();
    let made = backup::create(&old, &backups, "manual", None).unwrap();
    drop(old);
    let mut report = EraseReport::default();
    erase_in_backups(&backups, &ids(&["s1"]), &mut report).unwrap();
    assert!(
        report.backups_failed.is_empty(),
        "{:?}",
        report.backups_failed
    );
    assert_eq!(report.backups_cleaned, 1);
    let b = Connection::open(backups.join(&made.file)).unwrap();
    let left: i64 = b
        .query_row("SELECT count(*) FROM students", [], |r| r.get(0))
        .unwrap();
    assert_eq!(left, 1);
}

#[test]
fn erased_data_is_not_left_in_the_live_database_file() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("live.db");
    let (mut c, _) = crate::db::open(&path, |_, _| Ok(())).unwrap();
    c.execute_batch(
        "INSERT INTO courses (id, code, name) VALUES ('c1', 'BIO', 'Bio'), ('c2', 'SCI', 'Sci');",
    )
    .unwrap();
    full_record(&mut c, "s1", "Zebulon", "Quackenbush");
    full_record(&mut c, "s2", "Tom", "Chen");
    erase(&mut c, &ids(&["s1"])).unwrap();
    drop(c);
    for f in ["live.db", "live.db-wal"] {
        if let Ok(bytes) = std::fs::read(dir.path().join(f)) {
            let hay = String::from_utf8_lossy(&bytes);
            assert!(
                !hay.contains("Quackenbush"),
                "{f} still holds the erased name"
            );
        }
    }
}

#[test]
fn deleting_a_course_for_good_removes_its_registers_groups_and_enrolments() {
    let mut c = db();
    full_record(&mut c, "s1", "Maria", "López");
    save_session(
        &mut c,
        &AttendanceSession {
            id: "a1".into(),
            course_id: "c1".into(),
            date: "2026-10-05".into(),
            title: String::new(),
            records: vec![AttendanceRecord {
                student_id: "s1".into(),
                status: "present".into(),
                minutes_late: None,
                note: String::new(),
            }],
        },
    )
    .unwrap();
    c.execute("DELETE FROM courses WHERE id = 'c1'", [])
        .unwrap();
    assert_eq!(rows_about(&c, "s1"), 1 + 1); // the student and their other course
    let n: i64 = c
        .query_row("SELECT count(*) FROM attendance_sessions", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 0);
}

#[test]
fn details_are_checked_and_student_numbers_are_unique() {
    let mut c = db();
    let mut s = student("s1", "Ana", "Silva");
    s.student_number = "2024-117".into();
    save(&mut c, &s).unwrap();
    let mut other = student("s2", "Ben", "Okafor");
    other.student_number = "2024-117".into();
    let err = save(&mut c, &other).unwrap_err().to_string();
    assert!(err.contains("already belongs to Ana Silva"), "{err}");
    assert!(save(&mut c, &student("s3", "  ", "X")).is_err());
    let mut bad = student("s4", "Cy", "D");
    bad.email = "not-an-address".into();
    assert!(save(&mut c, &bad).is_err());
    // Leaving sets a date; coming back clears it.
    let mut left = get(&c, "s1").unwrap();
    left.status = "left".into();
    let saved = save(&mut c, &left).unwrap();
    assert!(saved.left_on.is_some());
    left.status = "active".into();
    assert_eq!(save(&mut c, &left).unwrap().left_on, None);
}

#[test]
fn leaving_a_course_keeps_history_but_frees_group_places() {
    let mut c = db();
    full_record(&mut c, "s1", "Maria", "López");
    save_group_set(
        &mut c,
        "c1",
        "Teams",
        &[Group {
            id: "g1".into(),
            course_id: String::new(),
            set_name: String::new(),
            name: "Team A".into(),
            position: 0,
            members: ids(&["s1"]),
        }],
    )
    .unwrap();
    unenroll(&mut c, "c1", &ids(&["s1"]), "2026-11-01").unwrap();
    let s = get(&c, "s1").unwrap();
    let e = s.enrollments.iter().find(|e| e.course_id == "c1").unwrap();
    assert_eq!(e.left_on.as_deref(), Some("2026-11-01"));
    assert!(groups(&c, "c1").unwrap()[0].members.is_empty());
    enroll(&mut c, "c1", &ids(&["s1"]), None).unwrap();
    let s = get(&c, "s1").unwrap();
    assert_eq!(
        s.enrollments
            .iter()
            .find(|e| e.course_id == "c1")
            .unwrap()
            .left_on,
        None
    );
}

#[test]
fn class_list_import_matches_existing_students_and_reports_each_row() {
    let mut c = db();
    let mut s = student("s1", "Maria", "López");
    s.student_number = "1001".into();
    save(&mut c, &s).unwrap();
    let mut s2 = student("s2", "Tom", "Chen");
    s2.email = "tom@school.example".into();
    save(&mut c, &s2).unwrap();
    let row = |g: &str, f: &str, n: &str, e: &str| StudentInput {
        given_name: g.into(),
        family_name: f.into(),
        student_number: n.into(),
        email: e.into(),
        ..Default::default()
    };
    let rows = vec![
        row("María", "Lopez", "1001", ""),               // same number
        row("Thomas", "Chen", "", "TOM@school.example"), // same e-mail
        row("Ama", "Owusu", "1003", ""),                 // new
        row("", "Nobody", "", ""),                       // no first name
        row("Ama", "Owusu", "1003", ""),                 // repeated in the file
        row("Lee", "Park", "", "lee at school"),         // bad e-mail
    ];
    let mut n = 0;
    let mut next = || {
        n += 1;
        format!("new{n}")
    };
    let plan = import(&mut c, Some("c1"), &rows, true, &mut next).unwrap();
    let actions: Vec<&str> = plan.rows.iter().map(|r| r.action).collect();
    assert_eq!(actions, ["match", "match", "add", "skip", "skip", "skip"]);
    assert_eq!((plan.added, plan.matched, plan.enrolled), (1, 2, 3));
    assert_eq!(list(&c).unwrap().len(), 2, "a dry run writes nothing");

    let done = import(&mut c, Some("c1"), &rows, false, &mut next).unwrap();
    assert_eq!((done.added, done.matched, done.enrolled), (1, 2, 3));
    let all = list(&c).unwrap();
    assert_eq!(all.len(), 3);
    assert!(
        all.iter()
            .all(|s| s.enrollments.iter().any(|e| e.course_id == "c1"))
    );
    // Matched students were not changed.
    assert_eq!(get(&c, "s2").unwrap().given_name, "Tom");
    // Importing the same file again adds nobody.
    let again = import(&mut c, Some("c1"), &rows, false, &mut next).unwrap();
    assert_eq!((again.added, again.matched), (0, 3));
}

#[test]
fn groupings_are_replaced_whole_and_a_student_is_in_one_group_per_grouping() {
    let mut c = db();
    for (id, g) in [("a", "Ann"), ("b", "Bo"), ("d", "Dee")] {
        save(&mut c, &student(id, g, "X")).unwrap();
    }
    let g = |id: &str, name: &str, m: &[&str]| Group {
        id: id.into(),
        course_id: String::new(),
        set_name: String::new(),
        name: name.into(),
        position: 0,
        members: ids(m),
    };
    save_group_set(
        &mut c,
        "c1",
        "Pairs",
        &[g("g1", "1", &["a", "b"]), g("g2", "2", &["d"])],
    )
    .unwrap();
    save_group_set(&mut c, "c1", "Teams", &[g("g3", "Red", &["a", "b", "d"])]).unwrap();
    assert!(
        save_group_set(
            &mut c,
            "c1",
            "Pairs",
            &[g("g1", "1", &["a"]), g("g2", "2", &["a"])]
        )
        .is_err()
    );
    let after = save_group_set(&mut c, "c1", "Pairs", &[g("g2", "Two", &["a", "d"])]).unwrap();
    let pairs: Vec<&Group> = after.iter().filter(|x| x.set_name == "Pairs").collect();
    assert_eq!(pairs.len(), 1);
    assert_eq!(pairs[0].name, "Two");
    assert_eq!(after.iter().filter(|x| x.set_name == "Teams").count(), 1);
}

#[test]
fn registers_count_marks_and_refuse_duplicates() {
    let mut c = db();
    for (id, g) in [("a", "Ann"), ("b", "Bo")] {
        save(&mut c, &student(id, g, "X")).unwrap();
    }
    let rec = |s: &str, st: &str| AttendanceRecord {
        student_id: s.into(),
        status: st.into(),
        minutes_late: Some(7),
        note: String::new(),
    };
    let mut reg = AttendanceSession {
        id: "r1".into(),
        course_id: "c1".into(),
        date: "2026-10-05".into(),
        title: String::new(),
        records: vec![rec("a", "late"), rec("b", "absent")],
    };
    let saved = save_session(&mut c, &reg).unwrap();
    // Minutes late are kept only for late marks.
    assert_eq!(
        saved
            .records
            .iter()
            .find(|r| r.student_id == "b")
            .unwrap()
            .minutes_late,
        None
    );
    reg.id = "r2".into();
    assert!(
        save_session(&mut c, &reg).is_err(),
        "same course, date and title"
    );
    reg.title = "Lab".into();
    reg.records = vec![rec("a", "present"), rec("b", "excused")];
    save_session(&mut c, &reg).unwrap();
    let list = sessions(&c, "c1").unwrap();
    assert_eq!(list.len(), 2);
    let sum = attendance_summary(&c, "c1").unwrap();
    let a = sum.iter().find(|s| s.student_id == "a").unwrap();
    assert_eq!((a.counts.present, a.counts.late), (1, 1));
    assert!(
        save_session(
            &mut c,
            &AttendanceSession {
                date: "05/10/2026".into(),
                ..reg.clone()
            }
        )
        .is_err()
    );
    let mut wrong = reg.clone();
    wrong.records = vec![rec("a", "asleep")];
    assert!(save_session(&mut c, &wrong).is_err());
    delete_session(&mut c, "r2").unwrap();
    assert_eq!(sessions(&c, "c1").unwrap().len(), 1);
}

#[test]
fn participation_is_validated() {
    let mut c = db();
    save(&mut c, &student("a", "Ann", "X")).unwrap();
    let p = Participation {
        id: "p1".into(),
        student_id: "a".into(),
        course_id: "c1".into(),
        date: "2026-10-05".into(),
        kind: "helped".into(),
        points: 2,
        note: " explained osmosis ".into(),
        created_at: String::new(),
    };
    assert_eq!(
        add_participation(&mut c, &p).unwrap().note,
        "explained osmosis"
    );
    assert!(
        add_participation(
            &mut c,
            &Participation {
                id: "p2".into(),
                points: 9,
                ..p.clone()
            }
        )
        .is_err()
    );
    assert!(
        add_participation(
            &mut c,
            &Participation {
                id: "p3".into(),
                kind: "nap".into(),
                ..p.clone()
            }
        )
        .is_err()
    );
    assert_eq!(participation(&c, "c1").unwrap().len(), 1);
    delete_participation(&mut c, "p1").unwrap();
    assert!(participation(&c, "c1").unwrap().is_empty());
}

#[test]
fn exports_hide_student_names_numbers_and_emails_but_not_ordinary_words() {
    let mut c = db();
    let mut s = student("s1", "Grace", "Okafor");
    s.student_number = "S-20117".into();
    s.email = "grace.o@school.example".into();
    save(&mut c, &s).unwrap();
    save(&mut c, &student("s2", "José", "Núñez")).unwrap();
    let mut a = "Grace Okafor and Okafor's group; ask Jose Nunez and José. Grace period: 2 days. S-20117, grace.o@school.example".to_string();
    let mut b = "Nothing about students.".to_string();
    let n = hide_students(&c, &mut [&mut a, &mut b]).unwrap();
    assert_eq!(
        a,
        "[student] and [student]'s group; ask [student] and [student]. [student] period: 2 days. [student], [student]"
    );
    assert_eq!(b, "Nothing about students.");
    assert_eq!(n, 7);
    // "grace" in lower case is an ordinary word.
    let mut lower = "with grace and care".to_string();
    hide_students(&c, &mut [&mut lower]).unwrap();
    assert_eq!(lower, "with grace and care");
}

#[test]
fn student_names_reach_the_ai_redactor() {
    let mut c = db();
    let mut s = student("s1", "Maria", "López");
    s.preferred_name = "Mari".into();
    s.student_number = "778899".into();
    save(&mut c, &s).unwrap();
    let terms = private_terms(&c).unwrap();
    assert!(terms.contains(&"Maria López".to_string()));
    assert!(terms.contains(&"Mari López".to_string()));
    assert!(terms.contains(&"778899".to_string()));
    let r = crate::ai::redact::Redactor::new(&terms);
    let mut st = crate::ai::redact::RedactState::default();
    let out = r.redact("maria lopez asked; Mari too (778899)", &mut st);
    assert!(
        !out.to_lowercase().contains("maria")
            && !out.contains("López")
            && !out.contains("Mari ")
            && !out.contains("778899"),
        "{out}"
    );
}

#[test]
fn mentions_find_the_name_in_the_teachers_own_text() {
    let mut c = db();
    save(&mut c, &student("s1", "Maria", "López")).unwrap();
    c.execute_batch(
        "INSERT INTO notes (id, title, body) VALUES ('n1', 'Parent meeting', 'Talked about Maria López and her project.');
         INSERT INTO todos (id, text) VALUES ('t1', 'Email maria lópez about the lab');
         INSERT INTO todos (id, text) VALUES ('t2', 'Order pipettes');",
    )
    .unwrap();
    let found = mentions(&c, "s1").unwrap();
    let kinds: Vec<(&str, &str)> = found.iter().map(|m| (m.kind, m.id.as_str())).collect();
    assert!(kinds.contains(&("note", "n1")));
    assert!(kinds.contains(&("todo", "t1")));
    assert!(!kinds.iter().any(|(_, id)| *id == "t2"));
}

#[test]
fn sample_class_lists_are_added_once_and_removed_with_the_sample_data() {
    let mut c = db();
    c.execute_batch("UPDATE courses SET is_sample = 1, class_size = 10;")
        .unwrap();
    let mut n = 0;
    let mut next = |p: &str| {
        n += 1;
        format!("{p}{n}")
    };
    let added = add_samples(&mut c, &mut next).unwrap();
    assert_eq!(added, 20);
    assert_eq!(add_samples(&mut c, &mut next).unwrap(), 0);
    assert_eq!(sessions(&c, "c1").unwrap().len(), 3);
    crate::repo::remove_sample(&mut c).unwrap();
    assert!(list(&c).unwrap().is_empty());
}

/// A minimal .xlsx (two sheets, inline strings), as spreadsheet programs write them.
fn write_xlsx(path: &std::path::Path, sheets: &[(&str, &[&[&str]])]) {
    use std::io::Write;
    let mut z = zip::ZipWriter::new(std::fs::File::create(path).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    let mut put = |name: &str, body: String| {
        z.start_file(name, opts).unwrap();
        z.write_all(body.as_bytes()).unwrap();
    };
    let overrides: String = (1..=sheets.len())
        .map(|i| format!(r#"<Override PartName="/xl/worksheets/sheet{i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>"#))
        .collect();
    put(
        "[Content_Types].xml",
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>{overrides}</Types>"#
        ),
    );
    put("_rels/.rels", r#"<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>"#.into());
    let list: String = sheets
        .iter()
        .enumerate()
        .map(|(i, (n, _))| format!(r#"<sheet name="{n}" sheetId="{0}" r:id="rId{0}"/>"#, i + 1))
        .collect();
    put(
        "xl/workbook.xml",
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>{list}</sheets></workbook>"#
        ),
    );
    let rels: String = (1..=sheets.len())
        .map(|i| format!(r#"<Relationship Id="rId{i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{i}.xml"/>"#))
        .collect();
    put(
        "xl/_rels/workbook.xml.rels",
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{rels}</Relationships>"#
        ),
    );
    for (i, (_, rows)) in sheets.iter().enumerate() {
        let body: String = rows
            .iter()
            .enumerate()
            .map(|(r, cells)| {
                let cells: String = cells
                    .iter()
                    .enumerate()
                    .filter(|(_, v)| !v.is_empty())
                    .map(|(c, v)| {
                        format!(
                            r#"<c r="{}{}" t="inlineStr"><is><t>{v}</t></is></c>"#,
                            (b'A' + c as u8) as char,
                            r + 1
                        )
                    })
                    .collect();
                format!(r#"<row r="{}">{cells}</row>"#, r + 1)
            })
            .collect();
        put(
            &format!("xl/worksheets/sheet{}.xml", i + 1),
            format!(
                r#"<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>{body}</sheetData></worksheet>"#
            ),
        );
    }
    z.finish().unwrap();
}

#[test]
fn excel_class_lists_are_read_sheet_by_sheet() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("period2.xlsx");
    write_xlsx(
        &path,
        &[
            (
                "Period 2",
                &[
                    &["Name", "Student number"],
                    &["Okonkwo, Adaeze", "S-2001"],
                    &["", ""],
                    &["Rafael Gómez Soto", "S-2010"],
                ],
            ),
            ("Empty", &[]),
        ],
    );
    let sheets = super::commands::read_sheets(&path).unwrap();
    // The empty sheet is left out, and so is the blank row.
    assert_eq!(sheets.len(), 1);
    assert_eq!(sheets[0].name, "Period 2");
    assert_eq!(
        sheets[0].rows,
        vec![
            vec!["Name".to_string(), "Student number".into()],
            vec!["Okonkwo, Adaeze".into(), "S-2001".into()],
            vec!["Rafael Gómez Soto".into(), "S-2010".into()],
        ]
    );
    // Not a spreadsheet: a plain message, not a crash.
    std::fs::write(dir.path().join("fake.xlsx"), b"hello").unwrap();
    assert!(super::commands::read_sheets(&dir.path().join("fake.xlsx")).is_err());
}

#[test]
fn enrolment_counts_only_students_not_already_in_the_course() {
    let mut conn = crate::ai::test_db();
    conn.execute_batch("INSERT INTO courses (id, code, name) VALUES ('c', 'C1', 'Course');")
        .unwrap();
    let rows = |n: &str| super::StudentInput {
        given_name: n.into(),
        family_name: "Test".into(),
        ..Default::default()
    };
    let mut k = 0;
    let mut id = || {
        k += 1;
        format!("s{k}")
    };
    let first = super::import(
        &mut conn,
        Some("c"),
        &[rows("Ana"), rows("Ben")],
        false,
        &mut id,
    )
    .unwrap();
    assert_eq!(first.enrolled, 2);
    // Ana again plus a newcomer: only the newcomer is a new enrolment, in the preview and for real.
    let preview = super::import(
        &mut conn,
        Some("c"),
        &[rows("Ana"), rows("Cy")],
        true,
        &mut id,
    )
    .unwrap();
    assert_eq!(
        (preview.matched, preview.added, preview.enrolled),
        (1, 1, 1)
    );
    let done = super::import(
        &mut conn,
        Some("c"),
        &[rows("Ana"), rows("Cy")],
        false,
        &mut id,
    )
    .unwrap();
    assert_eq!(done.enrolled, 1);
    assert_eq!(
        super::enroll(&mut conn, "c", &["s1".to_string()], None).unwrap(),
        0
    );
}
