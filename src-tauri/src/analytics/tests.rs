use rusqlite::Connection;
use serde_json::json;

use super::*;

fn db() -> Connection {
    let c = crate::ai::test_db();
    c.execute_batch(
        "INSERT INTO courses (id, code, name) VALUES ('c1', 'BIO 201', 'Cell Biology'), ('c2', 'CHEM 101', 'Chemistry');
         INSERT INTO students (id, given_name, family_name) VALUES
           ('s1', 'Ana', 'Ruiz'), ('s2', 'Ben', 'Okafor'), ('s3', 'Cy', 'Lee'), ('s4', 'Dee', 'Park');
         INSERT INTO enrollments (student_id, course_id, left_on) VALUES
           ('s1', 'c1', NULL), ('s2', 'c1', NULL), ('s3', 'c1', NULL), ('s4', 'c1', '2026-02-01');
         INSERT INTO grade_categories (id, course_id, name, weight) VALUES ('g1', 'c1', 'Quizzes', 100);
         INSERT INTO grade_columns (id, course_id, category_id, title, max_points) VALUES
           ('k1', 'c1', 'g1', 'Quiz 1', 10), ('k2', 'c1', 'g1', 'Quiz 2', 10), ('k3', 'c1', 'g1', 'Quiz 3', 10);
         INSERT INTO grade_scores (column_id, student_id, points, status) VALUES
           ('k1', 's1', 10, ''), ('k2', 's1', 9, ''),
           ('k1', 's2', 7, ''), ('k2', 's2', NULL, 'missing'),
           ('k1', 's4', 2, '');
         INSERT INTO attendance_sessions (id, course_id, date) VALUES
           ('a1', 'c1', '2026-02-02'), ('a2', 'c1', '2026-02-04'), ('a3', 'c1', '2026-02-09'), ('a4', 'c1', '2026-03-30');
         INSERT INTO attendance_records (session_id, student_id, status) VALUES
           ('a1', 's1', 'present'), ('a2', 's1', 'present'), ('a3', 's1', 'late'),
           ('a1', 's2', 'absent'), ('a2', 's2', 'absent'), ('a3', 's2', 'present'),
           ('a1', 's3', 'excused'),
           ('a4', 's1', 'absent');
         INSERT INTO assessments (id, course_id, title) VALUES ('as1', 'c1', 'Quiz 1');
         INSERT INTO questions (id, course_id, kind, stem) VALUES ('q1', 'c1', 'short', 'Why?'), ('q2', 'c1', 'short', 'How?');
         INSERT INTO outcomes (id, course_id, text) VALUES ('o1', 'c1', 'Explain'), ('o2', 'c1', 'Compare');
         INSERT INTO question_outcomes (question_id, outcome_id) VALUES ('q1', 'o1'), ('q2', 'o1');",
    )
    .unwrap();
    c
}

fn ids(v: &[&str]) -> Vec<String> {
    v.iter().map(|s| s.to_string()).collect()
}

#[test]
fn course_figures_count_current_students_only() {
    let c = db();
    let s = course_stats(
        &c,
        &ids(&["c1", "c2", "nope"]),
        "2026-02-01",
        "2026-02-28",
        true,
    )
    .unwrap();
    assert_eq!(s.len(), 2, "unknown courses are skipped");
    let bio = &s[0];
    assert_eq!(bio.enrolled, Some(3));
    assert_eq!(
        (bio.assessments, bio.questions, bio.outcomes_assessed),
        (1, 2, 1)
    );
    let g = bio.grades.as_ref().unwrap();
    assert_eq!(
        (g.students, g.graded, g.columns, g.columns_graded),
        (3, 2, 3, 2)
    );
    // s1: 19/20 = 95 %; s2: 7/20 = 35 % (the missing quiz counts as zero). s4 left.
    assert!((g.average.unwrap() - 65.0).abs() < 1e-9, "{:?}", g.average);
    assert_eq!(g.median, g.average);
    assert_eq!(g.missing, 1);
    assert_eq!(g.below_passing, 1);
    let a = g.letters.iter().find(|l| l.label == "A").unwrap();
    let f = g.letters.iter().find(|l| l.label == "F").unwrap();
    assert_eq!((a.count, f.count), (1, 1));
    assert_eq!(g.categories.len(), 1);
    assert_eq!(g.categories[0].name, "Quizzes");

    let at = bio.attendance.as_ref().unwrap();
    assert_eq!(at.sessions, 3, "the session after the period is left out");
    assert_eq!((at.present, at.late, at.absent, at.excused), (3, 1, 2, 1));
    assert!((at.rate.unwrap() - 4.0 / 6.0).abs() < 1e-9);
    assert_eq!(at.weeks.len(), 2);
    assert_eq!(at.weeks[0].week, "2026-02-02");
    assert_eq!(at.weeks[0].sessions, 2);
    assert_eq!(at.weeks[1].week, "2026-02-09");
    assert_eq!(at.students_below, 1, "s2 attended one of three");

    let chem = &s[1];
    assert_eq!(chem.enrolled, Some(0));
    assert!(chem.grades.is_none() && chem.attendance.is_none());
}

#[test]
fn nothing_about_students_while_locked() {
    let c = db();
    let s = course_stats(&c, &ids(&["c1"]), "2026-01-01", "2026-12-31", false).unwrap();
    assert_eq!(s[0].enrolled, None);
    assert!(s[0].grades.is_none() && s[0].attendance.is_none());
    assert_eq!(s[0].questions, 2);
    let text = serde_json::to_string(
        &course_stats(&c, &ids(&["c1"]), "2026-01-01", "2026-12-31", true).unwrap(),
    )
    .unwrap();
    for name in ["Ana", "Ruiz", "s1", "s2"] {
        assert!(!text.contains(name), "{name} must not leave the module");
    }
    assert!(course_stats(&c, &ids(&["c1"]), "yesterday", "2026-12-31", true).is_err());
}

#[test]
fn helpers() {
    assert_eq!(rate(0, 0, 0), None);
    assert_eq!(rate(1, 1, 2), Some(0.5));
    assert_eq!(monday("2026-02-08").as_deref(), Some("2026-02-02"));
    assert_eq!(monday("2026-02-09T10:00:00").as_deref(), Some("2026-02-09"));
    assert_eq!(median(&mut [3.0, 1.0, 2.0, 10.0]), Some(2.5));
    assert_eq!(median(&mut []), None);
}

#[test]
fn saved_reports_round_trip() {
    let c = db();
    assert!(list_reports(&c).unwrap().is_empty());
    let r = save_report(
        &c,
        SavedReport {
            id: String::new(),
            title: "  Term review ".into(),
            config: json!({"from": "2026-01-01"}),
            created_at: String::new(),
            updated_at: String::new(),
        },
    )
    .unwrap();
    assert_eq!(r.title, "Term review");
    assert!(r.id.starts_with("rep_"));
    let r2 = save_report(
        &c,
        SavedReport {
            title: "Spring review".into(),
            config: json!({"from": "2026-02-01"}),
            ..r.clone()
        },
    )
    .unwrap();
    assert_eq!(r2.id, r.id);
    assert_eq!(r2.created_at, r.created_at);
    assert_eq!(r2.config["from"], "2026-02-01");
    let gone = delete_report(&c, &r.id).unwrap();
    assert!(list_reports(&c).unwrap().is_empty());
    // Undo puts it back with the same id and creation time.
    let back = save_report(&c, gone.clone()).unwrap();
    assert_eq!((back.id, back.created_at), (gone.id, gone.created_at));

    let bad = |title: &str, config| SavedReport {
        id: String::new(),
        title: title.into(),
        config,
        created_at: String::new(),
        updated_at: String::new(),
    };
    assert!(save_report(&c, bad(" ", json!({}))).is_err());
    assert!(save_report(&c, bad("x", json!([1]))).is_err());
    assert!(save_report(&c, bad("x", json!({"big": "a".repeat(70_000)}))).is_err());
    assert!(delete_report(&c, "rep_nope").is_err());
}
