//! Sample portfolio entries: a teaching entry with the sample course (and one of its lessons) as
//! evidence, a workshop with hours, and a service role. Marked as sample data, so *Remove sample
//! data* takes them away. The profile is the teacher's own and is never filled in by samples.

use rusqlite::{Connection, OptionalExtension};

use super::{EntryInput, EvidenceRef, create};
use crate::error::AppResult;

pub fn add(conn: &mut Connection) -> AppResult<usize> {
    let exists: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM portfolio_entries WHERE is_sample = 1)",
        [],
        |r| r.get(0),
    )?;
    if exists {
        return Ok(0);
    }
    let course: Option<(String, String)> = conn
        .query_row(
            "SELECT id, trim(code || ' ' || name) FROM courses
             WHERE is_sample = 1 AND deleted_at IS NULL AND is_master = 0 ORDER BY created_at, id LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((course_id, course_name)) = course else {
        return Ok(0);
    };
    let lesson: Option<String> = conn
        .query_row(
            "SELECT n.id FROM curriculum_nodes n JOIN lessons l ON l.id = n.id
             WHERE n.course_id = ?1 AND n.deleted_at IS NULL ORDER BY l.planned_date IS NULL, l.planned_date, n.position LIMIT 1",
            [&course_id],
            |r| r.get(0),
        )
        .optional()?;
    let mut evidence = vec![EvidenceRef {
        kind: "course".into(),
        id: course_id,
    }];
    if let Some(id) = lesson {
        evidence.push(EvidenceRef {
            kind: "lesson".into(),
            id,
        });
    }
    // Dated around today, so the samples fall in the default period (this academic year).
    let today = chrono::Local::now().date_naive();
    let day = |n: i64| {
        (today + chrono::Duration::days(n))
            .format("%Y-%m-%d")
            .to_string()
    };
    let entries = [
        EntryInput {
            kind: "teaching".into(),
            title: format!("Taught {course_name}"),
            start_date: Some(day(-90)),
            end_date: Some(day(60)),
            organisation: "Department of Biology".into(),
            description: "Redesigned the lab sequence around short inquiry cycles, with an exit ticket in every lesson to check understanding.".into(),
            evidence,
            is_sample: true,
            ..EntryInput::default()
        },
        EntryInput {
            kind: "development".into(),
            title: "Workshop: Assessment for learning".into(),
            start_date: Some(day(-15)),
            end_date: Some(day(-14)),
            organisation: "Centre for Teaching and Learning".into(),
            hours: Some(12.0),
            description: "Two-day workshop on feedback that moves learning forward. Introduced hinge questions in my lessons afterwards.".into(),
            is_sample: true,
            ..EntryInput::default()
        },
        EntryInput {
            kind: "service".into(),
            title: "Curriculum committee member".into(),
            start_date: Some(day(-300)),
            organisation: "Faculty of Science".into(),
            description: "Reviewed course proposals and helped align first-year outcomes across the department.".into(),
            is_sample: true,
            ..EntryInput::default()
        },
    ];
    let n = entries.len();
    for e in entries {
        create(conn, e)?;
    }
    Ok(n)
}
