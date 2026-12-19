//! Milestone 6: the AI modules through the whole pipeline (test provider), and their checks.

use std::sync::Mutex;

use rusqlite::{Connection, params};

use super::analysis::{self, AnalysisSpec, PaperResult, ReviewResult, TextbookResult};
use super::run::{self, AiEvent, AiRequest, RunMeta, execute};
use super::sources::{self, CheckStatus};
use super::store::{self, Profile};
use super::{AiError, ProviderKind, test_db};
use crate::extract::PageKind;

const SHA: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const SHA2: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

fn mock_profile(conn: &Connection) {
    store::save_profile(
        conn,
        &Profile {
            id: "mock".into(),
            name: "Test".into(),
            kind: ProviderKind::Mock,
            base_url: None,
            default_model: "mock-fast".into(),
            enabled: true,
            allowed_classes: store::default_classes(),
            key_hint: None,
            position: 0,
        },
    )
    .unwrap();
}

fn add_file(
    conn: &mut Connection,
    sha: &str,
    id: &str,
    title: &str,
    csl: Option<&str>,
    pages: &[&str],
) {
    conn.execute(
        "INSERT INTO file_blobs (sha256, size_bytes, ext, mime, text_status) VALUES (?1, 1000, 'pdf', 'application/pdf', 'done')",
        [sha],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO resources (id, title, kind, blob_sha256, csl_json) VALUES (?1, ?2, 'article', ?3, ?4)",
        params![id, title, sha, csl],
    )
    .unwrap();
    let pages: Vec<String> = pages.iter().map(|p| p.to_string()).collect();
    sources::store_pages(conn, sha, PageKind::Pages, &pages).unwrap();
}

fn seed(conn: &mut Connection) {
    store::save_private_terms(conn, &["Tom Chen".to_string()]).unwrap();
    mock_profile(conn);
    conn.execute_batch(
        "INSERT INTO courses (id, code, name, level) VALUES ('c1', 'BIO 201', 'Cell Biology', 'undergraduate');
         INSERT INTO curriculum_nodes (id, course_id, kind, title) VALUES ('l1', 'c1', 'lesson', 'Osmosis');
         INSERT INTO lessons (id, planned_minutes) VALUES ('l1', 50);
         INSERT INTO lesson_objectives (id, lesson_id, text, position) VALUES
           ('o1', 'l1', 'Understand osmosis in plant cells', 0),
           ('o2', 'l1', 'Calculate water potential from Tom Chen''s data', 1);",
    )
    .unwrap();
    add_file(
        conn,
        SHA,
        "paper",
        "Frye and Edidin 1970",
        Some(
            r#"{"type":"article-journal","title":"The rapid intermixing of cell surface antigens","author":[{"family":"Frye"},{"family":"Edidin"}],"issued":{"date-parts":[[1970]]},"page":"721-724"}"#,
        ),
        &[
            "Lateral diffusion of membrane proteins. We asked whether membrane proteins move freely within the lipid bilayer of living cells.",
            "Tom Chen and colleagues fused mouse and human cells using Sendai virus and labelled their surface antigens. The cells were incubated at 37 degrees for forty minutes.",
            "Within forty minutes the two sets of antigens were completely intermixed over the surface of the hybrid cells. Mixing was slower at lower temperatures.",
            "We conclude that membrane proteins diffuse laterally in a fluid lipid bilayer. The study did not measure diffusion rates directly.",
        ],
    );
    add_file(
        conn,
        SHA2,
        "book",
        "Biology textbook",
        None,
        &[
            "Contents\nChapter 1 Cells 2\nChapter 2 Energy 4\nChapter 3 Genes 6",
            "Chapter 1\nCells and membranes\nEvery cell has a membrane around its cytoplasm. The membrane controls transport.",
            "Chapter 1 Cells and membranes\nThe cytoplasm holds organelles. Membrane transport can be passive or active, and the membrane is selective.",
            "Chapter 2: Energy\nMitochondria carry out respiration. Respiration releases energy from glucose in the mitochondria.",
            "Chapter 2: Energy\nPhotosynthesis stores energy. Respiration and photosynthesis are linked through glucose and mitochondria.",
        ],
    );
}

fn spec(kind: &str) -> AnalysisSpec {
    AnalysisSpec {
        kind: kind.into(),
        resource_id: match kind {
            "paper" => Some("paper".into()),
            "textbook" => Some("book".into()),
            _ => None,
        },
        lesson_id: matches!(kind, "review" | "questions" | "differentiate").then(|| "l1".into()),
        course_id: Some("c1".into()),
        from_page: None,
        to_page: None,
        mode: match kind {
            "paper" => Some("lesson".into()),
            "differentiate" => Some("support".into()),
            _ => None,
        },
        assessment_id: None,
    }
}

// ── Milestone 8: question and rubric drafts ──

#[test]
fn drafted_questions_from_a_lesson_are_checked_like_saved_ones() {
    let mut conn = test_db();
    seed(&mut conn);
    // What would be sent: the private name in the lesson never leaves the computer.
    let payload = run::preview(&conn, &req("questions")).unwrap().unwrap();
    let text = serde_json::to_string(&payload.request).unwrap();
    assert!(!text.contains("Tom Chen"));
    assert!(text.contains("Output format: EduDesk analysis (questions)"));
    assert!(text.contains("Osmosis"));
    let (events, conn) = run(conn, req("questions"));
    let a = store_get(&conn, &analysis_id(&events));
    assert_eq!(a.kind, "questions");
    assert_eq!(a.title, "Osmosis");
    let r: super::drafts::QuestionsResult = serde_json::from_value(a.content).unwrap();
    assert_eq!(r.questions.len(), 5);
    // Kinds written loosely by the model are understood.
    let kinds: Vec<&str> = r.questions.iter().map(|q| q.kind.as_str()).collect();
    assert_eq!(kinds, ["single", "single", "true_false", "short", "essay"]);
    // "true" as a string counts, so the second question has two correct options and is flagged.
    assert!(r.questions[1].problems[0].contains("Only one option"));
    assert!(
        r.questions
            .iter()
            .enumerate()
            .all(|(i, q)| i == 1 || q.problems.is_empty())
    );
    assert_eq!(r.questions[2].answer, Some(true));
    assert_eq!(a.unverified, 1);
    // From a lesson there is no quotation to check.
    assert!(r.questions.iter().all(|q| q.check.is_none()));
}

#[test]
fn drafted_questions_from_library_pages_have_their_quotations_checked() {
    let mut conn = test_db();
    seed(&mut conn);
    let mut r = req("questions");
    let s = r.analysis.as_mut().unwrap();
    s.lesson_id = None;
    s.resource_id = Some("paper".into());
    let (events, conn) = run(conn, r);
    let a = store_get(&conn, &analysis_id(&events));
    assert_eq!(a.title, "Frye and Edidin 1970, pp. 721–724");
    let r: super::drafts::QuestionsResult = serde_json::from_value(a.content).unwrap();
    assert_eq!(r.questions.len(), 6);
    let invented = r.questions.last().unwrap();
    assert_eq!(invented.kind, "numeric");
    assert_eq!(invented.value, Some(42.0));
    assert!(!invented.check.as_ref().unwrap().verified());
    assert!(r.questions[0].check.as_ref().unwrap().verified());
    // The two-correct question and the invented quotation.
    assert_eq!(a.unverified, 2);
}

#[test]
fn drafted_rubric_levels_run_from_best_and_missing_cells_are_flagged() {
    let mut conn = test_db();
    seed(&mut conn);
    conn.execute_batch(
        "INSERT INTO assessments (id, course_id, title, kind, instructions) VALUES ('a1', 'c1', 'Lab report', 'assignment', 'Write up the osmosis lab.');",
    )
    .unwrap();
    let mut r = req("rubric");
    r.analysis.as_mut().unwrap().assessment_id = Some("a1".into());
    let payload = run::preview(&conn, &r).unwrap().unwrap();
    let sent = serde_json::to_string(&payload.request).unwrap();
    assert!(sent.contains("Write up the osmosis lab."));
    assert!(
        payload
            .included
            .iter()
            .any(|i| i.label == "Assessment: Lab report")
    );
    let (events, conn) = run(conn, r);
    let a = store_get(&conn, &analysis_id(&events));
    assert_eq!(a.kind, "rubric");
    let r: super::drafts::RubricResult = serde_json::from_value(a.content).unwrap();
    let labels: Vec<&str> = r.levels.iter().map(|l| l.label.as_str()).collect();
    assert_eq!(
        labels,
        ["Excellent", "Proficient", "Developing", "Beginning"]
    );
    assert_eq!(r.levels[0].points, 4.0);
    // Descriptors moved with their levels.
    assert_eq!(
        r.criteria[0].descriptors,
        [
            "Accurate and thorough",
            "Accurate",
            "Partly accurate",
            "Mostly inaccurate"
        ]
    );
    assert_eq!(r.criteria[2].descriptors[1], "");
    assert_eq!(r.problems.len(), 1);
    assert_eq!(a.unverified, 1);
}

// ── Milestone 12: an adapted lesson ──

#[test]
fn differentiated_draft_is_checked_against_the_lesson() {
    let mut conn = test_db();
    seed(&mut conn);
    let payload = run::preview(&conn, &req("differentiate")).unwrap().unwrap();
    let sent = serde_json::to_string(&payload.request).unwrap();
    assert!(sent.contains("Output format: EduDesk analysis (differentiate)"));
    assert!(sent.contains("MORE SUPPORT"));
    assert!(sent.contains("Osmosis"));
    assert!(!sent.contains("Tom Chen"));
    let (events, conn) = run(conn, req("differentiate"));
    let a = store_get(&conn, &analysis_id(&events));
    assert_eq!(a.kind, "differentiate");
    assert_eq!(a.lesson_id.as_deref(), Some("l1"));
    assert_eq!(a.mode.as_deref(), Some("support"));
    let r: super::differentiate::DifferentiateResult = serde_json::from_value(a.content).unwrap();
    // The first lesson objective is matched; the invented source is not.
    assert_eq!(r.objectives[0].based_on_id.as_deref(), Some("o1"));
    assert_eq!(r.objectives[0].bloom, "understand");
    assert_eq!(r.objectives[1].based_on_id, None);
    // "other" becomes an activity; minutes given as text are read.
    let kinds: Vec<&str> = r.timeline.iter().map(|s| s.kind.as_str()).collect();
    assert_eq!(kinds, ["intro", "activity", "assessment"]);
    assert_eq!(r.timeline[2].minutes, 10);
    assert_eq!(r.lesson_minutes, 50);
    assert!(!r.sections.contains_key("reflection"));
    assert_eq!(r.sections.len(), 2);
    assert_eq!(
        r.strategies,
        [
            "Word bank with pictures",
            "Sentence starters",
            "Worked example first"
        ]
    );
    // The invented source, the second lesson objective left out, and 60 minutes for a 50-minute lesson.
    assert_eq!(r.problems.len(), 3, "{:?}", r.problems);
    assert!(r.problems[0].contains("does not have"));
    assert!(r.problems[1].contains("no adapted version"));
    assert!(r.problems[2].contains("60 minutes"));
    assert_eq!(a.unverified, 3);
}

#[test]
fn differentiated_draft_needs_a_level_and_a_lesson() {
    let mut conn = test_db();
    seed(&mut conn);
    let mut bad = req("differentiate");
    bad.analysis.as_mut().unwrap().mode = Some("advanced".into());
    assert!(
        matches!(run::preview(&conn, &bad).unwrap(), Err(AiError::BadRequest(m)) if m.contains("who the adaptation"))
    );
    let mut no_lesson = req("differentiate");
    no_lesson.analysis.as_mut().unwrap().lesson_id = None;
    assert!(
        matches!(run::preview(&conn, &no_lesson).unwrap(), Err(AiError::BadRequest(m)) if m.contains("Choose a lesson"))
    );
}

fn store_get(conn: &Connection, id: &str) -> analysis::Analysis {
    analysis::get(conn, id).unwrap()
}

fn req(kind: &str) -> AiRequest {
    AiRequest {
        task: analysis::task_for(kind).unwrap().into(),
        prompt: "Prepare this for my class.".into(),
        history: vec![],
        context: vec![],
        target: None,
        profile_id: None,
        model: None,
        allow_student_data: false,
        analysis: Some(spec(kind)),
    }
}

fn run(conn: Connection, req: AiRequest) -> (Vec<AiEvent>, Connection) {
    let db = Mutex::new(conn);
    let events = Mutex::new(Vec::new());
    let emit = |e: AiEvent| events.lock().unwrap().push(e);
    let meta = Mutex::new(RunMeta::default());
    tokio::runtime::Builder::new_current_thread()
        .enable_time()
        .build()
        .unwrap()
        .block_on(execute(&db, "run_m6", req, &emit, &meta));
    (events.into_inner().unwrap(), db.into_inner().unwrap())
}

fn analysis_id(events: &[AiEvent]) -> String {
    match events.last() {
        Some(AiEvent::Done {
            analysis_id: Some(id),
            proposal_id: None,
            ..
        }) => id.clone(),
        other => panic!("no analysis: {other:?}"),
    }
}

#[test]
fn paper_quotes_are_checked_against_their_pages() {
    let mut conn = test_db();
    seed(&mut conn);

    // What is sent: printed page numbers from the citation, the student's name replaced.
    let payload = run::preview(&conn, &req("paper")).unwrap().unwrap();
    let sent = serde_json::to_string(&payload.request).unwrap();
    assert!(
        sent.contains("[Page 721]") && sent.contains("[Page 724]"),
        "{sent}"
    );
    assert!(
        sent.contains("Frye, Edidin (1970)"),
        "citation line is included"
    );
    assert!(
        !sent.contains("Tom Chen"),
        "a private name reached the payload"
    );
    assert!(sent.contains("[NAME_1] and colleagues"));

    let (events, conn) = run(conn, req("paper"));
    let a = analysis::get(&conn, &analysis_id(&events)).unwrap();
    assert_eq!(a.kind, "paper");
    assert_eq!(a.source.as_ref().unwrap().label, "pp. 721–724");
    let r: PaperResult = serde_json::from_value(a.content.clone()).unwrap();
    let statuses: Vec<(CheckStatus, Option<&str>)> = r
        .findings
        .iter()
        .map(|f| {
            let c = f.check.as_ref().unwrap();
            (c.status, c.found_on.as_deref())
        })
        .collect();
    assert_eq!(
        statuses,
        vec![
            (CheckStatus::Exact, Some("721")),
            (CheckStatus::Exact, Some("722")),
            (CheckStatus::Exact, Some("723")),
            (CheckStatus::Exact, Some("724")),
            // Right words, wrong page: EduDesk names the right one.
            (CheckStatus::OtherPage, Some("722")),
            // Invented: flagged.
            (CheckStatus::NotFound, None),
        ]
    );
    // The name is back in the stored quotation, and it still checks out.
    assert!(r.findings[1].quote.starts_with("Tom Chen and colleagues"));
    assert_eq!(a.unverified, 1);
    assert_eq!(r.objectives.len(), 3);
    assert!(r.sections.contains_key("introduction"));

    // Listed for the resource; applying and discarding are recorded.
    assert_eq!(
        analysis::list(&conn, "paper", Some("paper"), None)
            .unwrap()
            .len(),
        1
    );
    analysis::set_status(&conn, &a.id, "applied").unwrap();
    assert_eq!(analysis::get(&conn, &a.id).unwrap().status, "applied");
    analysis::set_status(&conn, &a.id, "discarded").unwrap();
    assert!(
        analysis::list(&conn, "paper", Some("paper"), None)
            .unwrap()
            .is_empty()
    );
    assert!(analysis::set_status(&conn, &a.id, "maybe").is_err());
}

#[test]
fn textbook_units_follow_chapters_and_concepts_are_checked() {
    let mut conn = test_db();
    seed(&mut conn);
    let info = sources::info(&conn, "book").unwrap();
    assert_eq!(info.page_count, 5);
    let outline: Vec<(&str, u32)> = info
        .outline
        .iter()
        .map(|o| (o.title.as_str(), o.page))
        .collect();
    assert_eq!(
        outline,
        vec![
            ("Chapter 1: Cells and membranes", 2),
            ("Chapter 2: Energy", 4)
        ]
    );

    let (events, conn) = run(conn, req("textbook"));
    let a = analysis::get(&conn, &analysis_id(&events)).unwrap();
    let r: TextbookResult = serde_json::from_value(a.content.clone()).unwrap();
    assert_eq!(r.units.len(), 2);
    let u = &r.units[0];
    assert_eq!((u.pages.as_str(), u.page_status.as_str()), ("2-3", "ok"));
    let found: Vec<(&str, bool)> = u
        .concept_checks
        .iter()
        .map(|c| (c.term.as_str(), c.found))
        .collect();
    assert!(found.contains(&("membrane", true)), "{found:?}");
    assert!(
        found.contains(&("quantum entanglement", false)),
        "{found:?}"
    );
    assert!(u.lessons.iter().all(|l| l.page_status == "ok"));
    assert!(
        r.units[1]
            .concept_checks
            .iter()
            .any(|c| c.term == "mitochondria" && c.found)
    );
    // One invented concept per unit.
    assert_eq!(a.unverified, 2);
}

#[test]
fn textbook_page_ranges_outside_the_pages_sent_are_flagged() {
    let used = analysis::SourceUsed {
        title: "t".into(),
        page_kind: "pages".into(),
        offset: 100,
        from: 1,
        to: 10,
        label: String::new(),
    };
    let pages: Vec<(u32, String)> = (1..=10).map(|p| (p, format!("page {p} osmosis"))).collect();
    let r = analysis::check_textbook(
        serde_json::from_value(serde_json::json!({"units": [
            {"title": "In range", "pages": "101-105", "concepts": ["osmosis"], "lessons": [{"title": "a", "pages": "pp. 106–110"}, {"title": "b", "pages": "140"}, {"title": "c"}]},
            {"title": "Out of range", "pages": "90-95", "concepts": []},
            {"title": "   ", "pages": "101"}
        ]}))
        .unwrap(),
        &pages,
        &used,
    );
    assert_eq!(r.units.len(), 2, "untitled units are dropped");
    assert_eq!(r.units[0].page_status, "ok");
    assert!(r.units[0].concept_checks[0].found);
    let lessons: Vec<&str> = r.units[0]
        .lessons
        .iter()
        .map(|l| l.page_status.as_str())
        .collect();
    assert_eq!(lessons, vec!["ok", "outside", "missing"]);
    assert_eq!(r.units[1].page_status, "outside");
}

#[test]
fn lesson_review_uses_the_lesson_without_leaking_names() {
    let mut conn = test_db();
    seed(&mut conn);
    let payload = run::preview(&conn, &req("review")).unwrap().unwrap();
    let sent = serde_json::to_string(&payload.request).unwrap();
    assert!(sent.contains("Understand osmosis in plant cells"));
    assert!(!sent.contains("Tom Chen"));

    let (events, conn) = run(conn, req("review"));
    let a = analysis::get(&conn, &analysis_id(&events)).unwrap();
    assert_eq!(
        (a.title.as_str(), a.lesson_id.as_deref()),
        ("Osmosis", Some("l1"))
    );
    let r: ReviewResult = serde_json::from_value(a.content).unwrap();
    assert_eq!(r.checks.len(), 6);
    assert_eq!(r.objectives.len(), 2);
    assert!(!r.objectives[0].measurable);
    assert_eq!(r.objectives[0].rewrite, "Explain osmosis in plant cells");
    // Names come back in what the teacher sees.
    assert_eq!(
        r.objectives[1].text,
        "Calculate water potential from Tom Chen's data"
    );
    assert!(r.objectives[1].rewrite.is_empty());
}

#[test]
fn bad_replies_and_bad_requests_save_nothing() {
    let mut conn = test_db();
    seed(&mut conn);
    let s = spec("paper");
    let none = Default::default();
    for reply in ["I'm sorry, I can't read that.", "{\"findings\": 3}", "{}"] {
        let r = analysis::finish(&conn, "r", &s, reply, &none).unwrap();
        assert!(matches!(r, Err(AiError::Provider(_))), "{reply}: {r:?}");
    }
    let count: i64 = conn
        .query_row("SELECT count(*) FROM ai_analyses", [], |r| r.get(0))
        .unwrap();
    assert_eq!(count, 0);

    // Fenced JSON with a sentence around it is accepted.
    let v = analysis::parse_reply("Here it is:\n```json\n{\"units\": []}\n```\nDone.").unwrap();
    assert!(v.get("units").is_some());

    // A task that does not match the analysis, a suggestion and an analysis at once, pages
    // out of range, a file not read yet, too much text.
    let mut r = req("paper");
    r.task = "lesson.review".into();
    assert!(matches!(
        run::preview(&conn, &r).unwrap(),
        Err(AiError::BadRequest(_))
    ));
    let mut r = req("paper");
    r.target = Some(store::Target {
        kind: "lesson_objectives".into(),
        lesson_id: "l1".into(),
        part: None,
    });
    assert!(matches!(
        run::preview(&conn, &r).unwrap(),
        Err(AiError::BadRequest(_))
    ));
    let mut r = req("paper");
    r.analysis.as_mut().unwrap().from_page = Some(9);
    assert!(matches!(
        run::preview(&conn, &r).unwrap(),
        Err(AiError::BadRequest(_))
    ));
    conn.execute(
        "UPDATE file_blobs SET page_kind = NULL WHERE sha256 = ?1",
        [SHA],
    )
    .unwrap();
    assert!(
        matches!(run::preview(&conn, &req("paper")).unwrap(), Err(AiError::BadRequest(m)) if m.contains("not read"))
    );
    let big = "word ".repeat(50_000);
    sources::store_pages(&mut conn, SHA, PageKind::Pages, &[big.clone(), big]).unwrap();
    assert!(
        matches!(run::preview(&conn, &req("paper")).unwrap(), Err(AiError::BadRequest(m)) if m.contains("Pick about"))
    );
}

#[test]
fn page_offset_is_automatic_from_the_citation_or_set_by_the_teacher() {
    let mut conn = test_db();
    seed(&mut conn);
    let i = sources::info(&conn, "paper").unwrap();
    assert_eq!((i.offset, i.auto_offset), (720, true));
    // A book with no citation counts from 1.
    assert_eq!(sources::info(&conn, "book").unwrap().offset, 0);
    conn.execute(
        "UPDATE resources SET page_offset = 10 WHERE id = 'book'",
        [],
    )
    .unwrap();
    let i = sources::info(&conn, "book").unwrap();
    assert_eq!((i.offset, i.auto_offset), (10, false));
    // Removing the stored file removes its pages.
    conn.execute("DELETE FROM resources WHERE id = 'book'", [])
        .unwrap();
    conn.execute("DELETE FROM file_blobs WHERE sha256 = ?1", [SHA2])
        .unwrap();
    let n: i64 = conn
        .query_row(
            "SELECT count(*) FROM resource_pages WHERE blob_sha256 = ?1",
            [SHA2],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(n, 0);
}
