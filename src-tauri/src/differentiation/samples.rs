//! Sample adaptations: a "More support" and an "Extension" version of the first sample lesson
//! with objectives, built from that lesson's own text. Marked as sample data, so *Remove sample
//! data* takes them away.

use std::collections::BTreeMap;

use rusqlite::{Connection, OptionalExtension};

use super::{AdaptationContent, AdaptedComponent, AdaptedObjective, NewAdaptation, create};
use crate::error::AppResult;

struct Lesson {
    id: String,
    objectives: Vec<(String, String, String)>,
    components: Vec<(String, String, u32)>,
    sections: BTreeMap<String, String>,
}

fn sample_lesson(conn: &Connection) -> AppResult<Option<Lesson>> {
    let id: Option<String> = conn
        .query_row(
            "SELECT n.id FROM curriculum_nodes n JOIN courses c ON c.id = n.course_id
             WHERE c.is_sample = 1 AND c.deleted_at IS NULL AND n.kind = 'lesson' AND n.deleted_at IS NULL
               AND EXISTS (SELECT 1 FROM lesson_objectives o WHERE o.lesson_id = n.id)
             ORDER BY c.created_at, c.id,
                      (SELECT count(*) FROM lesson_objectives o WHERE o.lesson_id = n.id) DESC, n.position, n.id
             LIMIT 1",
            [],
            |r| r.get(0),
        )
        .optional()?;
    let Some(id) = id else { return Ok(None) };
    let objectives = conn
        .prepare("SELECT id, text, bloom_level FROM lesson_objectives WHERE lesson_id = ?1 ORDER BY position")?
        .query_map([&id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    let components = conn
        .prepare("SELECT kind, title, minutes FROM lesson_components WHERE lesson_id = ?1 ORDER BY position")?
        .query_map([&id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    let sections = conn
        .prepare(
            "SELECT kind, content_text FROM lesson_sections
             WHERE lesson_id = ?1 AND kind <> 'custom' AND kind <> 'reflection' AND trim(content_text) <> ''",
        )?
        .query_map([&id], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<BTreeMap<_, _>, _>>()?;
    Ok(Some(Lesson {
        id,
        objectives,
        components,
        sections,
    }))
}

fn lower(bloom: &str) -> &'static str {
    match bloom {
        "create" | "evaluate" => "analyze",
        "analyze" => "apply",
        "apply" => "understand",
        _ => "remember",
    }
}

fn higher(bloom: &str) -> &'static str {
    match bloom {
        "remember" => "understand",
        "understand" => "apply",
        "apply" => "analyze",
        "analyze" => "evaluate",
        _ => "create",
    }
}

pub fn add(conn: &mut Connection) -> AppResult<usize> {
    let Some(l) = sample_lesson(conn)? else {
        return Ok(0);
    };
    let has: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM lesson_adaptations WHERE lesson_id = ?1)",
        [&l.id],
        |r| r.get(0),
    )?;
    if has {
        return Ok(0);
    }
    let timeline = |extra: &str, minutes: u32| {
        let mut out: Vec<AdaptedComponent> = l
            .components
            .iter()
            .map(|(kind, title, m)| AdaptedComponent {
                kind: kind.clone(),
                title: title.clone(),
                minutes: *m,
                notes: String::new(),
            })
            .collect();
        if let Some(first) = out.iter_mut().find(|c| c.minutes > minutes + 5) {
            first.minutes -= minutes;
            out.push(AdaptedComponent {
                kind: "activity".into(),
                title: extra.into(),
                minutes,
                notes: String::new(),
            });
        }
        out
    };

    let mut support_sections = l.sections.clone();
    let content = support_sections.remove("content").unwrap_or_default();
    support_sections.insert(
        "content".into(),
        format!(
            "Key words first (word bank on the board), then the content in short steps, checking after each.\n\n{content}"
        )
        .trim()
        .to_string(),
    );
    let support = AdaptationContent {
        objectives: l
            .objectives
            .iter()
            .map(|(id, text, bloom)| AdaptedObjective {
                text: text.clone(),
                bloom: lower(bloom).into(),
                based_on: Some(id.clone()),
            })
            .collect(),
        components: timeline("Guided practice with a worked example", 10),
        sections: support_sections,
        strategies: vec![
            "Word bank with pictures".into(),
            "Worked example before practice".into(),
            "Instructions in short numbered steps".into(),
            "Sentence starters for answers".into(),
        ],
        notes: "For students who need more structure with the vocabulary and the steps.".into(),
    };
    let mut ext_sections = l.sections.clone();
    let activities = ext_sections.remove("activities").unwrap_or_default();
    ext_sections.insert(
        "activities".into(),
        format!(
            "{activities}\n\nExtension: design a question the lesson does not answer, and plan how you would find out."
        )
        .trim()
        .to_string(),
    );
    let mut ext_objectives: Vec<AdaptedObjective> = l
        .objectives
        .iter()
        .map(|(id, text, bloom)| AdaptedObjective {
            text: text.clone(),
            bloom: higher(bloom).into(),
            based_on: Some(id.clone()),
        })
        .collect();
    ext_objectives.push(AdaptedObjective {
        text: "Propose and justify a question for further investigation.".into(),
        bloom: "create".into(),
        based_on: None,
    });
    let extension = AdaptationContent {
        objectives: ext_objectives,
        components: timeline("Independent investigation question", 10),
        sections: ext_sections,
        strategies: vec![
            "Open-ended question with no single answer".into(),
            "Independent research with a short report".into(),
        ],
        notes: "For students ready to go further.".into(),
    };
    for (level, title, content) in [
        ("support", "More support", support),
        ("extension", "Extension", extension),
    ] {
        create(
            conn,
            NewAdaptation {
                lesson_id: l.id.clone(),
                level: level.into(),
                title: title.into(),
                content,
                source: "sample".into(),
                lesson_hash: String::new(),
            },
        )?;
    }
    Ok(2)
}
