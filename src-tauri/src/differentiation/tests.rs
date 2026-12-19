use rusqlite::Connection;

use super::*;
use crate::trash::{self, Kind};

fn db() -> Connection {
    let c = crate::ai::test_db();
    c.execute_batch(
        "INSERT INTO courses (id, code, name) VALUES ('c1', 'BIO 201', 'Cell Biology');
         INSERT INTO curriculum_nodes (id, course_id, parent_id, kind, title, position) VALUES
           ('u1', 'c1', NULL, 'unit', 'Cells', 0),
           ('l1', 'c1', 'u1', 'lesson', 'Respiration', 0);
         INSERT INTO lessons (id, planned_minutes) VALUES ('l1', 50);
         INSERT INTO lesson_objectives (id, lesson_id, text, bloom_level, position) VALUES
           ('ob1', 'l1', 'Describe the stages of respiration', 'understand', 0),
           ('ob2', 'l1', 'Compare aerobic and anaerobic respiration', 'analyze', 1);",
    )
    .unwrap();
    c
}

fn content() -> AdaptationContent {
    AdaptationContent {
        objectives: vec![
            AdaptedObjective {
                text: "  Name the stages  ".into(),
                bloom: "remember".into(),
                based_on: Some("ob1".into()),
            },
            AdaptedObjective {
                text: "   ".into(),
                bloom: String::new(),
                based_on: None,
            },
        ],
        components: vec![AdaptedComponent {
            kind: "activity".into(),
            title: "Card sort".into(),
            minutes: 15,
            notes: String::new(),
        }],
        sections: [
            ("content".to_string(), " Short steps ".to_string()),
            ("homework".to_string(), "  ".to_string()),
        ]
        .into(),
        strategies: vec!["Word bank".into(), "word bank".into(), " ".into()],
        notes: String::new(),
    }
}

fn new(c: &mut Connection) -> Adaptation {
    create(
        c,
        NewAdaptation {
            lesson_id: "l1".into(),
            level: "support".into(),
            title: " More support ".into(),
            content: content(),
            source: "manual".into(),
            lesson_hash: "h1".into(),
        },
    )
    .unwrap()
}

#[test]
fn create_tidies_content_and_keeps_the_lesson() {
    let mut c = db();
    let a = new(&mut c);
    assert_eq!(a.meta.title, "More support");
    assert_eq!(a.meta.lesson_title, "Respiration");
    assert_eq!(a.meta.course_id, "c1");
    assert_eq!(a.meta.revision, 1);
    assert_eq!(a.content.objectives.len(), 1);
    assert_eq!(a.content.objectives[0].text, "Name the stages");
    assert_eq!(a.content.sections.len(), 1);
    assert_eq!(a.content.sections["content"], "Short steps");
    assert_eq!(a.content.strategies, vec!["Word bank".to_string()]);
    // The lesson itself is untouched.
    let n: i64 = c
        .query_row(
            "SELECT count(*) FROM lesson_objectives WHERE lesson_id = 'l1'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(n, 2);
    assert_eq!(list(&c, Some("c1"), None).unwrap().len(), 1);
    assert_eq!(list(&c, None, Some("l1")).unwrap().len(), 1);
}

#[test]
fn validation_refuses_bad_input() {
    let mut c = db();
    let bad_level = create(
        &mut c,
        NewAdaptation {
            lesson_id: "l1".into(),
            level: "harder".into(),
            title: "x".into(),
            content: AdaptationContent::default(),
            source: "manual".into(),
            lesson_hash: String::new(),
        },
    );
    assert!(bad_level.is_err());
    let mut cc = content();
    cc.components[0].minutes = 0;
    assert!(check_content(&mut cc).is_err());
    let mut cc = content();
    cc.sections.insert("lunch".into(), "x".into());
    assert!(check_content(&mut cc).is_err());
    let missing = create(
        &mut c,
        NewAdaptation {
            lesson_id: "nope".into(),
            level: "support".into(),
            title: "x".into(),
            content: AdaptationContent::default(),
            source: "manual".into(),
            lesson_hash: String::new(),
        },
    );
    assert!(matches!(missing, Err(AppError::NotFound(_))));
}

#[test]
fn stale_objective_links_are_dropped() {
    let mut c = db();
    let mut cc = content();
    cc.objectives[0].based_on = Some("gone".into());
    let a = create(
        &mut c,
        NewAdaptation {
            lesson_id: "l1".into(),
            level: "extension".into(),
            title: "Ext".into(),
            content: cc,
            source: "ai".into(),
            lesson_hash: String::new(),
        },
    )
    .unwrap();
    assert_eq!(a.content.objectives[0].based_on, None);
}

#[test]
fn save_checks_the_revision() {
    let mut c = db();
    let a = new(&mut c);
    let saved = save(
        &mut c,
        &a.meta.id,
        1,
        AdaptationPatch {
            title: Some("Scaffolded".into()),
            level: Some("language".into()),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(saved.meta.title, "Scaffolded");
    assert_eq!(saved.meta.level, "language");
    assert_eq!(saved.meta.revision, 2);
    assert_eq!(saved.content, a.content);
    let stale = save(
        &mut c,
        &a.meta.id,
        1,
        AdaptationPatch {
            title: Some("Lost".into()),
            ..Default::default()
        },
    );
    assert!(matches!(stale, Err(AppError::Conflict(_))));
    assert_eq!(get(&c, &a.meta.id).unwrap().meta.title, "Scaffolded");
}

#[test]
fn trash_restore_and_lesson_delete() {
    let mut c = db();
    let a = new(&mut c);
    trash::move_to_trash(&mut c, Kind::Adaptation, &a.meta.id).unwrap();
    assert!(list(&c, None, None).unwrap().is_empty());
    let items = trash::list(&c).unwrap();
    assert!(
        items
            .iter()
            .any(|i| i.kind == "adaptation" && i.title == "More support (Respiration)")
    );
    trash::restore(&mut c, Kind::Adaptation, &a.meta.id).unwrap();
    assert_eq!(list(&c, None, None).unwrap().len(), 1);
    // Deleting the lesson for good takes its adaptations with it.
    c.execute("DELETE FROM curriculum_nodes WHERE id = 'l1'", [])
        .unwrap();
    let n: i64 = c
        .query_row("SELECT count(*) FROM lesson_adaptations", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 0);
}

#[test]
fn samples_for_the_sample_course() {
    let mut c = db();
    assert_eq!(add_samples(&mut c).unwrap(), 0);
    c.execute("UPDATE courses SET is_sample = 1", []).unwrap();
    c.execute_batch(
        "INSERT INTO lesson_components (id, lesson_id, kind, title, minutes, position) VALUES ('k1', 'l1', 'lecture', 'Talk', 30, 0);
         INSERT INTO lesson_sections (id, lesson_id, kind, title, content_text, position) VALUES ('s1', 'l1', 'content', 'Content', 'Glycolysis first.', 0);",
    )
    .unwrap();
    assert_eq!(add_samples(&mut c).unwrap(), 2);
    assert_eq!(add_samples(&mut c).unwrap(), 0);
    let all = list(&c, None, Some("l1")).unwrap();
    assert_eq!(all.len(), 2);
    let support = get(&c, &all[0].id).unwrap();
    assert_eq!(support.meta.level, "support");
    assert!(support.meta.is_sample);
    assert_eq!(support.content.objectives.len(), 2);
    assert_eq!(support.content.objectives[0].bloom, "remember");
    assert!(support.content.sections["content"].contains("Glycolysis first."));
    let total: u32 = support.content.components.iter().map(|x| x.minutes).sum();
    assert_eq!(total, 30);
    assert!(crate::repo::has_sample_data(&c).unwrap());
    crate::repo::remove_sample(&mut c).unwrap();
    let n: i64 = c
        .query_row("SELECT count(*) FROM lesson_adaptations", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 0);
}

#[test]
fn ai_draft_is_checked_against_the_lesson() {
    use crate::ai::differentiate::{DifferentiateResult, check};
    let c = db();
    let reply = serde_json::json!({
        "title": " Step by step ",
        "objectives": [
            {"text": "List the stages", "bloom": "REMEMBER", "basedOn": "describe the stages of respiration."},
            {"text": "Invented", "bloom": "dance", "basedOn": "An objective the lesson lacks"},
            {"text": "A new one", "bloom": "apply", "basedOn": ""}
        ],
        "timeline": [
            {"kind": "activity", "title": "Sort", "minutes": "20 min"},
            {"kind": "party", "title": "Talk", "minutes": 45},
            {"kind": "lecture", "title": "", "minutes": 5}
        ],
        "sections": {"Content": " Short ", "lunch": "x", "reflection": "y"},
        "strategies": ["Word bank", "word bank", ""],
        "problems": ["from the model"]
    });
    let r: DifferentiateResult = serde_json::from_value(reply).unwrap();
    let r = check(&c, "l1", r).unwrap();
    assert_eq!(r.title, "Step by step");
    assert_eq!(r.objectives[0].based_on_id.as_deref(), Some("ob1"));
    assert_eq!(r.objectives[0].bloom, "remember");
    assert_eq!(r.objectives[1].based_on_id, None);
    assert_eq!(r.objectives[1].bloom, "understand");
    assert_eq!(r.timeline.len(), 2);
    assert_eq!(r.timeline[0].minutes, 20);
    assert_eq!(r.timeline[1].kind, "activity");
    assert_eq!(r.sections.len(), 1);
    assert_eq!(r.sections["content"], "Short");
    assert_eq!(r.strategies, vec!["Word bank".to_string()]);
    assert_eq!(r.lesson_minutes, 50);
    // The model's own "problems" are replaced by what the check found.
    assert_eq!(r.problems.len(), 3, "{:?}", r.problems);
    assert!(r.problems.iter().any(|p| p.contains("does not have")));
    assert!(r.problems.iter().any(|p| p.contains("Compare aerobic")));
    assert!(r.problems.iter().any(|p| p.contains("65 minutes")));
}

#[test]
fn differentiate_task_sends_no_student_data() {
    use crate::ai::DataClass;
    let classes = crate::ai::task_classes("differentiate").unwrap();
    assert!(!classes.contains(&DataClass::StudentAggregate));
    assert!(!classes.contains(&DataClass::StudentIdentifiable));
    assert_eq!(
        crate::ai::analysis::task_for("differentiate"),
        Some("differentiate")
    );
}
