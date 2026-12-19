use rusqlite::Connection;

use super::*;
use crate::trash::{self, Kind};

fn db() -> Connection {
    let c = crate::ai::test_db();
    c.execute_batch(
        "INSERT INTO courses (id, code, name) VALUES ('c1', 'BIO 201', 'Cell Biology'), ('c2', 'CHEM 101', 'Chemistry');
         INSERT INTO outcomes (id, course_id, code, text, position) VALUES
           ('o1', 'c1', 'CO1', 'Explain cell structure', 0),
           ('o2', 'c1', 'CO2', 'Describe respiration', 1),
           ('o3', 'c2', 'CO1', 'Balance equations', 0);",
    )
    .unwrap();
    c
}

fn std(code: &str, text: &str) -> Standard {
    Standard {
        id: String::new(),
        code: code.into(),
        text: text.into(),
        grouping: String::new(),
        links: 0,
    }
}

fn framework(c: &mut Connection) -> FrameworkFull {
    framework_create(
        c,
        FrameworkInput {
            name: "  Science  ".into(),
            description: String::new(),
            standards: vec![
                std("A.1", "First"),
                std("A.2", "Second"),
                std("A.3", "Third"),
            ],
        },
    )
    .unwrap()
}

#[test]
fn planner_settings_round_trip_with_defaults() {
    let mut c = db();
    assert_eq!(planner_get(&c, "c1").unwrap(), PlannerSettings::default());
    assert!(PlannerSettings::default().keep_exam_days_free);
    let s = PlannerSettings {
        locked: vec!["l1".into(), "l2".into(), "l1".into()],
        from: Some("2026-09-01".into()),
        to: Some("2026-12-18".into()),
        weekdays: vec![5, 1, 3, 1],
        time: Some("09:30".into()),
        keep_exam_days_free: false,
        strategy: Some("unit-buffers".into()),
    };
    let saved = planner_save(&mut c, "c1", s).unwrap();
    assert_eq!(saved.locked, vec!["l1", "l2"]);
    assert_eq!(saved.weekdays, vec![1, 3, 5]);
    assert_eq!(planner_get(&c, "c1").unwrap(), saved);
    // A missing field takes its default; JSON from the window uses camelCase.
    let parsed: PlannerSettings = serde_json::from_str(r#"{"locked":[]}"#).unwrap();
    assert!(parsed.keep_exam_days_free);
    assert!(serde_json::from_str::<PlannerSettings>(r#"{"lockd":[]}"#).is_err());
}

#[test]
fn planner_settings_are_checked() {
    let mut c = db();
    let bad = |f: fn(&mut PlannerSettings)| {
        let mut s = PlannerSettings::default();
        f(&mut s);
        s
    };
    for s in [
        bad(|s| s.from = Some("2026-13-01".into())),
        bad(|s| s.to = Some("tomorrow".into())),
        bad(|s| {
            s.from = Some("2026-10-01".into());
            s.to = Some("2026-09-01".into())
        }),
        bad(|s| s.weekdays = vec![0]),
        bad(|s| s.time = Some("25:00".into())),
        bad(|s| s.strategy = Some("random".into())),
        bad(|s| s.locked = vec![String::new()]),
    ] {
        assert!(matches!(
            planner_save(&mut c, "c1", s),
            Err(AppError::Validation(_))
        ));
    }
    assert!(matches!(
        planner_save(&mut c, "nope", PlannerSettings::default()),
        Err(AppError::NotFound(_))
    ));
    // Damaged stored settings fall back to the defaults.
    c.execute(
        "INSERT INTO planner_settings (course_id, settings_json) VALUES ('c2', '{\"weekdays\":[9]}')",
        [],
    )
    .unwrap();
    assert_eq!(planner_get(&c, "c2").unwrap(), PlannerSettings::default());
}

#[test]
fn planner_settings_go_with_their_course() {
    let mut c = db();
    planner_save(&mut c, "c1", PlannerSettings::default()).unwrap();
    c.execute("DELETE FROM courses WHERE id = 'c1'", [])
        .unwrap();
    let n: i64 = c
        .query_row("SELECT count(*) FROM planner_settings", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 0);
}

#[test]
fn frameworks_create_edit_and_keep_ids() {
    let mut c = db();
    let f = framework(&mut c);
    assert_eq!(f.meta.name, "Science");
    assert_eq!(f.meta.standard_count, 3);
    assert!(f.standards.iter().all(|s| !s.id.is_empty()));
    assert_eq!(frameworks_list(&c).unwrap().len(), 1);

    // Reorder, edit, drop one and add one: kept standards keep their ids.
    let mut list = f.standards.clone();
    let dropped = list.remove(1);
    list.reverse();
    list[0].text = "Third, edited".into();
    list.push(std("A.4", "Fourth"));
    let saved = framework_save(
        &mut c,
        &f.meta.id,
        &f.meta.updated_at,
        FrameworkInput {
            name: "Science v2".into(),
            description: "d".into(),
            standards: list,
        },
    )
    .unwrap();
    let codes: Vec<_> = saved.standards.iter().map(|s| s.code.as_str()).collect();
    assert_eq!(codes, ["A.3", "A.1", "A.4"]);
    assert_eq!(saved.standards[0].id, f.standards[2].id);
    assert_eq!(saved.standards[0].text, "Third, edited");
    assert!(!saved.standards.iter().any(|s| s.id == dropped.id));
    assert_ne!(saved.meta.updated_at, f.meta.updated_at);

    // Saving from the old version is refused, not overwritten.
    let stale = framework_save(
        &mut c,
        &f.meta.id,
        &f.meta.updated_at,
        FrameworkInput {
            name: "Old".into(),
            description: String::new(),
            standards: vec![],
        },
    );
    assert!(matches!(stale, Err(AppError::Conflict(_))));
    assert_eq!(
        framework_get(&c, &f.meta.id).unwrap().meta.name,
        "Science v2"
    );
}

#[test]
fn frameworks_are_checked() {
    let mut c = db();
    let input = |name: &str, standards: Vec<Standard>| FrameworkInput {
        name: name.into(),
        description: String::new(),
        standards,
    };
    assert!(framework_create(&mut c, input("  ", vec![])).is_err());
    assert!(framework_create(&mut c, input("X", vec![std("A", "  ")])).is_err());
    let f = framework(&mut c);
    let g = framework(&mut c);
    // A standard of another framework cannot be moved in by id.
    let mut stolen = g.standards[0].clone();
    stolen.text = "mine now".into();
    let r = framework_save(
        &mut c,
        &f.meta.id,
        &f.meta.updated_at,
        input("F", vec![stolen]),
    );
    assert!(matches!(r, Err(AppError::Validation(_))));
    assert_eq!(
        framework_get(&c, &g.meta.id).unwrap().standards[0].text,
        "First"
    );
    // The same standard twice.
    let twice = vec![f.standards[0].clone(), f.standards[0].clone()];
    assert!(framework_save(&mut c, &f.meta.id, &f.meta.updated_at, input("F", twice)).is_err());
    // Nothing was half-written.
    assert_eq!(framework_get(&c, &f.meta.id).unwrap().standards.len(), 3);
    assert_eq!(frameworks_list(&c).unwrap().len(), 2);
}

#[test]
fn links_follow_outcomes_standards_and_the_trash() {
    let mut c = db();
    let f = framework(&mut c);
    let [a, b, s3] = [0, 1, 2].map(|i| f.standards[i].id.clone());
    links_set(&mut c, "o1", &[a.clone(), b.clone()]).unwrap();
    links_set(&mut c, "o2", std::slice::from_ref(&b)).unwrap();
    links_set(&mut c, "o3", std::slice::from_ref(&a)).unwrap();
    let l = links_for_course(&c, "c1").unwrap();
    assert_eq!(l.len(), 3);
    assert!(l.iter().all(|x| x.outcome_id != "o3"));
    assert_eq!(framework_get(&c, &f.meta.id).unwrap().standards[1].links, 2);

    // Replacing one outcome's links leaves the others alone.
    links_set(&mut c, "o1", std::slice::from_ref(&s3)).unwrap();
    let l = links_for_course(&c, "c1").unwrap();
    assert!(l.contains(&OutcomeLink {
        outcome_id: "o1".into(),
        standard_id: s3.clone()
    }));
    assert!(l.contains(&OutcomeLink {
        outcome_id: "o2".into(),
        standard_id: b.clone()
    }));
    assert_eq!(l.len(), 2);

    // Unknown outcome or standard.
    assert!(matches!(
        links_set(&mut c, "nope", &[]),
        Err(AppError::NotFound(_))
    ));
    assert!(matches!(
        links_set(&mut c, "o1", &["nope".into()]),
        Err(AppError::NotFound(_))
    ));

    // A framework in the Trash hides its links but keeps them for a restore.
    trash::move_to_trash(&mut c, Kind::Framework, &f.meta.id).unwrap();
    assert!(links_for_course(&c, "c1").unwrap().is_empty());
    assert!(frameworks_list(&c).unwrap().is_empty());
    assert!(matches!(
        links_set(&mut c, "o1", std::slice::from_ref(&a)),
        Err(AppError::NotFound(_))
    ));
    let listed = trash::list(&c).unwrap();
    assert!(
        listed
            .iter()
            .any(|i| i.kind == "framework" && i.title == "Science")
    );
    trash::restore(&mut c, Kind::Framework, &f.meta.id).unwrap();
    assert_eq!(links_for_course(&c, "c1").unwrap().len(), 2);

    // Deleting an outcome or a standard removes its links.
    c.execute("DELETE FROM outcomes WHERE id = 'o2'", [])
        .unwrap();
    assert_eq!(links_for_course(&c, "c1").unwrap().len(), 1);
    let kept = framework_get(&c, &f.meta.id).unwrap();
    let without_s3: Vec<Standard> = kept.standards.into_iter().filter(|s| s.id != s3).collect();
    framework_save(
        &mut c,
        &f.meta.id,
        &kept.meta.updated_at,
        FrameworkInput {
            name: "Science".into(),
            description: String::new(),
            standards: without_s3,
        },
    )
    .unwrap();
    assert!(links_for_course(&c, "c1").unwrap().is_empty());

    // Emptying the Trash deletes the framework with its standards and links.
    trash::move_to_trash(&mut c, Kind::Framework, &f.meta.id).unwrap();
    assert_eq!(trash::count_older_than(&c, "9999").unwrap(), 1);
    trash::purge(&mut c, None).unwrap();
    let n: i64 = c
        .query_row(
            "SELECT (SELECT count(*) FROM standards) + (SELECT count(*) FROM outcome_standards)",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(n, 0);
}

#[test]
fn assessed_counts_bank_questions_and_assessments() {
    let c = db();
    c.execute_batch(
        "INSERT INTO questions (id, course_id, kind, stem) VALUES
           ('q1', 'c1', 'essay', 'Q one'), ('q2', 'c1', 'essay', 'Q two'), ('q3', 'c1', 'essay', 'Q three');
         UPDATE questions SET deleted_at = '2026-01-01' WHERE id = 'q3';
         INSERT INTO question_outcomes VALUES ('q1', 'o1'), ('q2', 'o1'), ('q3', 'o2');
         INSERT INTO assessments (id, course_id, title) VALUES ('a1', 'c1', 'Quiz 1'), ('a2', 'c1', 'Old quiz');
         UPDATE assessments SET deleted_at = '2026-01-01' WHERE id = 'a2';
         INSERT INTO assessment_items (id, assessment_id, position, kind, question_id) VALUES
           ('i1', 'a1', 0, 'question', 'q1'), ('i2', 'a1', 1, 'question', 'q2'), ('i3', 'a2', 0, 'question', 'q1');",
    )
    .unwrap();
    let r = assessed_for_course(&c, "c1").unwrap();
    assert_eq!(r.len(), 2);
    assert_eq!(r[0].outcome_id, "o1");
    assert_eq!(r[0].questions, 2);
    assert_eq!(
        r[0].assessments,
        vec![AssessmentRef {
            id: "a1".into(),
            title: "Quiz 1".into()
        }]
    );
    // A question in the Trash does not count.
    assert_eq!(r[1].questions, 0);
    assert!(r[1].assessments.is_empty());
}

#[test]
fn sample_framework_is_sample_data() {
    let mut c = db();
    let f = framework_add_sample(&mut c).unwrap();
    assert!(f.meta.is_sample);
    assert_eq!(f.standards.len(), 12);
    assert!(crate::repo::has_sample_data(&c).unwrap());
    crate::repo::remove_sample(&mut c).unwrap();
    assert!(frameworks_list(&c).unwrap().is_empty());
}
