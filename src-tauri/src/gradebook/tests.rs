use std::collections::HashMap;

use super::compute::*;
use super::*;
use crate::students;

// ───────────────────────── reference sheets (pure arithmetic) ─────────────────────────
//
// Each scenario is a small spreadsheet worked out by hand; the comments show the working.

fn cat(id: &str, weight: f64, drop: u32) -> CategoryRule {
    CategoryRule {
        id: id.into(),
        weight,
        drop_lowest: drop,
    }
}

fn col(id: &str, cat: Option<&str>, max: f64) -> ColumnRule {
    ColumnRule {
        id: id.into(),
        category_id: cat.map(Into::into),
        max_points: max,
        counts: true,
        extra_credit: false,
    }
}

fn marks<'a>(v: &[(&'a str, Mark)]) -> HashMap<&'a str, Mark> {
    v.iter().copied().collect()
}

use Mark::{Excused as EX, Missing as M, Points as P};

fn close(a: Option<f64>, b: f64) {
    let a = a.expect("a result");
    assert!((a - b).abs() < 1e-9, "{a} ≠ {b}");
}

/// Reference 1: Homework 20 % (drop lowest 1), Quizzes 30 %, Tests 50 %.
///
/// | Student | HW1/10 | HW2/10 | HW3/10 | Q1/20 | Q2/20 | T1/100 | HW %   | Q %  | T %  | Final | Grade |
/// |---------|--------|--------|--------|-------|-------|--------|--------|------|------|-------|-------|
/// | s1      | 8      | 6      | 10     | 15    | EX    | 85     | 18/20=90 (HW2 dropped) | 15/20=75 | 85 | (20·90+30·75+50·85)/100 = 83.0 | B |
/// | s2      | M      | 9      |        | 18    | 12    |        | 9/10=90 (HW1 dropped)  | 30/40=75 | —  | (20·90+30·75)/50 = 81.0 | B |
/// | s3      | M      | M      | M      | 10    |       | 40     | 0/20=0 (one 0 dropped) | 50       | 40 | (0+30·50+50·40)/100 = 35.0 | F |
/// | s4      |        |        |        |       |       |        | —      | —    | —    | —     |       |
/// | s5      | 7      |        |        |       |       |        | 70 (never drops the last) | — | — | 70.0 | C |
#[test]
fn reference_1_weighted_categories_missing_excused_and_drop_lowest() {
    let cats = [cat("hw", 20.0, 1), cat("q", 30.0, 0), cat("t", 50.0, 0)];
    let cols = [
        col("hw1", Some("hw"), 10.0),
        col("hw2", Some("hw"), 10.0),
        col("hw3", Some("hw"), 10.0),
        col("q1", Some("q"), 20.0),
        col("q2", Some("q"), 20.0),
        col("t1", Some("t"), 100.0),
    ];
    let scale = default_scale();
    let run = |m: &[(&str, Mark)]| student_result("s", &cats, &cols, &marks(m), &scale, 1);

    let s1 = run(&[
        ("hw1", P(8.0)),
        ("hw2", P(6.0)),
        ("hw3", P(10.0)),
        ("q1", P(15.0)),
        ("q2", EX),
        ("t1", P(85.0)),
    ]);
    close(s1.categories[0].percent, 90.0);
    assert_eq!(s1.categories[0].dropped, vec!["hw2"]);
    close(s1.categories[1].percent, 75.0);
    close(s1.categories[2].percent, 85.0);
    close(s1.percent, 83.0);
    assert_eq!(s1.letter.as_deref(), Some("B"));
    assert_eq!((s1.graded, s1.missing, s1.excused), (5, 0, 1));

    let s2 = run(&[
        ("hw1", M),
        ("hw2", P(9.0)),
        ("q1", P(18.0)),
        ("q2", P(12.0)),
    ]);
    assert_eq!(s2.categories[0].dropped, vec!["hw1"]);
    close(s2.categories[0].percent, 90.0);
    close(s2.categories[1].percent, 75.0);
    assert_eq!(s2.categories[2].percent, None);
    close(s2.percent, 81.0);
    assert_eq!(s2.letter.as_deref(), Some("B"));
    assert_eq!(s2.missing, 1);

    let s3 = run(&[
        ("hw1", M),
        ("hw2", M),
        ("hw3", M),
        ("q1", P(10.0)),
        ("t1", P(40.0)),
    ]);
    close(s3.categories[0].percent, 0.0);
    close(s3.percent, 35.0);
    assert_eq!(s3.letter.as_deref(), Some("F"));

    let s4 = run(&[]);
    assert_eq!(s4.percent, None);
    assert_eq!(s4.letter, None);

    let s5 = run(&[("hw1", P(7.0))]);
    assert!(s5.categories[0].dropped.is_empty());
    close(s5.percent, 70.0);
    assert_eq!(s5.letter.as_deref(), Some("C"));
}

/// Reference 2: no categories, so the final grade is total points.
/// A/50, B/30, C/20 extra credit, D/10 not counted.
///
/// | Student | A  | B  | C (extra) | D (not counted) | Final                        |
/// |---------|----|----|-----------|-----------------|------------------------------|
/// | s1      | 40 | 27 | 5         | 2               | (40+27+5)/(50+30) = 90.0 (A) |
/// | s2      | EX | 15 | M         |                 | (15+0)/30 = 50.0 (F)         |
/// | s3      |    |    | 10        |                 | — (nothing out of anything)  |
#[test]
fn reference_2_total_points_with_extra_credit_and_uncounted_columns() {
    let mut c = col("c", None, 20.0);
    c.extra_credit = true;
    let mut d = col("d", None, 10.0);
    d.counts = false;
    let cols = [col("a", None, 50.0), col("b", None, 30.0), c, d];
    let scale = default_scale();
    let run = |m: &[(&str, Mark)]| student_result("s", &[], &cols, &marks(m), &scale, 1);

    let s1 = run(&[("a", P(40.0)), ("b", P(27.0)), ("c", P(5.0)), ("d", P(2.0))]);
    close(s1.percent, 90.0);
    assert_eq!(s1.letter.as_deref(), Some("A"));
    assert_eq!(s1.categories.len(), 1);
    assert_eq!(s1.categories[0].possible, 80.0);

    let s2 = run(&[("a", EX), ("b", P(15.0)), ("c", M)]);
    close(s2.percent, 50.0);
    assert_eq!(s2.letter.as_deref(), Some("F"));

    let s3 = run(&[("c", P(10.0))]);
    assert_eq!(s3.percent, None);
}

/// Reference 3: weights that do not add up to 100 (Labs 3, Exams 1, Practice 0), a column with
/// no category, and rounding at a letter boundary.
///
/// | Student | L1/25 | L2/25 | E1/60 | P1/10 | X/10 (no category) | Labs  | Exams | Final                          |
/// |---------|-------|-------|-------|-------|--------------------|-------|-------|--------------------------------|
/// | s1      | 22.5  | 21    | 51    | 0     | 10                 | 87    | 85    | (3·87+1·85)/4 = 86.5 (B)       |
/// | s2      | 25    | 24.99 | 53.97 |       |                    | 99.98 | 89.95 | (3·99.98+89.95)/4 = 97.4725    |
/// | s3      |       |       | 53.97 |       |                    | —     | 89.95 | 89.95 → shown 90.0 → A; with 2 decimals 89.95 → B |
#[test]
fn reference_3_relative_weights_uncategorised_columns_and_rounding() {
    let cats = [cat("lab", 3.0, 0), cat("ex", 1.0, 0), cat("pr", 0.0, 0)];
    let cols = [
        col("l1", Some("lab"), 25.0),
        col("l2", Some("lab"), 25.0),
        col("e1", Some("ex"), 60.0),
        col("p1", Some("pr"), 10.0),
        col("x", None, 10.0),
    ];
    let scale = default_scale();
    let run = |m: &[(&str, Mark)], d: u32| student_result("s", &cats, &cols, &marks(m), &scale, d);

    let s1 = run(
        &[
            ("l1", P(22.5)),
            ("l2", P(21.0)),
            ("e1", P(51.0)),
            ("p1", P(0.0)),
            ("x", P(10.0)),
        ],
        1,
    );
    close(s1.categories[0].percent, 87.0);
    close(s1.categories[1].percent, 85.0);
    close(s1.categories[2].percent, 0.0); // shown, but weight 0
    close(s1.percent, 86.5);
    assert_eq!(s1.letter.as_deref(), Some("B"));
    // The uncategorised column is not counted.
    assert_eq!(s1.graded, 4);

    let s2 = run(&[("l1", P(25.0)), ("l2", P(24.99)), ("e1", P(53.97))], 1);
    close(s2.percent, 97.4725);
    assert_eq!(s2.rounded, Some(97.5));

    let s3 = |d| run(&[("e1", P(53.97))], d);
    close(s3(1).percent, 89.95);
    assert_eq!(s3(1).rounded, Some(90.0));
    assert_eq!(s3(1).letter.as_deref(), Some("A"));
    assert_eq!(s3(0).rounded, Some(90.0));
    assert_eq!(s3(2).rounded, Some(89.95));
    assert_eq!(s3(2).letter.as_deref(), Some("B"));
}

/// Drop lowest by percentage; a tie drops the larger maximum (which helps the student more).
/// HW1 5/10 (50 %), HW2 10/20 (50 %), HW3 10/10: dropping HW2 gives 15/20 = 75 %,
/// dropping HW1 would give 20/30 = 66.7 %.
#[test]
fn a_tie_drops_the_score_with_the_larger_maximum() {
    let cats = [cat("hw", 1.0, 1)];
    let cols = [
        col("hw1", Some("hw"), 10.0),
        col("hw2", Some("hw"), 20.0),
        col("hw3", Some("hw"), 10.0),
    ];
    let r = student_result(
        "s",
        &cats,
        &cols,
        &marks(&[("hw1", P(5.0)), ("hw2", P(10.0)), ("hw3", P(10.0))]),
        &default_scale(),
        1,
    );
    assert_eq!(r.categories[0].dropped, vec!["hw2"]);
    close(r.percent, 75.0);
    // Extra-credit columns are never dropped, and dropping two of three keeps one.
    let mut cols2 = cols.to_vec();
    cols2.push({
        let mut e = col("bonus", Some("hw"), 5.0);
        e.extra_credit = true;
        e
    });
    let r = student_result(
        "s",
        &[cat("hw", 1.0, 5)],
        &cols2,
        &marks(&[
            ("hw1", P(5.0)),
            ("hw2", P(10.0)),
            ("hw3", P(10.0)),
            ("bonus", P(1.0)),
        ]),
        &default_scale(),
        1,
    );
    assert_eq!(r.categories[0].dropped, vec!["hw1", "hw2"]);
    close(r.percent, 110.0); // (10 + 1) / 10
}

#[test]
fn letters_follow_the_scale_in_any_order() {
    let scale = vec![
        Band {
            label: "Pass".into(),
            min: 50.0,
        },
        Band {
            label: "Fail".into(),
            min: 0.0,
        },
        Band {
            label: "Merit".into(),
            min: 65.0,
        },
    ];
    assert_eq!(letter_for(&scale, 64.9).as_deref(), Some("Pass"));
    assert_eq!(letter_for(&scale, 65.0).as_deref(), Some("Merit"));
    assert_eq!(letter_for(&scale, 3.0).as_deref(), Some("Fail"));
    assert_eq!(round_to(2.675, 2), 2.68);
    assert_eq!(round_to(0.5, 0), 1.0);
}

// ───────────────────────────── storage ─────────────────────────────

fn db() -> Connection {
    let c = crate::ai::test_db();
    c.execute_batch(
        "INSERT INTO courses (id, code, name) VALUES ('c1', 'BIO 201', 'Cell Biology'), ('c2', 'SCI 110', 'Science');",
    )
    .unwrap();
    c
}

fn student(c: &mut Connection, id: &str, given: &str, family: &str, course: &str) {
    let s = students::Student {
        id: id.into(),
        given_name: given.into(),
        family_name: family.into(),
        preferred_name: String::new(),
        pronouns: String::new(),
        student_number: format!("N-{id}"),
        email: format!("{id}@school.example"),
        guardian_name: String::new(),
        guardian_contact: String::new(),
        notes: String::new(),
        support_notes: "Extra time".into(),
        status: "active".into(),
        left_on: None,
        enrollments: Vec::new(),
        is_sample: false,
        updated_at: String::new(),
    };
    students::save(c, &s).unwrap();
    students::enroll(c, course, &[id.to_string()], None).unwrap();
}

fn ids() -> impl FnMut() -> String {
    let mut n = 0;
    move || {
        n += 1;
        format!("id{n}")
    }
}

fn category(name: &str, weight: f64, drop: u32) -> Category {
    Category {
        id: String::new(),
        name: name.into(),
        weight,
        drop_lowest: drop,
        color: String::new(),
        position: 0,
    }
}

fn column(course: &str, title: &str, cat: Option<&str>, max: f64) -> Column {
    Column {
        id: String::new(),
        course_id: course.into(),
        category_id: cat.map(Into::into),
        assessment_id: None,
        rubric_id: None,
        title: title.into(),
        short_title: String::new(),
        max_points: max,
        due_on: None,
        counts: true,
        extra_credit: false,
        position: 0,
    }
}

fn cell(col: &str, st: &str, points: Option<f64>, status: &str) -> Score {
    Score {
        column_id: col.into(),
        student_id: st.into(),
        points,
        status: status.into(),
        late: false,
        comment: String::new(),
        rubric: BTreeMap::new(),
    }
}

/// Reference 1 entered through storage: the same numbers come back from `load`.
fn reference_course(c: &mut Connection) -> Gradebook {
    for (id, g, f) in [
        ("s1", "Ana", "Silva"),
        ("s2", "Ben", "Okafor"),
        ("s3", "Chloé", "Martin"),
    ] {
        student(c, id, g, f, "c1");
    }
    let mut next = ids();
    let book = save_setup(
        c,
        "c1",
        &Settings::default(),
        &[
            category("Homework", 20.0, 1),
            category("Quizzes", 30.0, 0),
            category("Tests", 50.0, 0),
        ],
        &mut next,
    )
    .unwrap();
    let k: Vec<String> = book.categories.iter().map(|c| c.id.clone()).collect();
    let mut cols = Vec::new();
    for (t, ci, max) in [
        ("HW1", 0, 10.0),
        ("HW2", 0, 10.0),
        ("HW3", 0, 10.0),
        ("Q1", 1, 20.0),
        ("Q2", 1, 20.0),
        ("T1", 2, 100.0),
    ] {
        let b = save_column(c, column("c1", t, Some(&k[ci]), max), &mut next).unwrap();
        cols.push(b.columns.last().unwrap().id.clone());
    }
    let x = |i: usize, s: &str, p: f64| cell(&cols[i], s, Some(p), "");
    let st = |i: usize, s: &str, m: &str| cell(&cols[i], s, None, m);
    save_scores(
        c,
        "c1",
        &[
            x(0, "s1", 8.0),
            x(1, "s1", 6.0),
            x(2, "s1", 10.0),
            x(3, "s1", 15.0),
            st(4, "s1", "excused"),
            x(5, "s1", 85.0),
            st(0, "s2", "missing"),
            x(1, "s2", 9.0),
            x(3, "s2", 18.0),
            x(4, "s2", 12.0),
            st(0, "s3", "missing"),
            st(1, "s3", "missing"),
            st(2, "s3", "missing"),
            x(3, "s3", 10.0),
            x(5, "s3", 40.0),
        ],
    )
    .unwrap();
    load(c, "c1").unwrap()
}

fn result<'a>(b: &'a Gradebook, id: &str) -> &'a StudentResult {
    b.results.iter().find(|r| r.student_id == id).unwrap()
}

#[test]
fn stored_grades_give_the_reference_results() {
    let mut c = db();
    let b = reference_course(&mut c);
    assert_eq!(b.columns.len(), 6);
    assert_eq!(b.scores.len(), 15);
    close(result(&b, "s1").percent, 83.0);
    close(result(&b, "s2").percent, 81.0);
    close(result(&b, "s3").percent, 35.0);
    assert_eq!(result(&b, "s3").letter.as_deref(), Some("F"));
    // The roster carries names and numbers only: no e-mail, notes or support notes.
    let json = serde_json::to_string(&b).unwrap();
    assert!(!json.contains("school.example"));
    assert!(!json.contains("Extra time"));
}

#[test]
fn a_pasted_block_is_saved_all_or_nothing() {
    let mut c = db();
    let b = reference_course(&mut c);
    let hw3 = b.columns[2].id.clone();
    let before = b.scores.len();
    // The second cell is a typo (more than twice the maximum): nothing is saved.
    let err = save_scores(
        &mut c,
        "c1",
        &[
            cell(&hw3, "s2", Some(7.0), ""),
            cell(&hw3, "s3", Some(70.0), ""),
        ],
    )
    .unwrap_err();
    assert!(err.to_string().contains("twice the maximum"));
    assert_eq!(load(&c, "c1").unwrap().scores.len(), before);

    let saved = save_scores(&mut c, "c1", &[cell(&hw3, "s2", Some(7.0), "")]).unwrap();
    assert_eq!(saved.results.len(), 1);
    // s2's homework: HW1 missing dropped, (9 + 7)/20 = 80; quizzes 75 → (20·80 + 30·75)/50 = 77.
    close(saved.results[0].percent, 77.0);

    // Emptying a cell removes it; a status clears the points.
    save_scores(&mut c, "c1", &[cell(&hw3, "s2", None, "")]).unwrap();
    let saved = save_scores(&mut c, "c1", &[cell(&hw3, "s1", Some(4.0), "excused")]).unwrap();
    assert_eq!(saved.scores[0].points, None);
    let b = load(&c, "c1").unwrap();
    assert!(
        !b.scores
            .iter()
            .any(|s| s.column_id == hw3 && s.student_id == "s2")
    );
}

#[test]
fn cells_are_checked_against_the_course() {
    let mut c = db();
    let b = reference_course(&mut c);
    let hw1 = b.columns[0].id.clone();
    student(&mut c, "x9", "Zoe", "Other", "c2");
    let e = save_scores(&mut c, "c1", &[cell(&hw1, "x9", Some(1.0), "")]).unwrap_err();
    assert!(e.to_string().contains("not in this course"));
    let e = save_scores(&mut c, "c2", &[cell(&hw1, "x9", Some(1.0), "")]).unwrap_err();
    assert!(e.to_string().contains("not in this course"));
    let e = save_scores(&mut c, "c1", &[cell(&hw1, "s1", Some(-1.0), "")]).unwrap_err();
    assert!(e.to_string().contains("negative"));
    let e = save_scores(&mut c, "c1", &[cell(&hw1, "s1", None, "late")]).unwrap_err();
    assert!(e.to_string().contains("Unknown mark"));
    // A category from another course is refused on a column.
    let other = save_setup(
        &mut c,
        "c2",
        &Settings::default(),
        &[category("Labs", 1.0, 0)],
        &mut || "other-cat".to_string(),
    )
    .unwrap()
    .categories[0]
        .id
        .clone();
    let e = save_column(
        &mut c,
        column("c1", "Lab 1", Some(&other), 10.0),
        &mut ids(),
    )
    .unwrap_err();
    assert!(e.to_string().contains("another course"));
}

#[test]
fn setup_is_checked() {
    let mut c = db();
    let e = save_setup(
        &mut c,
        "c1",
        &Settings::default(),
        &[category("Tests", 50.0, 0), category("tests", 50.0, 0)],
        &mut ids(),
    )
    .unwrap_err();
    assert!(e.to_string().contains("two categories"));
    let e = save_setup(
        &mut c,
        "c1",
        &Settings::default(),
        &[category("Tests", -1.0, 0)],
        &mut ids(),
    )
    .unwrap_err();
    assert!(e.to_string().contains("weight"));
    let bad = Settings {
        scale: vec![
            Band {
                label: "P".into(),
                min: 50.0,
            },
            Band {
                label: "F".into(),
                min: 10.0,
            },
        ],
        decimals: 1,
    };
    let e = save_setup(&mut c, "c1", &bad, &[], &mut ids()).unwrap_err();
    assert!(e.to_string().contains("start at 0"));
    // Removing a category keeps its columns, without a category.
    let b = save_setup(
        &mut c,
        "c1",
        &Settings::default(),
        &[category("Tests", 1.0, 0)],
        &mut ids(),
    )
    .unwrap();
    let k = b.categories[0].id.clone();
    save_column(&mut c, column("c1", "Test 1", Some(&k), 50.0), &mut ids()).unwrap();
    let b = save_setup(&mut c, "c1", &Settings::default(), &[], &mut ids()).unwrap();
    assert!(b.categories.is_empty());
    assert_eq!(b.columns[0].category_id, None);
}

#[test]
fn columns_linked_to_assessments_and_marked_with_rubrics() {
    let mut c = db();
    student(&mut c, "s1", "Ana", "Silva", "c1");
    let rubric = assessments::save_rubric(
        &mut c,
        Rubric {
            id: String::new(),
            course_id: Some("c1".into()),
            title: "Lab report".into(),
            description: String::new(),
            origin: "manual".into(),
            levels: vec![
                assessments::Level {
                    id: "lv4".into(),
                    label: "Excellent".into(),
                    points: 4.0,
                },
                assessments::Level {
                    id: "lv2".into(),
                    label: "Developing".into(),
                    points: 2.0,
                },
            ],
            criteria: vec![
                assessments::Criterion {
                    id: "cr1".into(),
                    title: "Method".into(),
                    weight: 1.0,
                    descriptors: vec!["a".into(), "b".into()],
                    ..Default::default()
                },
                assessments::Criterion {
                    id: "cr2".into(),
                    title: "Analysis".into(),
                    weight: 3.0,
                    descriptors: vec!["a".into(), "b".into()],
                    ..Default::default()
                },
            ],
            max_points: 0.0,
            used_in: 0,
            updated_at: String::new(),
        },
    )
    .unwrap();
    c.execute(
        "INSERT INTO assessments (id, course_id, title, due_on, rubric_id) VALUES ('a1', 'c1', 'Lab 3', '2026-11-02', ?1)",
        [&rubric.id],
    )
    .unwrap();
    let mut linked = column("c1", "", None, 20.0);
    linked.assessment_id = Some("a1".into());
    let b = save_column(&mut c, linked, &mut ids()).unwrap();
    let col = &b.columns[0];
    assert_eq!(col.title, "Lab 3");
    assert_eq!(col.due_on.as_deref(), Some("2026-11-02"));
    assert_eq!(col.rubric_id.as_deref(), Some(rubric.id.as_str()));
    assert_eq!(b.rubrics.len(), 1);

    // Rubric max = 4 × (1 + 3) = 16. Method Excellent (4) + Analysis Developing (3 × 2 = 6)
    // = 10 of 16, scaled to the column's 20 points = 12.5.
    let mut x = cell(&col.id, "s1", None, "");
    x.rubric.insert("cr1".into(), "lv4".into());
    x.rubric.insert("cr2".into(), "lv2".into());
    let saved = save_scores(&mut c, "c1", &[x.clone()]).unwrap();
    assert_eq!(saved.scores[0].points, Some(12.5));
    // A level from elsewhere is refused.
    x.rubric.insert("cr2".into(), "nope".into());
    assert!(save_scores(&mut c, "c1", &[x]).is_err());

    // The rubric changes after marking: points follow it on the next load.
    c.execute("UPDATE rubric_levels SET points = 3 WHERE id = 'lv2'", [])
        .unwrap();
    let b = load(&c, "c1").unwrap();
    // Max 16; 4 + 3 × 3 = 13 → 13/16 × 20 = 16.25.
    assert_eq!(b.scores[0].points, Some(16.25));

    // Deleting the assessment keeps the column and its grades.
    c.execute("DELETE FROM assessments WHERE id = 'a1'", [])
        .unwrap();
    let b = load(&c, "c1").unwrap();
    assert_eq!(b.columns.len(), 1);
    assert_eq!(b.columns[0].assessment_id, None);
    assert_eq!(b.scores.len(), 1);
}

#[test]
fn moving_and_deleting_columns() {
    let mut c = db();
    let mut next = ids();
    for t in ["A", "B", "C"] {
        save_column(&mut c, column("c1", t, None, 10.0), &mut next).unwrap();
    }
    let b = load(&c, "c1").unwrap();
    let c_id = b.columns[2].id.clone();
    let b = move_column(&mut c, &c_id, 0).unwrap();
    let titles: Vec<&str> = b.columns.iter().map(|c| c.title.as_str()).collect();
    assert_eq!(titles, ["C", "A", "B"]);
    let b = delete_column(&mut c, &c_id).unwrap();
    assert_eq!(b.columns.len(), 2);
}

#[test]
fn erasing_a_student_or_deleting_the_course_removes_their_grades() {
    let mut c = db();
    let b = reference_course(&mut c);
    let rows = |c: &Connection, id: &str| -> i64 {
        c.query_row(
            "SELECT count(*) FROM grade_scores WHERE student_id = ?1",
            [id],
            |r| r.get(0),
        )
        .unwrap()
    };
    assert_eq!(rows(&c, "s1"), 6);
    let report = students::erase(&mut c, &["s1".to_string()]).unwrap();
    // One enrolment and six grades.
    assert_eq!(report.records, 1 + 6);
    assert_eq!(rows(&c, "s1"), 0);
    assert_eq!(rows(&c, "s2"), 4);
    let after = load(&c, "c1").unwrap();
    assert_eq!(after.students.len(), 2);
    assert_eq!(after.scores.len(), b.scores.len() - 6);

    c.execute("DELETE FROM courses WHERE id = 'c1'", [])
        .unwrap();
    for t in [
        "grade_scores",
        "grade_columns",
        "grade_categories",
        "grade_settings",
    ] {
        let n: i64 = c
            .query_row(&format!("SELECT count(*) FROM {t}"), [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 0, "{t}");
    }
}

#[test]
fn class_averages_leave_out_students_who_left() {
    let mut c = db();
    reference_course(&mut c);
    // (83 + 81 + 35) / 3
    let a = averages(&c).unwrap();
    assert_eq!(a.len(), 1);
    assert!((a[0].average - 199.0 / 3.0).abs() < 1e-9);
    students::unenroll(&mut c, "c1", &["s3".to_string()], "2026-12-01").unwrap();
    let a = averages(&c).unwrap();
    assert!((a[0].average - 82.0).abs() < 1e-9);
    assert_eq!(a[0].students, 2);
}

#[test]
fn sample_grades_only_for_sample_students() {
    let mut c = db();
    student(&mut c, "s1", "Ana", "Silva", "c1");
    let mut id = |p: &str| format!("{p}-{}", crate::ai::new_id("x"));
    assert!(add_sample(&mut c, "c1", &mut id).is_err());
    c.execute("UPDATE students SET is_sample = 1", []).unwrap();
    let b = add_sample(&mut c, "c1", &mut id).unwrap();
    assert_eq!(b.categories.len(), 3);
    assert_eq!(b.columns.len(), 11);
    assert!(b.results[0].percent.is_some());
    assert!(add_sample(&mut c, "c1", &mut id).is_err());
}

#[test]
fn exports_name_students_only_as_chosen() {
    let mut c = db();
    let b = reference_course(&mut c);
    let opts = |identify: &str| export::Options {
        identify: identify.into(),
        include_left: false,
        include_comments: true,
    };
    let named = export::to_csv(&b, &opts("names")).unwrap();
    assert!(named.starts_with('\u{feff}'));
    assert!(named.contains("Silva,Ana"));
    assert!(named.contains("HW1 (10)"));
    assert!(named.contains("Homework % (weight 20%)"));
    // s1: 83.0, B; s3 had three missing homework marks.
    assert!(
        named
            .lines()
            .any(|l| l.starts_with("Silva,Ana,8,6,10,15,EX,85,90,75,85,83,B"))
    );
    assert!(
        named
            .lines()
            .any(|l| l.starts_with("Martin,Chloé,M,M,M,10,,40,"))
    );

    for anon in ["anonymous", "numbers"] {
        let text = export::to_csv(&b, &opts(anon)).unwrap();
        for name in ["Silva", "Ana", "Okafor", "Chloé"] {
            assert!(!text.contains(name), "{anon} export contains {name}");
        }
        let bytes = export::to_xlsx(&b, "BIO 201 Cell Biology", &opts(anon)).unwrap();
        let mut book = calamine::Xlsx::new(std::io::Cursor::new(bytes)).unwrap();
        use calamine::Reader;
        for sheet in book.sheet_names() {
            let range = book.worksheet_range(&sheet).unwrap();
            for row in range.rows() {
                for cell in row {
                    let t = cell.to_string();
                    assert!(!t.contains("Silva") && !t.contains("Okafor"), "{t}");
                }
            }
        }
    }
    // A name written in a comment is masked when the file names no one.
    let hw1 = b.columns[0].id.clone();
    let mut x = cell(&hw1, "s2", None, "missing");
    x.comment = "Ana Silva copied this from Ben".into();
    save_scores(&mut c, "c1", &[x]).unwrap();
    let masked = export::prepare(&c, "c1", &opts("anonymous")).unwrap();
    let bytes = export::to_xlsx(&masked, "BIO 201", &opts("anonymous")).unwrap();
    let mut book = calamine::Xlsx::new(std::io::Cursor::new(bytes)).unwrap();
    use calamine::Reader;
    let notes = book.worksheet_range("Late and comments").unwrap();
    let text: Vec<String> = notes.rows().flatten().map(|d| d.to_string()).collect();
    assert!(
        text.iter()
            .any(|t| t.contains("[student] copied this from [student]")),
        "{text:?}"
    );
    let named = export::prepare(&c, "c1", &opts("names")).unwrap();
    assert!(named.scores.iter().any(|s| s.comment.contains("Ana Silva")));

    let nums = export::to_csv(&b, &opts("numbers")).unwrap();
    assert!(nums.contains("N-s1"));
    assert!(export::to_csv(&b, &opts("everything")).is_err());

    // Formula-looking names are made harmless in CSV.
    c.execute(
        "UPDATE students SET family_name = '=HYPERLINK(1)' WHERE id = 's2'",
        [],
    )
    .unwrap();
    let b = load(&c, "c1").unwrap();
    let text = export::to_csv(&b, &opts("names")).unwrap();
    assert!(text.contains("'=HYPERLINK(1)"));
}
