//! A sample packet for the sample course: the first day from today with sample lessons (or the
//! last such day), its lessons as classes, and invented instructions. Marked as sample data, so
//! *Remove sample data* takes it away. The school information is the teacher's own and is never
//! filled in by samples.

use rusqlite::{Connection, OptionalExtension};

use super::{INFO_SECTIONS, NewPacket, PacketClass, PacketContent, RosterOptions, create};
use crate::error::AppResult;

pub fn add(conn: &mut Connection) -> AppResult<usize> {
    let exists: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM substitute_packets WHERE is_sample = 1)",
        [],
        |r| r.get(0),
    )?;
    if exists {
        return Ok(0);
    }
    let course: Option<(String, String)> = conn
        .query_row(
            "SELECT id, coalesce(room, '') FROM courses WHERE is_sample = 1 AND deleted_at IS NULL AND is_master = 0
             ORDER BY created_at, id LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((course_id, room)) = course else {
        return Ok(0);
    };
    let day_sql = "SELECT date(l.planned_date, 'localtime') AS d FROM lessons l
                   JOIN curriculum_nodes n ON n.id = l.id
                   WHERE n.course_id = ?1 AND n.deleted_at IS NULL AND l.planned_date IS NOT NULL";
    let date: Option<String> = conn
        .query_row(
            &format!("{day_sql} AND date(l.planned_date, 'localtime') >= date('now', 'localtime') ORDER BY d LIMIT 1"),
            [&course_id],
            |r| r.get(0),
        )
        .optional()?;
    let date = match date {
        Some(d) => Some(d),
        None => conn
            .query_row(
                &format!("{day_sql} ORDER BY d DESC LIMIT 1"),
                [&course_id],
                |r| r.get(0),
            )
            .optional()?,
    };
    let Some(date) = date else { return Ok(0) };
    let lessons: Vec<(String, String, String, String)> = conn
        .prepare(
            "SELECT n.id, n.title, strftime('%H:%M', l.planned_date, 'localtime'),
                    strftime('%H:%M', l.planned_date, 'localtime', '+' || l.planned_minutes || ' minutes')
             FROM lessons l JOIN curriculum_nodes n ON n.id = l.id
             WHERE n.course_id = ?1 AND n.deleted_at IS NULL AND date(l.planned_date, 'localtime') = ?2
             ORDER BY l.planned_date",
        )?
        .query_map([&course_id, &date], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    let classes = lessons
        .into_iter()
        .map(|(id, title, start, end)| PacketClass {
            key: format!("lesson:{id}"),
            course_id: Some(course_id.clone()),
            lesson_id: Some(id),
            // A lesson running past midnight keeps its start and loses the end.
            end: (end > start).then_some(end),
            start: Some(start),
            title,
            location: room.clone(),
            instructions: "Take the register at the start. Follow the lesson plan below; the slides are on the desktop of the classroom computer. Collect the exit tickets and leave them on my desk.".into(),
            include: true,
        })
        .collect();
    create(
        conn,
        NewPacket {
            title: format!("Substitute plan, {date}"),
            date,
            content: PacketContent {
                message: "Thank you for covering my classes today. The students know the routines well; the plan below is ready to teach. If anything is unclear, the department office can help.".into(),
                classes,
                also_today: "Break duty, 10:30–10:50, at the front entrance.".into(),
                spare_time: "Students can start the reading for next lesson, or review the week's vocabulary in pairs.".into(),
                info_keys: INFO_SECTIONS.iter().map(|(k, _)| (*k).to_string()).collect(),
                full_lessons: true,
            },
            roster: RosterOptions {
                courses: vec![course_id],
                ..RosterOptions::default()
            },
            is_sample: true,
        },
    )?;
    Ok(1)
}
