//! Context builder: turns "this course" or "this lesson" into labelled fragments read from the
//! database, so the window cannot mislabel what it sends. The after-class reflection stays out
//! (it is the teacher's own notes and may be about students), as in exports.

use rusqlite::{Connection, OptionalExtension};
use serde::Deserialize;

use super::{DataClass, Fragment};
use crate::error::AppResult;

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextRef {
    /// `course` or `lesson`.
    pub kind: String,
    pub id: String,
}

const LEVELS: [(&str, &str); 4] = [
    ("k12", "school (K–12)"),
    ("undergraduate", "undergraduate"),
    ("graduate", "graduate"),
    ("professional", "professional"),
];

pub fn build(conn: &Connection, refs: &[ContextRef]) -> AppResult<Vec<Fragment>> {
    let mut out: Vec<Fragment> = Vec::new();
    let push = |f: Fragment, out: &mut Vec<Fragment>| {
        if !out
            .iter()
            .any(|o| o.source == f.source && o.class == f.class)
        {
            out.push(f);
        }
    };
    for r in refs.iter().take(8) {
        match r.kind.as_str() {
            "course" => {
                for f in course(conn, &r.id)? {
                    push(f, &mut out);
                }
            }
            "lesson" => {
                let course_id: Option<String> = conn
                    .query_row(
                        "SELECT course_id FROM curriculum_nodes WHERE id = ?1 AND kind = 'lesson' AND deleted_at IS NULL",
                        [&r.id],
                        |row| row.get(0),
                    )
                    .optional()?;
                if let Some(cid) = course_id {
                    for f in course(conn, &cid)? {
                        if f.class == DataClass::CourseMeta {
                            push(f, &mut out);
                        }
                    }
                }
                if let Some(f) = lesson(conn, &r.id)? {
                    push(f, &mut out);
                }
            }
            _ => {}
        }
    }
    Ok(out)
}

fn course(conn: &Connection, id: &str) -> AppResult<Vec<Fragment>> {
    let row: Option<(String, String, String, String, i64)> = conn
        .query_row(
            "SELECT code, name, level, description, session_minutes FROM courses WHERE id = ?1 AND deleted_at IS NULL",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()?;
    let Some((code, name, level, description, minutes)) = row else {
        return Ok(Vec::new());
    };
    let level = LEVELS
        .iter()
        .find(|(k, _)| *k == level)
        .map_or(level.as_str(), |(_, v)| v);
    let title = if code.trim().is_empty() {
        name.clone()
    } else {
        format!("{code} · {name}")
    };
    let mut text = format!("Course: {title}\nLevel: {level}\nClass length: {minutes} minutes");
    if !description.trim().is_empty() {
        text.push_str(&format!("\nDescription: {}", description.trim()));
    }
    let mut out = vec![Fragment {
        class: DataClass::CourseMeta,
        label: format!("Course: {title}"),
        source: format!("course:{id}"),
        text,
    }];
    let mut stmt =
        conn.prepare("SELECT code, text FROM outcomes WHERE course_id = ?1 ORDER BY position")?;
    let outcomes: Vec<String> = stmt
        .query_map([id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?
        .filter_map(Result::ok)
        .map(|(c, t)| {
            if c.trim().is_empty() {
                format!("- {t}")
            } else {
                format!("- {c}: {t}")
            }
        })
        .collect();
    if !outcomes.is_empty() {
        out.push(Fragment {
            class: DataClass::Outcomes,
            label: format!("Learning outcomes of {title}"),
            source: format!("course:{id}"),
            text: format!("Learning outcomes:\n{}", outcomes.join("\n")),
        });
    }
    Ok(out)
}

fn lesson(conn: &Connection, id: &str) -> AppResult<Option<Fragment>> {
    let row: Option<(String, Option<String>, i64, Option<String>)> = conn
        .query_row(
            "SELECT n.title, l.planned_date, l.planned_minutes,
                    (SELECT u.title FROM curriculum_nodes u WHERE u.id = n.parent_id)
             FROM lessons l JOIN curriculum_nodes n ON n.id = l.id
             WHERE l.id = ?1 AND n.deleted_at IS NULL",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;
    let Some((title, date, minutes, parent)) = row else {
        return Ok(None);
    };
    let mut text = format!("Lesson: {title}\nLength: {minutes} minutes");
    if let Some(p) = parent.filter(|p| !p.trim().is_empty()) {
        text.push_str(&format!("\nPart of: {p}"));
    }
    if let Some(d) = date {
        text.push_str(&format!("\nDate: {d}"));
    }
    let objectives: Vec<String> = conn
        .prepare("SELECT text FROM lesson_objectives WHERE lesson_id = ?1 ORDER BY position")?
        .query_map([id], |r| r.get::<_, String>(0))?
        .filter_map(Result::ok)
        .filter(|t| !t.trim().is_empty())
        .collect();
    if !objectives.is_empty() {
        text.push_str("\n\nObjectives:\n");
        text.push_str(
            &objectives
                .iter()
                .map(|o| format!("- {o}"))
                .collect::<Vec<_>>()
                .join("\n"),
        );
    }
    let timeline: Vec<String> = conn
        .prepare("SELECT kind, title, minutes FROM lesson_components WHERE lesson_id = ?1 ORDER BY position")?
        .query_map([id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?)))?
        .filter_map(Result::ok)
        .map(|(k, t, m)| format!("- {m} min, {k}: {t}"))
        .collect();
    if !timeline.is_empty() {
        text.push_str("\n\nTimeline:\n");
        text.push_str(&timeline.join("\n"));
    }
    let sections: Vec<(String, String)> = conn
        .prepare(
            "SELECT title, content_text FROM lesson_sections
             WHERE lesson_id = ?1 AND kind <> 'reflection' AND trim(content_text) <> '' ORDER BY position",
        )?
        .query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))?
        .filter_map(Result::ok)
        .collect();
    for (t, body) in sections {
        text.push_str(&format!("\n\n{t}:\n{}", body.trim()));
    }
    Ok(Some(Fragment {
        class: DataClass::LessonContent,
        label: format!("Lesson: {title}"),
        source: format!("lesson:{id}"),
        text,
    }))
}
