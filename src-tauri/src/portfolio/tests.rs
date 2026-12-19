use rusqlite::Connection;

use super::*;
use crate::trash::{self, Kind};

fn db() -> Connection {
    let c = crate::ai::test_db();
    c.execute_batch(
        "INSERT INTO academic_years (id, name, start_date, end_date) VALUES ('y1', '2025-26', '2025-09-01', '2026-06-30');
         INSERT INTO terms (id, academic_year_id, name, start_date, end_date) VALUES ('t1', 'y1', 'Spring', '2026-01-10', '2026-05-30');
         INSERT INTO courses (id, code, name, term_id) VALUES ('c1', 'BIO 201', 'Cell Biology', 't1'), ('c2', 'CHEM 101', 'Chemistry', NULL);
         INSERT INTO curriculum_nodes (id, course_id, kind, title) VALUES
           ('l1', 'c1', 'lesson', 'Respiration'), ('l2', 'c1', 'lesson', 'Photosynthesis'), ('l3', 'c2', 'lesson', 'Atoms');
         INSERT INTO lessons (id, status, planned_date) VALUES
           ('l1', 'taught', '2026-02-02T09:00:00'), ('l2', 'ready', '2026-02-04T09:00:00'), ('l3', 'taught', '2025-10-01T09:00:00');
         INSERT INTO lesson_adaptations (id, lesson_id, level, title, content_json) VALUES
           ('a1', 'l1', 'support', 'Support', '{\"strategies\":[\"Word bank\",\"Worked example\"]}'),
           ('a2', 'l2', 'support', 'Support', '{\"strategies\":[\"Word bank\"]}');
         INSERT INTO students (id, given_name, family_name) VALUES ('s1', 'Maria', 'López'), ('s2', 'Tom', 'Chen');
         INSERT INTO enrollments (student_id, course_id) VALUES ('s1', 'c1'), ('s2', 'c1');",
    )
    .unwrap();
    c
}

fn workshop() -> EntryInput {
    EntryInput {
        kind: "development".into(),
        title: "  Assessment workshop ".into(),
        start_date: Some("2026-02-20".into()),
        end_date: Some("2026-02-21".into()),
        organisation: " Teaching centre ".into(),
        hours: Some(12.0),
        description: "Hinge questions.".into(),
        evidence: vec![
            EvidenceRef {
                kind: "course".into(),
                id: "c1".into(),
            },
            EvidenceRef {
                kind: "lesson".into(),
                id: "l1".into(),
            },
            EvidenceRef {
                kind: "course".into(),
                id: "c1".into(),
            },
        ],
        is_sample: false,
    }
}

#[test]
fn entries_round_trip_with_evidence() {
    let mut c = db();
    let e = create(&mut c, workshop()).unwrap();
    assert_eq!(e.title, "Assessment workshop");
    assert_eq!(e.organisation, "Teaching centre");
    assert_eq!(e.evidence.len(), 2, "duplicates dropped");
    assert_eq!(e.evidence[0].title, "BIO 201 Cell Biology");
    assert_eq!(e.evidence[1].title, "Respiration");
    assert_eq!(
        e.evidence[1].course.as_deref(),
        Some("BIO 201 Cell Biology")
    );
    assert!(e.evidence.iter().all(|x| x.available));

    let saved = save(
        &mut c,
        &e.id,
        1,
        EntryInput {
            evidence: vec![EvidenceRef {
                kind: "lesson".into(),
                id: "l2".into(),
            }],
            ..workshop()
        },
    )
    .unwrap();
    assert_eq!(saved.revision, 2);
    assert_eq!(saved.evidence.len(), 1);
    assert!(matches!(
        save(&mut c, &e.id, 1, workshop()),
        Err(AppError::Conflict(_))
    ));
    assert_eq!(list(&c).unwrap().len(), 1);
}

#[test]
fn rejects_bad_entries() {
    let mut c = db();
    for bad in [
        EntryInput {
            kind: "hobby".into(),
            ..workshop()
        },
        EntryInput {
            title: " ".into(),
            ..workshop()
        },
        EntryInput {
            start_date: Some("2026-03-01".into()),
            end_date: Some("2026-02-01".into()),
            ..workshop()
        },
        EntryInput {
            hours: Some(-1.0),
            ..workshop()
        },
        EntryInput {
            evidence: vec![EvidenceRef {
                kind: "student".into(),
                id: "s1".into(),
            }],
            ..workshop()
        },
        EntryInput {
            evidence: vec![EvidenceRef {
                kind: "lesson".into(),
                id: "gone".into(),
            }],
            ..workshop()
        },
    ] {
        assert!(matches!(create(&mut c, bad), Err(AppError::Validation(_))));
    }
    assert!(list(&c).unwrap().is_empty());
}

#[test]
fn evidence_follows_its_target() {
    let mut c = db();
    let e = create(&mut c, workshop()).unwrap();
    trash::move_to_trash(&mut c, Kind::Lesson, "l1").unwrap();
    let in_trash = get(&c, &e.id).unwrap();
    assert_eq!(in_trash.evidence.len(), 2);
    assert!(!in_trash.evidence[1].available);
    trash::restore(&mut c, Kind::Lesson, "l1").unwrap();
    assert!(get(&c, &e.id).unwrap().evidence[1].available);
    // Deleted for good: the evidence goes with it.
    c.execute("DELETE FROM curriculum_nodes WHERE id = 'l1'", [])
        .unwrap();
    let after = get(&c, &e.id).unwrap();
    assert_eq!(after.evidence.len(), 1);
    let left: i64 = c
        .query_row("SELECT count(*) FROM portfolio_evidence", [], |r| r.get(0))
        .unwrap();
    assert_eq!(left, 1);
}

#[test]
fn profile_checks_the_base() {
    let mut c = db();
    assert_eq!(get_profile(&c).unwrap().updated_at, "");
    let saved = save_profile(
        &mut c,
        Profile {
            name: " A. Teacher ".into(),
            role: "Lecturer".into(),
            ..Profile::default()
        },
        "",
    )
    .unwrap();
    assert_eq!(saved.profile.name, "A. Teacher");
    assert!(matches!(
        save_profile(&mut c, Profile::default(), ""),
        Err(AppError::Conflict(_))
    ));
    save_profile(&mut c, Profile::default(), &saved.updated_at).unwrap();
}

#[test]
fn teaching_record_counts_without_names() {
    let mut c = db();
    create(&mut c, workshop()).unwrap();
    let r = teaching_record(&c, "2026-01-01", "2026-06-30", true).unwrap();
    assert_eq!(r.courses.len(), 1, "CHEM 101 was taught before the period");
    let bio = &r.courses[0];
    assert_eq!(bio.code, "BIO 201");
    assert_eq!(bio.term.as_deref(), Some("Spring"));
    assert_eq!((bio.lessons_planned, bio.lessons_taught), (2, 1));
    assert_eq!(bio.adaptations, 2);
    assert_eq!(bio.students, Some(2));
    assert_eq!(r.strategies[0].strategy, "Word bank");
    assert_eq!(r.strategies[0].lessons, 2);
    assert_eq!(r.strategies[1].strategy, "Worked example");
    assert_eq!(r.development_hours, 12.0);
    let json = serde_json::to_string(&r).unwrap();
    assert!(!json.contains("Maria") && !json.contains("Chen"));

    let locked = teaching_record(&c, "2026-01-01", "2026-06-30", false).unwrap();
    assert_eq!(locked.courses[0].students, None);
    assert!(!locked.students_counted);

    let autumn = teaching_record(&c, "2025-09-01", "2025-12-31", true).unwrap();
    assert_eq!(autumn.courses.len(), 1);
    assert_eq!(autumn.courses[0].code, "CHEM 101");
    assert_eq!(autumn.development_hours, 0.0);
    assert!(teaching_record(&c, "2026-02-01", "2026-01-01", true).is_err());
}

#[test]
fn trash_and_samples() {
    let mut c = db();
    let e = create(&mut c, workshop()).unwrap();
    trash::move_to_trash(&mut c, Kind::PortfolioEntry, &e.id).unwrap();
    assert!(list(&c).unwrap().is_empty());
    assert_eq!(trash::list(&c).unwrap()[0].kind, "portfolio_entry");
    trash::restore(&mut c, Kind::PortfolioEntry, &e.id).unwrap();
    assert_eq!(list(&c).unwrap()[0].evidence.len(), 2);

    assert_eq!(add_samples(&mut c).unwrap(), 0, "no sample course yet");
    c.execute("UPDATE courses SET is_sample = 1 WHERE id = 'c1'", [])
        .unwrap();
    assert_eq!(add_samples(&mut c).unwrap(), 3);
    assert_eq!(add_samples(&mut c).unwrap(), 0);
    let teaching = list(&c)
        .unwrap()
        .into_iter()
        .find(|e| e.is_sample && e.kind == "teaching")
        .unwrap();
    assert_eq!(teaching.evidence.len(), 2);
    crate::repo::remove_sample(&mut c).unwrap();
    let left = list(&c).unwrap();
    assert_eq!(left.len(), 1);
    assert!(!left[0].is_sample);
    let orphans: i64 = c
        .query_row(
            "SELECT count(*) FROM portfolio_evidence WHERE entry_id NOT IN (SELECT id FROM portfolio_entries)",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(orphans, 0);
}
