//! A sample presentation and handout for the first sample course, so the module has something
//! to show. They are sample data: they go when the sample data is removed.

use std::collections::BTreeMap;

use rusqlite::{Connection, OptionalExtension};

use super::{ListStyle, NewDocument, Para, Slide, Slot};
use crate::error::AppResult;
use crate::export::{Block, Paper, Run};

fn text(list: ListStyle, lines: &[(u8, &str)]) -> Slot {
    Slot::Text {
        list,
        paras: lines.iter().map(|(l, t)| Para::plain(*l, t)).collect(),
    }
}

fn slide(layout: &str, slots: Vec<(&str, Slot)>, notes: &str) -> Slide {
    Slide {
        id: String::new(),
        layout: layout.into(),
        slots: slots
            .into_iter()
            .map(|(k, v)| (k.to_string(), v))
            .collect::<BTreeMap<_, _>>(),
        notes: notes.into(),
        hidden: false,
    }
}

fn title(t: &str) -> Slot {
    text(ListStyle::None, &[(0, t)])
}

pub fn sample_slides() -> Vec<Slide> {
    use ListStyle::{Bullet, None as Plain, Number};
    vec![
        slide(
            "title",
            vec![
                ("title", title("Cellular respiration")),
                (
                    "subtitle",
                    text(Plain, &[(0, "How cells turn food into usable energy")]),
                ),
            ],
            "Open with the question: why do we breathe faster when we run?",
        ),
        slide(
            "title_content",
            vec![
                ("title", title("Learning goals")),
                (
                    "body",
                    text(
                        Bullet,
                        &[
                            (0, "Name the three stages of cellular respiration"),
                            (0, "Say where in the cell each stage happens"),
                            (0, "Compare aerobic and anaerobic respiration"),
                            (1, "Which one makes more ATP, and why?"),
                        ],
                    ),
                ),
            ],
            "Read the goals aloud; come back to them in the exit ticket.",
        ),
        slide(
            "title_content",
            vec![
                ("title", title("The three stages")),
                (
                    "body",
                    text(
                        Number,
                        &[
                            (0, "Glycolysis: glucose is split in the cytoplasm"),
                            (0, "Krebs cycle: carbon leaves as CO₂ in the mitochondrion"),
                            (0, "Oxidative phosphorylation: most ATP is made here"),
                        ],
                    ),
                ),
            ],
            "Draw the mitochondrion on the board while going through the stages.",
        ),
        slide(
            "comparison",
            vec![
                ("title", title("Aerobic or anaerobic?")),
                ("head", title("Aerobic")),
                (
                    "body",
                    text(
                        Bullet,
                        &[
                            (0, "Needs oxygen"),
                            (0, "About 36 ATP per glucose"),
                            (0, "Ends in CO₂ and water"),
                        ],
                    ),
                ),
                ("head2", title("Anaerobic")),
                (
                    "body2",
                    text(
                        Bullet,
                        &[
                            (0, "No oxygen needed"),
                            (0, "2 ATP per glucose"),
                            (0, "Ends in lactate (or ethanol in yeast)"),
                        ],
                    ),
                ),
            ],
            "Ask: what does this explain about muscle cramps after a sprint?",
        ),
        slide(
            "quote",
            vec![
                (
                    "quote",
                    text(
                        Plain,
                        &[(
                            0,
                            "Every breath you take feeds the mitochondria in your cells.",
                        )],
                    ),
                ),
                ("attribution", text(Plain, &[(0, "Think about it")])),
            ],
            "",
        ),
        slide(
            "section",
            vec![
                ("title", title("Exit ticket")),
                (
                    "subtitle",
                    text(Plain, &[(0, "Answer the three questions on the handout")]),
                ),
            ],
            "Collect the handouts at the door.",
        ),
    ]
}

fn run(t: &str) -> Run {
    Run {
        text: t.into(),
        ..Default::default()
    }
}

pub fn sample_handout() -> Vec<Block> {
    // The title is printed by the export itself.
    vec![
        Block::Paragraph {
            runs: vec![run("Name: ____________________    Date: ____________")],
        },
        Block::Heading {
            level: 2,
            text: "1. The three stages".into(),
        },
        Block::Paragraph {
            runs: vec![run(
                "Name the three stages in order and say where each happens.",
            )],
        },
        Block::Lines { count: 4 },
        Block::Heading {
            level: 2,
            text: "2. Aerobic or anaerobic?".into(),
        },
        Block::Paragraph {
            runs: vec![run(
                "Give two differences between aerobic and anaerobic respiration.",
            )],
        },
        Block::Lines { count: 4 },
        Block::Heading {
            level: 2,
            text: "3. Explain".into(),
        },
        Block::Paragraph {
            runs: vec![run("Why do your muscles ache after a sprint?")],
        },
        Block::Lines { count: 5 },
    ]
}

/// Add the samples to the first sample course. Returns how many documents were added (0 if
/// there is no sample course or it already has documents).
pub fn add_samples(conn: &mut Connection) -> AppResult<usize> {
    let course: Option<String> = conn
        .query_row(
            "SELECT id FROM courses WHERE is_sample = 1 AND deleted_at IS NULL ORDER BY created_at, id LIMIT 1",
            [],
            |r| r.get(0),
        )
        .optional()?;
    let Some(course) = course else {
        return Ok(0);
    };
    let has: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM documents WHERE course_id = ?1)",
        [&course],
        |r| r.get(0),
    )?;
    if has {
        return Ok(0);
    }
    let base = |kind: &str, title: &str| NewDocument {
        kind: kind.into(),
        title: title.into(),
        course_id: Some(course.clone()),
        lesson_id: None,
        theme_id: None,
        paper: Paper::A4,
        source: Some("sample".into()),
        source_hash: String::new(),
        is_sample: true,
        slides: Vec::new(),
        body: Vec::new(),
    };
    super::create(
        conn,
        NewDocument {
            theme_id: Some("clean".into()),
            slides: sample_slides(),
            ..base("presentation", "Cellular respiration")
        },
    )?;
    super::create(
        conn,
        NewDocument {
            body: sample_handout(),
            ..base("worksheet", "Cellular respiration: exit ticket")
        },
    )?;
    Ok(2)
}
