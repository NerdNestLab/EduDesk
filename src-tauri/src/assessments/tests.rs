use super::paper::{self, Paper, Rng, build, letter};
use super::*;

fn db() -> Connection {
    let c = crate::ai::test_db();
    c.execute_batch(
        "INSERT INTO courses (id, code, name) VALUES ('c1', 'BIO 201', 'Cell Biology'), ('c2', 'SCI 110', 'Science');
         INSERT INTO outcomes (id, course_id, code, text, position) VALUES ('o1', 'c1', 'LO1', 'Explain respiration', 0),
           ('o2', 'c2', 'LO1', 'Use a microscope', 0);",
    )
    .unwrap();
    c
}

fn opt(text: &str, correct: bool) -> Choice {
    Choice {
        id: String::new(),
        text: text.into(),
        correct,
        fixed: false,
    }
}

fn question(id: &str, course: Option<&str>, kind: &str, body: QuestionBody) -> Question {
    Question {
        id: id.into(),
        course_id: course.map(String::from),
        kind: kind.into(),
        stem: format!("Question {id}?"),
        body,
        explanation: String::new(),
        points: 1.0,
        difficulty: "medium".into(),
        bloom: String::new(),
        lesson_id: None,
        rubric_id: None,
        source: String::new(),
        origin: "manual".into(),
        tags: Vec::new(),
        outcome_ids: Vec::new(),
        used_in: 0,
        updated_at: String::new(),
    }
}

fn mc(id: &str, course: Option<&str>, tags: &[&str]) -> Question {
    let mut q = question(
        id,
        course,
        "single",
        QuestionBody {
            options: vec![
                opt(&format!("{id} right"), true),
                opt(&format!("{id} wrong 1"), false),
                opt(&format!("{id} wrong 2"), false),
                opt("None of the above", false),
            ],
            ..Default::default()
        },
    );
    q.tags = tags.iter().map(|t| t.to_string()).collect();
    q
}

fn item(id: &str, kind: &str, question: Option<&str>) -> Item {
    Item {
        id: id.into(),
        kind: kind.into(),
        question_id: question.map(String::from),
        title: if kind == "section" {
            "Part".into()
        } else {
            String::new()
        },
        body: String::new(),
        pool: Pool::default(),
        points: None,
    }
}

fn pool(id: &str, count: u32, tags: &[&str]) -> Item {
    Item {
        pool: Pool {
            count,
            tags: tags.iter().map(|t| t.to_string()).collect(),
            ..Pool::default()
        },
        ..item(id, "pool", None)
    }
}

fn assessment(id: &str, course: &str, items: Vec<Item>) -> Assessment {
    Assessment {
        id: id.into(),
        course_id: course.into(),
        title: "Unit quiz".into(),
        kind: "quiz".into(),
        instructions: String::new(),
        due_on: None,
        duration_minutes: Some(30),
        shuffle_questions: true,
        shuffle_options: true,
        rubric_id: None,
        items,
        versions: Vec::new(),
        updated_at: String::new(),
    }
}

fn err(r: AppResult<impl std::fmt::Debug>) -> String {
    match r {
        Err(AppError::Validation(m)) => m,
        other => panic!("expected a validation error, got {other:?}"),
    }
}

fn bank(c: &mut Connection, n: usize, course: Option<&str>, tags: &[&str], prefix: &str) {
    for i in 0..n {
        save_question(c, mc(&format!("{prefix}{i}"), course, tags)).unwrap();
    }
}

fn papers_questions(p: &Paper) -> Vec<String> {
    p.sections
        .iter()
        .flat_map(|s| s.questions.iter().map(|q| q.question_id.clone()))
        .collect()
}

// ───────────────────────────── questions ─────────────────────────────

#[test]
fn each_kind_of_question_is_checked_and_tidied() {
    let ok = |kind: &str, body: QuestionBody| {
        let mut q = question("q", None, kind, body);
        normalize_question(&mut q).map(|_| q)
    };
    // Empty option rows are dropped, ids given, "None of the above" pinned.
    let q = ok(
        "single",
        QuestionBody {
            options: vec![
                opt(" A ", true),
                opt("", false),
                opt("B", false),
                opt("None of the above", false),
            ],
            answers: vec!["left over".into()],
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(q.body.options.len(), 3);
    assert_eq!(q.body.options[0].text, "A");
    assert!(q.body.options.iter().all(|o| !o.id.is_empty()));
    assert!(q.body.options[2].fixed);
    assert!(
        q.body.answers.is_empty(),
        "parts of other kinds are emptied"
    );

    let mc = |opts: Vec<Choice>| QuestionBody {
        options: opts,
        ..Default::default()
    };
    assert!(
        err(ok("single", mc(vec![opt("A", true), opt("B", true)]))).contains("Only one option")
    );
    assert!(
        err(ok("single", mc(vec![opt("A", false), opt("B", false)]))).contains("Mark the correct")
    );
    assert!(err(ok("single", mc(vec![opt("A", true)]))).contains("at least two"));
    assert!(err(ok("multiple", mc(vec![opt("A", true), opt("a", false)]))).contains("Two options"));
    assert!(ok("multiple", mc(vec![opt("A", true), opt("B", true)])).is_ok());
    assert!(err(ok("true_false", QuestionBody::default())).contains("true or false"));
    assert!(err(ok("short", QuestionBody::default())).contains("accepted answer"));
    let q = ok(
        "short",
        QuestionBody {
            answers: vec!["ATP".into(), "atp".into(), " ".into()],
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(q.body.answers, ["ATP"]);
    assert_eq!(q.body.lines, 2);
    assert!(err(ok("numeric", QuestionBody::default())).contains("correct number"));
    assert!(
        err(ok(
            "numeric",
            QuestionBody {
                value: Some(4.0),
                tolerance: -1.0,
                ..Default::default()
            }
        ))
        .contains("margin")
    );
    let pair = |l: &str, r: &str| Pair {
        left: l.into(),
        right: r.into(),
    };
    assert!(
        err(ok(
            "matching",
            QuestionBody {
                pairs: vec![pair("a", "1"), pair("b", "")],
                ..Default::default()
            }
        ))
        .contains("both sides")
    );
    assert!(
        err(ok(
            "matching",
            QuestionBody {
                pairs: vec![pair("a", "1"), pair("b", "1")],
                ..Default::default()
            }
        ))
        .contains("two pairs")
    );
    assert_eq!(ok("essay", QuestionBody::default()).unwrap().body.lines, 10);
    let mut q = question("q", None, "essay", QuestionBody::default());
    q.points = 0.0;
    assert!(err(normalize_question(&mut q)).contains("Points"));
    let mut q = question("q", None, "essay", QuestionBody::default());
    q.stem = "  ".into();
    assert!(err(normalize_question(&mut q)).contains("Write the question"));
    let mut q = question("q", None, "essay", QuestionBody::default());
    q.tags = vec!["#Cells".into(), "cells".into(), " ".into(), "Energy".into()];
    normalize_question(&mut q).unwrap();
    assert_eq!(q.tags, ["Cells", "Energy"]);
}

#[test]
fn questions_round_trip_with_tags_and_outcomes() {
    let mut c = db();
    let mut q = mc("q1", Some("c1"), &["respiration", "cells"]);
    q.outcome_ids = vec!["o1".into()];
    let saved = save_question(&mut c, q).unwrap();
    assert_eq!(saved.tags, ["cells", "respiration"]);
    assert_eq!(saved.outcome_ids, ["o1"]);
    assert!(!saved.updated_at.is_empty());
    // Another course's outcome is refused, and so is an outcome on a shared question.
    let mut q = mc("q2", Some("c1"), &[]);
    q.outcome_ids = vec!["o2".into()];
    assert!(err(save_question(&mut c, q)).contains("another course"));
    let mut q = mc("q3", None, &[]);
    q.outcome_ids = vec!["o1".into()];
    assert!(err(save_question(&mut c, q)).contains("belong to a course"));
    assert_eq!(list_questions(&c).unwrap().len(), 1);
    // A new question from the window has no id yet: it gets one. So do rubrics and assessments.
    let fresh = save_question(&mut c, mc("", Some("c1"), &[])).unwrap();
    assert!(fresh.id.starts_with('q'));
    assert!(!save_rubric(&mut c, rubric("", None)).unwrap().id.is_empty());
    assert!(
        !save_assessment(&mut c, assessment("", "c1", vec![]))
            .unwrap()
            .id
            .is_empty()
    );
}

#[test]
fn an_edited_ai_question_is_labelled_and_other_origins_stay() {
    let mut c = db();
    let mut q = mc("q1", Some("c1"), &[]);
    q.origin = "ai".into();
    let saved = save_question(&mut c, q).unwrap();
    assert_eq!(saved.origin, "ai");
    // Only tags changed: still the AI's wording.
    let mut same = saved.clone();
    same.tags = vec!["x".into()];
    assert_eq!(save_question(&mut c, same).unwrap().origin, "ai");
    let mut edited = saved;
    edited.stem = "A better question?".into();
    assert_eq!(save_question(&mut c, edited).unwrap().origin, "ai_edited");
    // The window cannot relabel a hand-written question.
    let manual = save_question(&mut c, mc("q2", Some("c1"), &[])).unwrap();
    let mut relabelled = manual;
    relabelled.origin = "ai".into();
    assert_eq!(save_question(&mut c, relabelled).unwrap().origin, "manual");
}

#[test]
fn a_question_used_in_one_course_cannot_move_to_another() {
    let mut c = db();
    save_question(&mut c, mc("q1", None, &[])).unwrap();
    save_assessment(
        &mut c,
        assessment("a1", "c1", vec![item("i1", "question", Some("q1"))]),
    )
    .unwrap();
    assert_eq!(list_questions(&c).unwrap()[0].used_in, 1);
    let mut q = get_question(&c, "q1").unwrap();
    q.course_id = Some("c2".into());
    assert!(err(save_question(&mut c, q.clone())).contains("Keep it in the shared bank"));
    q.course_id = Some("c1".into());
    save_question(&mut c, q).unwrap();
    // And an assessment cannot use another course's question.
    save_question(&mut c, mc("q2", Some("c2"), &[])).unwrap();
    let a = assessment("a1", "c1", vec![item("i1", "question", Some("q2"))]);
    assert!(err(save_assessment(&mut c, a)).contains("another course"));
}

#[test]
fn importing_checks_every_question_and_adds_none_if_one_is_wrong() {
    let mut c = db();
    let good = mc("x", None, &["a"]);
    let mut bad = mc("y", None, &[]);
    bad.body.options.truncate(1);
    let e = err(import_questions(
        &mut c,
        Some("c1".into()),
        "imported",
        vec![good.clone(), bad],
    ));
    assert!(e.starts_with("Question 2:"), "{e}");
    assert!(list_questions(&c).unwrap().is_empty());
    let ids = import_questions(
        &mut c,
        Some("c1".into()),
        "imported",
        vec![good.clone(), good],
    )
    .unwrap();
    assert_eq!(ids.len(), 2);
    assert_ne!(ids[0], ids[1]);
    let all = list_questions(&c).unwrap();
    assert!(
        all.iter()
            .all(|q| q.origin == "imported" && q.course_id.as_deref() == Some("c1"))
    );
}

// ───────────────────────────── rubrics ─────────────────────────────

fn rubric(id: &str, course: Option<&str>) -> Rubric {
    let level = |n: &str, p: f64| Level {
        id: format!("{id}_{n}"),
        label: n.into(),
        points: p,
    };
    let crit = |n: &str, w: f64| Criterion {
        id: format!("{id}_{n}"),
        title: n.into(),
        description: String::new(),
        weight: w,
        outcome_id: None,
        descriptors: vec![format!("{n} top"), format!("{n} mid")],
    };
    Rubric {
        id: id.into(),
        course_id: course.map(String::from),
        title: "Lab report".into(),
        description: String::new(),
        origin: "manual".into(),
        levels: vec![level("Good", 4.0), level("Fair", 2.0)],
        criteria: vec![crit("Method", 1.0), crit("Analysis", 2.0)],
        max_points: 0.0,
        used_in: 0,
        updated_at: String::new(),
    }
}

#[test]
fn rubrics_keep_their_ids_and_align_descriptors_with_levels() {
    let mut c = db();
    let saved = save_rubric(&mut c, rubric("r1", Some("c1"))).unwrap();
    assert_eq!(saved.max_points, 12.0);
    assert_eq!(
        saved.criteria[1].descriptors,
        ["Analysis top", "Analysis mid"]
    );
    // Add a level in the middle, drop a criterion: kept ids stay, the rest go.
    let mut r = saved.clone();
    r.levels.insert(
        1,
        Level {
            id: "r1_Ok".into(),
            label: "Ok".into(),
            points: 3.0,
        },
    );
    r.criteria.remove(0);
    r.criteria[0].descriptors = vec!["A".into(), "B".into()];
    let saved = save_rubric(&mut c, r).unwrap();
    assert_eq!(
        saved
            .levels
            .iter()
            .map(|l| l.id.as_str())
            .collect::<Vec<_>>(),
        ["r1_Good", "r1_Ok", "r1_Fair"]
    );
    assert_eq!(saved.criteria.len(), 1);
    assert_eq!(saved.criteria[0].id, "r1_Analysis");
    assert_eq!(saved.criteria[0].descriptors, ["A", "B", ""]);
    let n: i64 = c
        .query_row("SELECT count(*) FROM rubric_criteria", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 1);
    // Ids belonging to another rubric are refused.
    let mut other = rubric("r2", Some("c1"));
    other.levels[0].id = "r1_Good".into();
    assert!(err(save_rubric(&mut c, other)).contains("another rubric"));
    // Checks.
    let mut r = rubric("r3", None);
    r.levels.truncate(1);
    assert!(err(save_rubric(&mut c, r)).contains("two and eight"));
    let mut r = rubric("r3", None);
    r.levels[1].label = "good".into();
    assert!(err(save_rubric(&mut c, r)).contains("Two levels"));
    let mut r = rubric("r3", None);
    r.criteria[0].outcome_id = Some("o1".into());
    assert!(err(save_rubric(&mut c, r)).contains("another course"));
}

#[test]
fn an_essay_question_can_use_a_rubric_of_its_course_or_a_shared_one() {
    let mut c = db();
    save_rubric(&mut c, rubric("r1", Some("c1"))).unwrap();
    save_rubric(&mut c, rubric("shared", None)).unwrap();
    let mut q = question("e1", Some("c2"), "essay", QuestionBody::default());
    q.rubric_id = Some("r1".into());
    assert!(err(save_question(&mut c, q.clone())).contains("another course"));
    q.rubric_id = Some("shared".into());
    assert_eq!(
        save_question(&mut c, q).unwrap().rubric_id.as_deref(),
        Some("shared")
    );
    assert_eq!(get_rubric(&c, "shared").unwrap().used_in, 1);
    // A rubric used in c2 cannot become c1's.
    let mut r = get_rubric(&c, "shared").unwrap();
    r.course_id = Some("c1".into());
    assert!(err(save_rubric(&mut c, r)).contains("used outside"));
}

// ───────────────────────────── versions ─────────────────────────────

#[test]
fn the_same_seed_gives_the_same_paper_and_keys_follow_the_shuffle() {
    let mut c = db();
    bank(&mut c, 12, Some("c1"), &["cells"], "q");
    let a = save_assessment(
        &mut c,
        assessment(
            "a1",
            "c1",
            vec![
                item("i0", "question", Some("q0")),
                pool("p1", 5, &["cells"]),
            ],
        ),
    )
    .unwrap();
    let p1 = build(&c, &a, "A", 7).unwrap();
    let p2 = build(&c, &a, "A", 7).unwrap();
    assert_eq!(p1, p2);
    assert_eq!(p1.question_count, 6);
    assert_eq!(p1.total_points, 6.0);
    let ids = papers_questions(&p1);
    let unique: HashSet<&String> = ids.iter().collect();
    assert_eq!(unique.len(), 6, "no question twice");
    assert!(ids.contains(&"q0".to_string()));
    // Other seeds give other papers.
    let others: HashSet<Vec<String>> = (1..20)
        .map(|s| papers_questions(&build(&c, &a, "B", s).unwrap()))
        .collect();
    assert!(others.len() > 10);
    for seed in 0..30 {
        let p = build(&c, &a, "A", seed).unwrap();
        for q in p.sections.iter().flat_map(|s| &s.questions) {
            // "None of the above" stays last; the key's letter points at the right option.
            assert_eq!(q.options[3], "None of the above");
            let i = q
                .options
                .iter()
                .position(|o| o.ends_with(" right"))
                .unwrap();
            assert_eq!(q.key, letter(i));
        }
    }
    // Numbers run 1..n.
    let numbers: Vec<u32> = p1
        .sections
        .iter()
        .flat_map(|s| s.questions.iter().map(|q| q.number))
        .collect();
    assert_eq!(numbers, (1..=6).collect::<Vec<_>>());
}

#[test]
fn shuffling_stays_within_sections_and_keys_cover_every_kind() {
    let mut c = db();
    let pair = |l: &str, r: &str| Pair {
        left: l.into(),
        right: r.into(),
    };
    let qs = vec![
        question(
            "tf",
            Some("c1"),
            "true_false",
            QuestionBody {
                answer: Some(false),
                ..Default::default()
            },
        ),
        question(
            "sh",
            Some("c1"),
            "short",
            QuestionBody {
                answers: vec!["ATP".into(), "adenosine triphosphate".into()],
                ..Default::default()
            },
        ),
        question(
            "nu",
            Some("c1"),
            "numeric",
            QuestionBody {
                value: Some(6.02),
                tolerance: 0.01,
                unit: "mol".into(),
                ..Default::default()
            },
        ),
        question(
            "ma",
            Some("c1"),
            "matching",
            QuestionBody {
                pairs: vec![pair("a", "1"), pair("b", "2"), pair("c", "3")],
                ..Default::default()
            },
        ),
        question(
            "es",
            Some("c1"),
            "essay",
            QuestionBody {
                guidance: "Mentions both.".into(),
                ..Default::default()
            },
        ),
    ];
    for q in qs {
        save_question(&mut c, q).unwrap();
    }
    let a = save_assessment(
        &mut c,
        assessment(
            "a1",
            "c1",
            vec![
                item("i1", "question", Some("tf")),
                item("i2", "question", Some("sh")),
                item("i3", "question", Some("nu")),
                item("s", "section", None),
                item("i4", "question", Some("ma")),
                item("i5", "question", Some("es")),
            ],
        ),
    )
    .unwrap();
    for seed in 0..20 {
        let p = build(&c, &a, "A", seed).unwrap();
        assert_eq!(p.sections.len(), 2);
        let first: HashSet<&str> = p.sections[0]
            .questions
            .iter()
            .map(|q| q.question_id.as_str())
            .collect();
        assert_eq!(first, HashSet::from(["tf", "sh", "nu"]));
        let by = |id: &str| {
            p.sections
                .iter()
                .flat_map(|s| &s.questions)
                .find(|q| q.question_id == id)
                .unwrap()
                .clone()
        };
        assert_eq!(by("tf").key, "False");
        assert_eq!(by("sh").key, "ATP / adenosine triphosphate");
        assert_eq!(by("nu").key, "6.02 ± 0.01 mol");
        assert_eq!(by("es").guidance, "Mentions both.");
        let m = by("ma");
        assert_ne!(
            m.right,
            ["1", "2", "3"],
            "the lettered column is always mixed"
        );
        // "1 C" means: item 1 (a) goes with the option printed as C, which is "1".
        for (i, part) in m.key.split(", ").enumerate() {
            let (n, l) = part.split_once(' ').unwrap();
            assert_eq!(n, (i + 1).to_string());
            let at = (l.as_bytes()[0] - b'A') as usize;
            assert_eq!(m.right[at], ["1", "2", "3"][i]);
        }
    }
}

#[test]
fn a_pool_too_small_says_so_and_saves_nothing() {
    let mut c = db();
    bank(&mut c, 3, Some("c1"), &["cells"], "q");
    bank(&mut c, 2, None, &["cells"], "s");
    bank(&mut c, 2, Some("c2"), &["cells"], "o");
    let mut p = pool("p1", 6, &["Cells"]);
    p.title = "Cell questions".into();
    save_assessment(
        &mut c,
        assessment("a1", "c1", vec![item("i0", "question", Some("q0")), p]),
    )
    .unwrap();
    let e = err(paper::generate(&mut c, "a1", 2, false));
    // Two of the course's own (q0 is already in), two shared, none of the other course's.
    assert!(
        e.contains("\"Cell questions\" needs 6 questions but only 4 in the bank match"),
        "{e}"
    );
    let n: i64 = c
        .query_row("SELECT count(*) FROM assessment_versions", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 0);
    // Without the shared bank there are only two.
    let mut a = get_assessment(&c, "a1").unwrap();
    a.items[1].pool.count = 2;
    a.items[1].pool.include_shared = false;
    save_assessment(&mut c, a).unwrap();
    let a = paper::generate(&mut c, "a1", 2, false).unwrap();
    for v in &a.versions {
        let p = paper::get_version(&c, &v.id).unwrap().paper;
        let ids = papers_questions(&p);
        assert!(ids.iter().all(|id| id.starts_with('q')), "{ids:?}");
    }
}

#[test]
fn versions_are_lettered_frozen_and_marked_out_of_date() {
    let mut c = db();
    bank(&mut c, 8, Some("c1"), &["cells"], "q");
    save_assessment(
        &mut c,
        assessment(
            "a1",
            "c1",
            vec![item("i0", "question", Some("q0")), pool("p1", 4, &[])],
        ),
    )
    .unwrap();
    let a = paper::generate(&mut c, "a1", 3, false).unwrap();
    let labels: Vec<&str> = a.versions.iter().map(|v| v.label.as_str()).collect();
    assert_eq!(labels, ["A", "B", "C"]);
    assert!(a.versions.iter().all(|v| !v.stale && v.questions == 5));
    // A due date is not on the paper: no change.
    let mut a = get_assessment(&c, "a1").unwrap();
    a.due_on = Some("2027-03-15".into());
    let a = save_assessment(&mut c, a).unwrap();
    assert!(a.versions.iter().all(|v| !v.stale));
    // Editing q0 (on every paper) makes every version out of date; the paper keeps the old text.
    let mut q = get_question(&c, "q0").unwrap();
    q.stem = "A new wording?".into();
    save_question(&mut c, q).unwrap();
    let a = get_assessment(&c, "a1").unwrap();
    assert!(a.versions.iter().all(|v| v.stale));
    let v = paper::get_version(&c, &a.versions[0].id).unwrap();
    assert!(v.stale);
    assert!(papers_questions(&v.paper).contains(&"q0".to_string()));
    assert!(
        v.paper
            .sections
            .iter()
            .flat_map(|s| &s.questions)
            .any(|q| q.stem == "Question q0?")
    );
    // Remaking replaces them; adding more continues the letters; removing one frees its letter.
    let a = paper::generate(&mut c, "a1", 2, true).unwrap();
    assert_eq!(
        a.versions
            .iter()
            .map(|v| v.label.as_str())
            .collect::<Vec<_>>(),
        ["A", "B"]
    );
    assert!(a.versions.iter().all(|v| !v.stale));
    paper::delete_version(&c, &a.versions[0].id).unwrap();
    let a = paper::generate(&mut c, "a1", 2, false).unwrap();
    assert_eq!(
        a.versions
            .iter()
            .map(|v| v.label.as_str())
            .collect::<Vec<_>>(),
        ["A", "B", "C"]
    );
    // A changed setting makes them out of date too.
    let mut a = get_assessment(&c, "a1").unwrap();
    a.shuffle_options = false;
    assert!(
        save_assessment(&mut c, a)
            .unwrap()
            .versions
            .iter()
            .all(|v| v.stale)
    );
    assert!(err(paper::generate(&mut c, "a1", 24, false)).contains("at most 26"));
}

#[test]
fn assessments_check_their_items() {
    let mut c = db();
    save_question(&mut c, mc("q1", Some("c1"), &[])).unwrap();
    let twice = assessment(
        "a1",
        "c1",
        vec![
            item("i1", "question", Some("q1")),
            item("i2", "question", Some("q1")),
        ],
    );
    assert!(err(save_assessment(&mut c, twice)).contains("twice"));
    let empty_section = Item {
        title: String::new(),
        ..item("s", "section", None)
    };
    assert!(
        err(save_assessment(
            &mut c,
            assessment("a1", "c1", vec![empty_section])
        ))
        .contains("heading")
    );
    assert!(
        err(save_assessment(
            &mut c,
            assessment("a1", "c1", vec![pool("p", 0, &[])])
        ))
        .contains("between 1 and 100")
    );
    let mut a = assessment("a1", "c1", vec![]);
    a.due_on = Some("15/03/2027".into());
    assert!(err(save_assessment(&mut c, a)).contains("2027-03-15"));
    // Items keep their ids across saves and leave when removed.
    let a = save_assessment(
        &mut c,
        assessment(
            "a1",
            "c1",
            vec![
                item("s", "section", None),
                item("i1", "question", Some("q1")),
            ],
        ),
    )
    .unwrap();
    assert_eq!(a.items.len(), 2);
    let mut a2 = a.clone();
    a2.items.remove(0);
    let a2 = save_assessment(&mut c, a2).unwrap();
    assert_eq!(
        a2.items.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(),
        ["i1"]
    );
    // An assessment stays in its course.
    let mut moved = a2;
    moved.course_id = "c2".into();
    assert!(err(save_assessment(&mut c, moved)).contains("stays in its course"));
    // Building with nothing in it.
    save_assessment(
        &mut c,
        assessment("a2", "c1", vec![item("s2", "section", None)]),
    )
    .unwrap();
    assert!(err(paper::generate(&mut c, "a2", 1, false)).contains("at least one question"));
}

// ───────────────────────────── trash, samples ─────────────────────────────

#[test]
fn questions_assessments_and_rubrics_go_through_the_trash() {
    use crate::trash::{self, Kind};
    let mut c = db();
    save_question(&mut c, mc("q1", Some("c1"), &[])).unwrap();
    save_rubric(&mut c, rubric("r1", Some("c1"))).unwrap();
    save_assessment(
        &mut c,
        assessment("a1", "c1", vec![item("i1", "question", Some("q1"))]),
    )
    .unwrap();
    trash::move_to_trash(&mut c, Kind::Question, "q1").unwrap();
    trash::move_to_trash(&mut c, Kind::Rubric, "r1").unwrap();
    assert!(list_questions(&c).unwrap().is_empty());
    assert!(list_rubrics(&c).unwrap().is_empty());
    let kinds: HashSet<String> = trash::list(&c)
        .unwrap()
        .into_iter()
        .map(|i| i.kind)
        .collect();
    assert_eq!(
        kinds,
        HashSet::from(["question".to_string(), "rubric".to_string()])
    );
    // A version cannot be made while a question is in the Trash.
    assert!(err(paper::generate(&mut c, "a1", 1, false)).contains("in the Trash"));
    assert!(err(save_question(&mut c, mc("q1", Some("c1"), &[]))).contains("Restore it first"));
    trash::restore(&mut c, Kind::Question, "q1").unwrap();
    paper::generate(&mut c, "a1", 1, false).unwrap();
    // Deleting the question for good takes it out of the assessment; the version keeps its copy.
    trash::move_to_trash(&mut c, Kind::Question, "q1").unwrap();
    trash::delete_forever(&mut c, Kind::Question, "q1").unwrap();
    let a = get_assessment(&c, "a1").unwrap();
    assert!(a.items.is_empty());
    assert_eq!(a.versions.len(), 1);
    assert!(a.versions[0].stale);
    trash::move_to_trash(&mut c, Kind::Assessment, "a1").unwrap();
    assert!(list_assessments(&c).unwrap().is_empty());
    assert_eq!(trash::purge(&mut c, None).unwrap(), 2);
    for table in [
        "questions",
        "rubrics",
        "assessments",
        "assessment_versions",
        "rubric_levels",
    ] {
        let n: i64 = c
            .query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 0, "{table}");
    }
}

#[test]
fn a_trashed_course_hides_its_bank_and_deleting_it_removes_everything() {
    use crate::trash::{self, Kind};
    let mut c = db();
    save_question(&mut c, mc("q1", Some("c1"), &[])).unwrap();
    save_question(&mut c, mc("s1", None, &[])).unwrap();
    save_rubric(&mut c, rubric("r1", Some("c1"))).unwrap();
    save_assessment(
        &mut c,
        assessment("a1", "c1", vec![item("i1", "question", Some("q1"))]),
    )
    .unwrap();
    paper::generate(&mut c, "a1", 1, false).unwrap();
    trash::move_to_trash(&mut c, Kind::Course, "c1").unwrap();
    assert_eq!(
        list_questions(&c).unwrap().len(),
        1,
        "the shared question stays"
    );
    assert!(list_assessments(&c).unwrap().is_empty());
    trash::delete_forever(&mut c, Kind::Course, "c1").unwrap();
    for table in [
        "rubrics",
        "assessments",
        "assessment_items",
        "assessment_versions",
        "question_tags",
    ] {
        let n: i64 = c
            .query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 0, "{table}");
    }
    assert_eq!(list_questions(&c).unwrap().len(), 1);
}

#[test]
fn sample_content_makes_a_working_quiz_once() {
    let mut c = db();
    assert_eq!(add_samples(&mut c).unwrap(), 0, "no sample course");
    c.execute("UPDATE courses SET is_sample = 1 WHERE id = 'c1'", [])
        .unwrap();
    assert_eq!(add_samples(&mut c).unwrap(), 8);
    assert_eq!(add_samples(&mut c).unwrap(), 0);
    let a = list_assessments(&c).unwrap();
    assert_eq!(a.len(), 1);
    let a = paper::generate(&mut c, &a[0].id, 2, false).unwrap();
    assert_eq!(a.versions[0].questions, 4);
    assert_eq!(a.versions[0].total_points, 15.0);
    let essay = list_questions(&c)
        .unwrap()
        .into_iter()
        .find(|q| q.kind == "essay")
        .unwrap();
    assert_eq!(
        get_rubric(&c, essay.rubric_id.as_deref().unwrap())
            .unwrap()
            .max_points,
        12.0
    );
}

#[test]
fn the_random_numbers_do_not_change_between_builds() {
    // Printed papers can be made again from their seed only if this sequence never changes.
    let mut r = Rng::new(42);
    let first: Vec<u64> = (0..3).map(|_| r.next_u64()).collect();
    assert_eq!(
        first,
        [
            13679457532755275413,
            2949826092126892291,
            5139283748462763858
        ]
    );
    let mut r = Rng::new(1);
    let picks: Vec<usize> = (0..1000).map(|_| r.below(4)).collect();
    for k in 0..4 {
        let n = picks.iter().filter(|&&p| p == k).count();
        assert!((200..300).contains(&n), "{k}: {n}");
    }
    assert_eq!(letter(0), "A");
    assert_eq!(letter(25), "Z");
    assert_eq!(letter(26), "AA");
}

#[test]
fn the_migration_keeps_earlier_analyses() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("t.db");
    {
        let c = Connection::open(&path).unwrap();
        crate::db::apply_pragmas(&c).unwrap();
        for sql in crate::db::migrations_up_to(9) {
            c.execute_batch(sql).unwrap();
        }
        c.execute_batch(
            "PRAGMA user_version = 9;
             INSERT INTO ai_analyses (id, kind, run_id, title, content_json) VALUES ('an1', 'paper', 'r', 'Old', '{}');",
        )
        .unwrap();
    }
    let (c, _) = crate::db::open(&path, |_, _| Ok(())).unwrap();
    let title: String = c
        .query_row("SELECT title FROM ai_analyses WHERE id = 'an1'", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(title, "Old");
    c.execute(
        "INSERT INTO ai_analyses (id, kind, run_id, content_json) VALUES ('an2', 'questions', 'r', '{}')",
        [],
    )
    .unwrap();
    let ok: String = c
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .unwrap();
    assert_eq!(ok, "ok");
}
