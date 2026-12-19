//! Trash: soft delete, restore and permanent deletion.
//!
//! Moving a unit, chapter or lesson to the Trash stamps it *and everything inside it* with the
//! same `deleted_at`, so the loaders only have to check each row's own flag, and restoring the
//! item brings back exactly what was trashed with it (not things trashed separately earlier).
//! A trashed course hides its whole content through the course's own flag.
//! A repeating calendar event goes to the Trash with the occurrences that were moved out of it.
//! Items stay in the Trash for 30 days, then `purge_expired` deletes them for good.

use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde::Serialize;

use crate::db::now;
use crate::error::{AppError, AppResult};
use crate::search;

pub const RETENTION_DAYS: i64 = 30;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Course,
    Unit,
    Chapter,
    Lesson,
    Deadline,
    Event,
    Holiday,
    Resource,
    Note,
    Question,
    Assessment,
    Rubric,
    Document,
    Framework,
    Adaptation,
    ConceptMap,
    SubstitutePacket,
    PortfolioEntry,
}

impl Kind {
    pub fn parse(s: &str) -> AppResult<Self> {
        Ok(match s {
            "course" => Kind::Course,
            "unit" => Kind::Unit,
            "chapter" => Kind::Chapter,
            "lesson" => Kind::Lesson,
            "deadline" => Kind::Deadline,
            "event" => Kind::Event,
            "holiday" => Kind::Holiday,
            "resource" => Kind::Resource,
            "note" => Kind::Note,
            "question" => Kind::Question,
            "assessment" => Kind::Assessment,
            "rubric" => Kind::Rubric,
            "document" => Kind::Document,
            "framework" => Kind::Framework,
            "adaptation" => Kind::Adaptation,
            "concept_map" => Kind::ConceptMap,
            "substitute_packet" => Kind::SubstitutePacket,
            "portfolio_entry" => Kind::PortfolioEntry,
            other => {
                return Err(AppError::Validation(format!(
                    "cannot move a {other} to the Trash"
                )));
            }
        })
    }
    /// The table of a kind that is one row in its own table (Milestone 8 items).
    fn table(self) -> Option<&'static str> {
        match self {
            Kind::Question => Some("questions"),
            Kind::Assessment => Some("assessments"),
            Kind::Rubric => Some("rubrics"),
            Kind::Document => Some("documents"),
            Kind::Framework => Some("standards_frameworks"),
            Kind::Adaptation => Some("lesson_adaptations"),
            Kind::ConceptMap => Some("concept_maps"),
            Kind::SubstitutePacket => Some("substitute_packets"),
            Kind::PortfolioEntry => Some("portfolio_entries"),
            _ => None,
        }
    }
    fn node_kind(self) -> Option<&'static str> {
        match self {
            Kind::Unit => Some("unit"),
            Kind::Chapter => Some("chapter"),
            Kind::Lesson => Some("lesson"),
            _ => None,
        }
    }
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TrashItem {
    pub kind: String,
    pub id: String,
    pub title: String,
    /// The course it belongs to (for units, chapters, lessons and deadlines).
    pub course: Option<String>,
    pub color: Option<String>,
    /// Units/chapters/lessons trashed together with this item.
    pub contains: i64,
    pub deleted_at: String,
}

fn tx(conn: &mut Connection) -> AppResult<Transaction<'_>> {
    Ok(conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?)
}

/// The node and all its descendants (recursive CTE body; bind ?1 = node id).
const SUBTREE: &str = "WITH RECURSIVE sub(id) AS (
    SELECT id FROM curriculum_nodes WHERE id = ?1
    UNION ALL SELECT n.id FROM curriculum_nodes n JOIN sub ON n.parent_id = sub.id)";

fn not_found(kind: Kind, id: &str) -> AppError {
    AppError::NotFound(format!("{kind:?} {id}").to_lowercase())
}

pub fn move_to_trash(conn: &mut Connection, kind: Kind, id: &str) -> AppResult<()> {
    let tx = tx(conn)?;
    let ts = now();
    let changed = match kind {
        Kind::Course => tx.execute(
            "UPDATE courses SET deleted_at = ?2 WHERE id = ?1 AND deleted_at IS NULL",
            params![id, ts],
        )?,
        Kind::Deadline => tx.execute(
            "UPDATE deadlines SET deleted_at = ?2 WHERE id = ?1 AND deleted_at IS NULL",
            params![id, ts],
        )?,
        Kind::Holiday => tx.execute(
            "UPDATE holidays SET deleted_at = ?2 WHERE id = ?1 AND deleted_at IS NULL",
            params![id, ts],
        )?,
        Kind::Resource => tx.execute(
            "UPDATE resources SET deleted_at = ?2 WHERE id = ?1 AND deleted_at IS NULL",
            params![id, ts],
        )?,
        Kind::Note => tx.execute(
            "UPDATE notes SET deleted_at = ?2 WHERE id = ?1 AND deleted_at IS NULL",
            params![id, ts],
        )?,
        Kind::Question
        | Kind::Assessment
        | Kind::Rubric
        | Kind::Document
        | Kind::Framework
        | Kind::Adaptation
        | Kind::ConceptMap
        | Kind::SubstitutePacket
        | Kind::PortfolioEntry => tx.execute(
            &format!(
                "UPDATE {} SET deleted_at = ?2 WHERE id = ?1 AND deleted_at IS NULL",
                kind.table().expect("own table")
            ),
            params![id, ts],
        )?,
        Kind::Event => tx.execute(
            "UPDATE calendar_events SET deleted_at = ?2
             WHERE (id = ?1 OR series_id = ?1) AND deleted_at IS NULL
               AND EXISTS (SELECT 1 FROM calendar_events WHERE id = ?1 AND deleted_at IS NULL)",
            params![id, ts],
        )?,
        _ => {
            let node_kind = kind.node_kind().expect("node kind");
            let is_live: bool = tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM curriculum_nodes WHERE id = ?1 AND kind = ?2 AND deleted_at IS NULL)",
                params![id, node_kind],
                |r| r.get(0),
            )?;
            if !is_live {
                0
            } else {
                tx.execute(
                    &format!("{SUBTREE} UPDATE curriculum_nodes SET deleted_at = ?2 WHERE id IN (SELECT id FROM sub) AND deleted_at IS NULL"),
                    params![id, ts],
                )?
            }
        }
    };
    if changed == 0 {
        return Err(not_found(kind, id));
    }
    // Unsaved-change journal entries for what was just trashed are moot.
    tx.execute("DELETE FROM drafts WHERE entity_id = ?1", [id])?;
    tx.commit()?;
    Ok(())
}

pub fn list(conn: &Connection) -> AppResult<Vec<TrashItem>> {
    let mut items = Vec::new();
    // Courses
    items.extend(
        conn.prepare(
            "SELECT 'course', id, trim(code || ' ' || name), NULL, color,
                    (SELECT count(*) FROM curriculum_nodes WHERE course_id = c.id AND deleted_at IS NULL), deleted_at
             FROM courses c WHERE deleted_at IS NOT NULL",
        )?
        .query_map([], row_to_item)?
        .collect::<Result<Vec<_>, _>>()?,
    );
    // Nodes trashed on their own: the parent is live, or was trashed at another moment.
    items.extend(
        conn.prepare(
            "SELECT n.kind, n.id, n.title, trim(c.code || ' ' || c.name), c.color, 0, n.deleted_at
             FROM curriculum_nodes n
             JOIN courses c ON c.id = n.course_id AND c.deleted_at IS NULL
             LEFT JOIN curriculum_nodes p ON p.id = n.parent_id
             WHERE n.deleted_at IS NOT NULL
               AND (p.id IS NULL OR p.deleted_at IS NULL OR p.deleted_at <> n.deleted_at)",
        )?
        .query_map([], row_to_item)?
        .collect::<Result<Vec<_>, _>>()?,
    );
    // What each trashed node took with it.
    let mut count = conn.prepare(&format!(
        "{SUBTREE} SELECT count(*) - 1 FROM curriculum_nodes WHERE id IN (SELECT id FROM sub) AND deleted_at = ?2"
    ))?;
    for item in items.iter_mut().filter(|i| i.kind != "course") {
        item.contains = count.query_row(params![item.id, item.deleted_at], |r| r.get(0))?;
    }
    drop(count);
    // Deadlines (of live courses, or not tied to a course)
    items.extend(
        conn.prepare(
            "SELECT 'deadline', d.id, d.title, trim(c.code || ' ' || c.name), c.color, 0, d.deleted_at
             FROM deadlines d LEFT JOIN courses c ON c.id = d.course_id
             WHERE d.deleted_at IS NOT NULL AND (d.course_id IS NULL OR c.deleted_at IS NULL)",
        )?
        .query_map([], row_to_item)?
        .collect::<Result<Vec<_>, _>>()?,
    );
    // Calendar events trashed on their own (not along with their series), of live courses
    items.extend(
        conn.prepare(
            "SELECT 'event', e.id, e.title, trim(c.code || ' ' || c.name), c.color,
                    (SELECT count(*) FROM calendar_events x WHERE x.series_id = e.id AND x.deleted_at = e.deleted_at),
                    e.deleted_at
             FROM calendar_events e
             LEFT JOIN courses c ON c.id = e.course_id
             LEFT JOIN calendar_events s ON s.id = e.series_id
             WHERE e.deleted_at IS NOT NULL AND (e.course_id IS NULL OR c.deleted_at IS NULL)
               AND (s.id IS NULL OR s.deleted_at IS NULL OR s.deleted_at <> e.deleted_at)",
        )?
        .query_map([], row_to_item)?
        .collect::<Result<Vec<_>, _>>()?,
    );
    items.extend(
        conn.prepare(
            "SELECT 'holiday', id, title, NULL, NULL, 0, deleted_at FROM holidays WHERE deleted_at IS NOT NULL",
        )?
        .query_map([], row_to_item)?
        .collect::<Result<Vec<_>, _>>()?,
    );
    // Resources (the course, if any, is shown for context only)
    items.extend(
        conn.prepare(
            "SELECT 'resource', r.id, r.title, trim(c.code || ' ' || c.name), c.color, 0, r.deleted_at
             FROM resources r LEFT JOIN courses c ON c.id = r.course_id
             WHERE r.deleted_at IS NOT NULL",
        )?
        .query_map([], row_to_item)?
        .collect::<Result<Vec<_>, _>>()?,
    );
    items.extend(
        conn.prepare(
            "SELECT 'note', id, CASE WHEN trim(title) = '' THEN substr(trim(body), 1, 60) ELSE title END,
                    NULL, NULL, 0, deleted_at
             FROM notes WHERE deleted_at IS NOT NULL",
        )?
        .query_map([], row_to_item)?
        .collect::<Result<Vec<_>, _>>()?,
    );
    // Questions, assessments and rubrics of live courses, or shared ones.
    for (kind, title, table) in [
        (
            "question",
            "CASE WHEN length(x.stem) > 80 THEN substr(x.stem, 1, 79) || '…' ELSE x.stem END",
            "questions",
        ),
        ("assessment", "x.title", "assessments"),
        ("rubric", "x.title", "rubrics"),
        ("document", "x.title", "documents"),
        ("concept_map", "x.title", "concept_maps"),
    ] {
        items.extend(
            conn.prepare(&format!(
                "SELECT '{kind}', x.id, {title}, trim(c.code || ' ' || c.name), c.color, 0, x.deleted_at
                 FROM {table} x LEFT JOIN courses c ON c.id = x.course_id
                 WHERE x.deleted_at IS NOT NULL AND (x.course_id IS NULL OR c.deleted_at IS NULL)"
            ))?
            .query_map([], row_to_item)?
            .collect::<Result<Vec<_>, _>>()?,
        );
    }
    // Adaptations belong to a lesson: listed while the lesson and its course are live.
    items.extend(
        conn.prepare(
            "SELECT 'adaptation', a.id, a.title || ' (' || n.title || ')', trim(c.code || ' ' || c.name), c.color, 0, a.deleted_at
             FROM lesson_adaptations a
             JOIN curriculum_nodes n ON n.id = a.lesson_id
             JOIN courses c ON c.id = n.course_id
             WHERE a.deleted_at IS NOT NULL AND n.deleted_at IS NULL AND c.deleted_at IS NULL",
        )?
        .query_map([], row_to_item)?
        .collect::<Result<Vec<_>, _>>()?,
    );
    // Standards frameworks, substitute packets and portfolio entries belong to no course.
    for (kind, title, table) in [
        ("framework", "name", "standards_frameworks"),
        (
            "substitute_packet",
            "title || ' (' || date || ')'",
            "substitute_packets",
        ),
        ("portfolio_entry", "title", "portfolio_entries"),
    ] {
        items.extend(
            conn.prepare(&format!(
                "SELECT '{kind}', id, {title}, NULL, NULL, 0, deleted_at
                 FROM {table} WHERE deleted_at IS NOT NULL"
            ))?
            .query_map([], row_to_item)?
            .collect::<Result<Vec<_>, _>>()?,
        );
    }
    items.sort_by(|a, b| b.deleted_at.cmp(&a.deleted_at).then(a.title.cmp(&b.title)));
    Ok(items)
}

fn row_to_item(r: &rusqlite::Row) -> rusqlite::Result<TrashItem> {
    Ok(TrashItem {
        kind: r.get(0)?,
        id: r.get(1)?,
        title: r.get(2)?,
        course: r.get(3)?,
        color: r.get(4)?,
        contains: r.get(5)?,
        deleted_at: r.get(6)?,
    })
}

/// Put an item back with everything that was trashed together with it. If it sits inside a
/// unit or chapter that is itself in the Trash, those containers come back too (only them),
/// so the item is never restored into something invisible.
pub fn restore(conn: &mut Connection, kind: Kind, id: &str) -> AppResult<()> {
    let tx = tx(conn)?;
    let changed = match kind {
        Kind::Course => tx.execute(
            "UPDATE courses SET deleted_at = NULL WHERE id = ?1 AND deleted_at IS NOT NULL",
            [id],
        )?,
        Kind::Deadline => tx.execute(
            "UPDATE deadlines SET deleted_at = NULL WHERE id = ?1 AND deleted_at IS NOT NULL",
            [id],
        )?,
        Kind::Holiday => tx.execute(
            "UPDATE holidays SET deleted_at = NULL WHERE id = ?1 AND deleted_at IS NOT NULL",
            [id],
        )?,
        Kind::Resource => tx.execute(
            "UPDATE resources SET deleted_at = NULL WHERE id = ?1 AND deleted_at IS NOT NULL",
            [id],
        )?,
        Kind::Note => tx.execute(
            "UPDATE notes SET deleted_at = NULL WHERE id = ?1 AND deleted_at IS NOT NULL",
            [id],
        )?,
        Kind::Question
        | Kind::Assessment
        | Kind::Rubric
        | Kind::Document
        | Kind::Framework
        | Kind::Adaptation
        | Kind::ConceptMap
        | Kind::SubstitutePacket
        | Kind::PortfolioEntry => tx.execute(
            &format!(
                "UPDATE {} SET deleted_at = NULL WHERE id = ?1 AND deleted_at IS NOT NULL",
                kind.table().expect("own table")
            ),
            [id],
        )?,
        Kind::Event => {
            let stamp: Option<Option<String>> = tx
                .query_row(
                    "SELECT deleted_at FROM calendar_events WHERE id = ?1",
                    [id],
                    |r| r.get(0),
                )
                .optional()?;
            match stamp {
                Some(Some(stamp)) => {
                    let n = tx.execute(
                        "UPDATE calendar_events SET deleted_at = NULL
                         WHERE (id = ?1 OR series_id = ?1) AND deleted_at = ?2",
                        params![id, stamp],
                    )?;
                    // A moved occurrence comes back only with its series.
                    tx.execute(
                        "UPDATE calendar_events SET deleted_at = NULL
                         WHERE id = (SELECT series_id FROM calendar_events WHERE id = ?1) AND deleted_at IS NOT NULL",
                        [id],
                    )?;
                    n
                }
                _ => 0,
            }
        }
        _ => {
            let stamp: Option<Option<String>> = tx
                .query_row(
                    "SELECT deleted_at FROM curriculum_nodes WHERE id = ?1 AND kind = ?2",
                    params![id, kind.node_kind()],
                    |r| r.get(0),
                )
                .optional()?;
            match stamp {
                Some(Some(stamp)) => {
                    let n = tx.execute(
                        &format!("{SUBTREE} UPDATE curriculum_nodes SET deleted_at = NULL WHERE id IN (SELECT id FROM sub) AND deleted_at = ?2"),
                        params![id, stamp],
                    )?;
                    tx.execute(
                        "WITH RECURSIVE up(id) AS (
                           SELECT parent_id FROM curriculum_nodes WHERE id = ?1
                           UNION ALL SELECT n.parent_id FROM curriculum_nodes n JOIN up ON n.id = up.id WHERE n.parent_id IS NOT NULL)
                         UPDATE curriculum_nodes SET deleted_at = NULL WHERE id IN (SELECT id FROM up) AND deleted_at IS NOT NULL",
                        [id],
                    )?;
                    n
                }
                _ => 0,
            }
        }
    };
    if changed == 0 {
        return Err(not_found(kind, id));
    }
    tx.commit()?;
    Ok(())
}

/// Permanently delete one trashed item (and what it contains). Only items in the Trash can be deleted.
pub fn delete_forever(conn: &mut Connection, kind: Kind, id: &str) -> AppResult<()> {
    let tx = tx(conn)?;
    let n = match kind {
        Kind::Course => tx.execute(
            "DELETE FROM courses WHERE id = ?1 AND deleted_at IS NOT NULL",
            [id],
        )?,
        Kind::Deadline => tx.execute(
            "DELETE FROM deadlines WHERE id = ?1 AND deleted_at IS NOT NULL",
            [id],
        )?,
        Kind::Holiday => tx.execute(
            "DELETE FROM holidays WHERE id = ?1 AND deleted_at IS NOT NULL",
            [id],
        )?,
        Kind::Resource => tx.execute(
            "DELETE FROM resources WHERE id = ?1 AND deleted_at IS NOT NULL",
            [id],
        )?,
        Kind::Note => tx.execute(
            "DELETE FROM notes WHERE id = ?1 AND deleted_at IS NOT NULL",
            [id],
        )?,
        Kind::Question
        | Kind::Assessment
        | Kind::Rubric
        | Kind::Document
        | Kind::Framework
        | Kind::Adaptation
        | Kind::ConceptMap
        | Kind::SubstitutePacket
        | Kind::PortfolioEntry => tx.execute(
            &format!(
                "DELETE FROM {} WHERE id = ?1 AND deleted_at IS NOT NULL",
                kind.table().expect("own table")
            ),
            [id],
        )?,
        Kind::Event => tx.execute(
            "DELETE FROM calendar_events WHERE id = ?1 AND deleted_at IS NOT NULL",
            [id],
        )?,
        _ => tx.execute(
            "DELETE FROM curriculum_nodes WHERE id = ?1 AND kind = ?2 AND deleted_at IS NOT NULL",
            params![id, kind.node_kind()],
        )?,
    };
    if n == 0 {
        return Err(not_found(kind, id));
    }
    tidy_after_delete(&tx)?;
    tx.commit()?;
    Ok(())
}

/// Delete everything in the Trash trashed before `cutoff` (ISO time); `None` = everything.
pub fn purge(conn: &mut Connection, cutoff: Option<&str>) -> AppResult<usize> {
    let tx = tx(conn)?;
    let cutoff = cutoff.unwrap_or("9999");
    let mut n = tx.execute("DELETE FROM courses WHERE deleted_at < ?1", [cutoff])?;
    n += tx.execute(
        "DELETE FROM curriculum_nodes WHERE deleted_at < ?1",
        [cutoff],
    )?;
    n += tx.execute("DELETE FROM deadlines WHERE deleted_at < ?1", [cutoff])?;
    n += tx.execute(
        "DELETE FROM calendar_events WHERE deleted_at < ?1",
        [cutoff],
    )?;
    n += tx.execute("DELETE FROM holidays WHERE deleted_at < ?1", [cutoff])?;
    n += tx.execute("DELETE FROM resources WHERE deleted_at < ?1", [cutoff])?;
    n += tx.execute("DELETE FROM notes WHERE deleted_at < ?1", [cutoff])?;
    for table in [
        "assessments",
        "questions",
        "rubrics",
        "documents",
        "standards_frameworks",
        "lesson_adaptations",
        "concept_maps",
        "substitute_packets",
        "portfolio_entries",
    ] {
        n += tx.execute(
            &format!("DELETE FROM {table} WHERE deleted_at < ?1"),
            [cutoff],
        )?;
    }
    if n > 0 {
        tidy_after_delete(&tx)?;
    }
    tx.commit()?;
    Ok(n)
}

/// How many top-level items `purge` would delete (to skip the safety backup when there are none).
pub fn count_older_than(conn: &Connection, cutoff: &str) -> AppResult<i64> {
    Ok(conn.query_row(
        "SELECT (SELECT count(*) FROM courses WHERE deleted_at < ?1)
              + (SELECT count(*) FROM curriculum_nodes WHERE deleted_at < ?1)
              + (SELECT count(*) FROM deadlines WHERE deleted_at < ?1)
              + (SELECT count(*) FROM calendar_events WHERE deleted_at < ?1)
              + (SELECT count(*) FROM holidays WHERE deleted_at < ?1)
              + (SELECT count(*) FROM resources WHERE deleted_at < ?1)
              + (SELECT count(*) FROM notes WHERE deleted_at < ?1)
              + (SELECT count(*) FROM questions WHERE deleted_at < ?1)
              + (SELECT count(*) FROM assessments WHERE deleted_at < ?1)
              + (SELECT count(*) FROM rubrics WHERE deleted_at < ?1)
              + (SELECT count(*) FROM documents WHERE deleted_at < ?1)
              + (SELECT count(*) FROM standards_frameworks WHERE deleted_at < ?1)
              + (SELECT count(*) FROM lesson_adaptations WHERE deleted_at < ?1)
              + (SELECT count(*) FROM concept_maps WHERE deleted_at < ?1)
              + (SELECT count(*) FROM substitute_packets WHERE deleted_at < ?1)
              + (SELECT count(*) FROM portfolio_entries WHERE deleted_at < ?1)",
        [cutoff],
        |r| r.get(0),
    )?)
}

pub fn expiry_cutoff() -> String {
    (chrono::Utc::now() - chrono::Duration::days(RETENTION_DAYS))
        .format("%Y-%m-%dT%H:%M:%S%.3fZ")
        .to_string()
}

/// Remove search rows and navigation entries that point at deleted rows.
fn tidy_after_delete(tx: &Transaction) -> AppResult<()> {
    search::prune(tx)?;
    // Tags nothing uses any more. Unused stored files are removed by library::remove_unused_files.
    tx.execute(
        "DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM resource_tags)",
        [],
    )?;
    for table in ["favorites", "recent_items"] {
        tx.execute(
            &format!(
                "DELETE FROM {table} WHERE (entity_type = 'course' AND entity_id NOT IN (SELECT id FROM courses))
                    OR (entity_type = 'lesson' AND entity_id NOT IN (SELECT id FROM lessons))"
            ),
            [],
        )?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::repo::{
        self,
        tests::{open_temp, sample},
    };

    fn live(conn: &Connection) -> (Vec<String>, Vec<String>, Vec<String>) {
        let d = repo::load_data(conn).unwrap();
        (
            d.courses.into_iter().map(|c| c.id).collect(),
            d.lessons.into_iter().map(|l| l.id).collect(),
            d.deadlines
                .into_iter()
                .map(|d| d.id)
                .chain(d.events.into_iter().map(|e| e.id))
                .collect(),
        )
    }
    fn pause() {
        std::thread::sleep(std::time::Duration::from_millis(5)); // distinct deleted_at stamps
    }

    #[test]
    fn a_trashed_unit_hides_its_content_and_comes_back_whole() {
        let (_d, mut conn) = open_temp();
        repo::import(&mut conn, &sample(), false).unwrap();
        move_to_trash(&mut conn, Kind::Unit, "u1").unwrap();
        let d = repo::load_data(&conn).unwrap();
        assert!(d.units.is_empty() && d.chapters.is_empty() && d.lessons.is_empty());
        let items = list(&conn).unwrap();
        assert_eq!(items.len(), 1, "only the unit is listed, not its contents");
        assert_eq!(
            (
                items[0].kind.as_str(),
                items[0].contains,
                items[0].course.as_deref()
            ),
            ("unit", 3, Some("BIO 1 Biology"))
        );

        restore(&mut conn, Kind::Unit, "u1").unwrap();
        assert_eq!(live(&conn).1, vec!["l1", "l2"]);
        assert!(list(&conn).unwrap().is_empty());
    }

    #[test]
    fn things_trashed_separately_stay_in_the_trash() {
        let (_d, mut conn) = open_temp();
        repo::import(&mut conn, &sample(), false).unwrap();
        move_to_trash(&mut conn, Kind::Lesson, "l2").unwrap();
        pause();
        move_to_trash(&mut conn, Kind::Unit, "u1").unwrap();
        assert_eq!(list(&conn).unwrap().len(), 2);
        restore(&mut conn, Kind::Unit, "u1").unwrap();
        assert_eq!(
            live(&conn).1,
            vec!["l1"],
            "l2 was trashed on its own earlier"
        );
    }

    #[test]
    fn restoring_a_lesson_brings_back_only_its_containers() {
        let (_d, mut conn) = open_temp();
        repo::import(&mut conn, &sample(), false).unwrap();
        move_to_trash(&mut conn, Kind::Lesson, "l1").unwrap();
        pause();
        move_to_trash(&mut conn, Kind::Unit, "u1").unwrap();
        restore(&mut conn, Kind::Lesson, "l1").unwrap();
        let d = repo::load_data(&conn).unwrap();
        assert_eq!(
            d.lessons.iter().map(|l| l.id.as_str()).collect::<Vec<_>>(),
            vec!["l1"]
        );
        assert_eq!(
            d.lessons[0].chapter_id.as_deref(),
            Some("ch1"),
            "back in its chapter, which is visible again"
        );
        assert_eq!((d.units.len(), d.chapters.len()), (1, 1));
    }

    #[test]
    fn a_trashed_course_hides_its_deadlines_and_classes() {
        let (_d, mut conn) = open_temp();
        repo::import(&mut conn, &sample(), false).unwrap();
        move_to_trash(&mut conn, Kind::Course, "c1").unwrap();
        let (courses, lessons, other) = live(&conn);
        assert_eq!(courses, vec!["cm"]);
        assert!(lessons.is_empty() && other.is_empty());
        assert_eq!(repo::counts(&conn).unwrap(), (1, 0));
        restore(&mut conn, Kind::Course, "c1").unwrap();
        assert_eq!(live(&conn).2, vec!["d1", "e1"]);
    }

    #[test]
    fn only_trashed_items_can_be_deleted_for_good() {
        let (_d, mut conn) = open_temp();
        repo::import(&mut conn, &sample(), false).unwrap();
        assert!(matches!(
            delete_forever(&mut conn, Kind::Deadline, "d1"),
            Err(AppError::NotFound(_))
        ));
        move_to_trash(&mut conn, Kind::Deadline, "d1").unwrap();
        delete_forever(&mut conn, Kind::Deadline, "d1").unwrap();
        let n: i64 = conn
            .query_row("SELECT count(*) FROM deadlines", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 0);
        assert!(matches!(
            move_to_trash(&mut conn, Kind::Lesson, "nope"),
            Err(AppError::NotFound(_))
        ));
        assert!(Kind::parse("year").is_err());
    }

    #[test]
    fn a_trashed_series_takes_its_moved_occurrences_and_comes_back_with_them() {
        let (_d, mut conn) = open_temp();
        let mut data = sample();
        let mut moved = repo::tests::event("e1-x", Some("c1"));
        moved.rrule = None;
        moved.series_id = Some("e1".into());
        moved.recurrence_date = Some("2026-09-07".into());
        data.events.push(moved);
        repo::import(&mut conn, &data, false).unwrap();

        move_to_trash(&mut conn, Kind::Event, "e1").unwrap();
        assert!(repo::load_data(&conn).unwrap().events.is_empty());
        let items = list(&conn).unwrap();
        assert_eq!(
            (items.len(), items[0].kind.as_str(), items[0].contains),
            (1, "event", 1),
            "the moved occurrence is listed inside its series"
        );
        restore(&mut conn, Kind::Event, "e1").unwrap();
        assert_eq!(repo::load_data(&conn).unwrap().events.len(), 2);

        // Trashing only the moved occurrence leaves the series alone.
        move_to_trash(&mut conn, Kind::Event, "e1-x").unwrap();
        let d = repo::load_data(&conn).unwrap();
        assert_eq!(
            d.events.iter().map(|e| e.id.as_str()).collect::<Vec<_>>(),
            vec!["e1"]
        );
    }

    #[test]
    fn holidays_go_through_the_trash() {
        let (_d, mut conn) = open_temp();
        repo::import(&mut conn, &sample(), false).unwrap();
        move_to_trash(&mut conn, Kind::Holiday, "h1").unwrap();
        assert!(repo::load_data(&conn).unwrap().holidays.is_empty());
        restore(&mut conn, Kind::Holiday, "h1").unwrap();
        assert_eq!(repo::load_data(&conn).unwrap().holidays.len(), 1);
        move_to_trash(&mut conn, Kind::Holiday, "h1").unwrap();
        assert_eq!(purge(&mut conn, None).unwrap(), 1);
    }

    #[test]
    fn purge_respects_the_cutoff_and_cleans_up() {
        let (_d, mut conn) = open_temp();
        repo::import(&mut conn, &sample(), false).unwrap();
        move_to_trash(&mut conn, Kind::Course, "c1").unwrap();
        move_to_trash(&mut conn, Kind::Course, "cm").unwrap();
        conn.execute(
            "UPDATE courses SET deleted_at = '2020-01-01T00:00:00.000Z' WHERE id = 'cm'",
            [],
        )
        .unwrap();
        assert_eq!(count_older_than(&conn, &expiry_cutoff()).unwrap(), 1);
        assert_eq!(purge(&mut conn, Some(&expiry_cutoff())).unwrap(), 1);
        let ids: Vec<String> = list(&conn).unwrap().into_iter().map(|i| i.id).collect();
        assert_eq!(ids, vec!["c1"]);
        purge(&mut conn, None).unwrap();
        let (courses, nodes, index): (i64, i64, i64) = conn
            .query_row(
                "SELECT (SELECT count(*) FROM courses), (SELECT count(*) FROM curriculum_nodes),
                        (SELECT count(*) FROM search_index WHERE entity_type <> 'resource')",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(
            (courses, nodes, index),
            (0, 0, 0),
            "cascade and search rows removed"
        );
        // Library resources outlive the course they were filed under.
        let course: Option<String> = conn
            .query_row("SELECT course_id FROM resources WHERE id = 'r1'", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(course, None);
        let fk: i64 = conn
            .query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(fk, 0);
    }
}
