//! Full-text search over courses, curriculum, lessons, deadlines, resources and notes (SQLite FTS5).
//!
//! The index holds one row per entity. Writes keep it current inside their own transaction
//! (`reindex`); bulk changes (import, restore, sample removal, start-up) call `rebuild`.
//! Trashed entities stay in the index and are filtered out at query time, so moving something
//! to the Trash and back needs no index work; purging removes the rows (`prune`).

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;

use crate::error::AppResult;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Course,
    Unit,
    Chapter,
    Lesson,
    Deadline,
    Resource,
    Note,
}

impl Kind {
    pub fn as_str(self) -> &'static str {
        match self {
            Kind::Course => "course",
            Kind::Unit => "unit",
            Kind::Chapter => "chapter",
            Kind::Lesson => "lesson",
            Kind::Deadline => "deadline",
            Kind::Resource => "resource",
            Kind::Note => "note",
        }
    }
}

/// What one entity contributes to the index, or None if it no longer exists.
fn document(
    conn: &Connection,
    kind: Kind,
    id: &str,
) -> AppResult<Option<(String, String, Option<String>)>> {
    let row = match kind {
        Kind::Course => conn
            .query_row(
                "SELECT trim(code || ' ' || name),
                        description || ' ' || COALESCE(textbook, '') || ' ' ||
                        COALESCE((SELECT group_concat(code || ' ' || text, ' ') FROM outcomes WHERE course_id = c.id), ''),
                        id
                 FROM courses c WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?,
        Kind::Unit | Kind::Chapter => conn
            .query_row(
                "SELECT title, COALESCE(summary, ''), course_id FROM curriculum_nodes WHERE id = ?1 AND kind = ?2",
                params![id, kind.as_str()],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?,
        Kind::Lesson => conn
            .query_row(
                "SELECT n.title,
                        COALESCE((SELECT group_concat(text, ' ') FROM lesson_objectives WHERE lesson_id = n.id), '') || ' ' ||
                        COALESCE((SELECT group_concat(content_text, ' ') FROM lesson_sections WHERE lesson_id = n.id), '') || ' ' ||
                        COALESCE((SELECT group_concat(title || ' ' || COALESCE(notes, ''), ' ') FROM lesson_components WHERE lesson_id = n.id), '') || ' ' ||
                        COALESCE(l.teacher_notes, ''),
                        n.course_id
                 FROM curriculum_nodes n JOIN lessons l ON l.id = n.id WHERE n.id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?,
        Kind::Deadline => conn
            .query_row(
                "SELECT title, kind, course_id FROM deadlines WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?,
        // Title, then notes, authors, journal, tags and up to ~300k characters of the file's text.
        Kind::Resource => conn
            .query_row(
                "SELECT r.title,
                        r.notes || ' ' || COALESCE(r.original_name, '') || ' ' || COALESCE(r.doi, '') || ' ' ||
                        COALESCE((SELECT group_concat(COALESCE(json_extract(a.value, '$.given'), '') || ' ' ||
                                    COALESCE(json_extract(a.value, '$.family'), json_extract(a.value, '$.literal'), ''), ' ')
                                  FROM json_each(r.csl_json, '$.author') a), '') || ' ' ||
                        COALESCE(json_extract(r.csl_json, '$.\"container-title\"'), '') || ' ' ||
                        COALESCE(json_extract(r.csl_json, '$.publisher'), '') || ' ' ||
                        COALESCE((SELECT group_concat(t.name, ' ') FROM resource_tags rt JOIN tags t ON t.id = rt.tag_id
                                  WHERE rt.resource_id = r.id), '') || ' ' ||
                        COALESCE(substr(b.text_content, 1, 300000), ''),
                        r.course_id
                 FROM resources r LEFT JOIN file_blobs b ON b.sha256 = r.blob_sha256 WHERE r.id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?,
        // An untitled note is shown by the start of its text.
        Kind::Note => conn
            .query_row(
                "SELECT CASE WHEN trim(title) = '' THEN substr(trim(body), 1, 60) ELSE title END, body, NULL
                 FROM notes WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?,
    };
    Ok(row)
}

/// Refresh one entity's index row (removes it if the entity is gone).
pub fn reindex(conn: &Connection, kind: Kind, id: &str) -> AppResult<()> {
    conn.execute(
        "DELETE FROM search_index WHERE entity_type = ?1 AND entity_id = ?2",
        params![kind.as_str(), id],
    )?;
    if let Some((title, body, course_id)) = document(conn, kind, id)? {
        conn.execute(
            "INSERT INTO search_index (title, body, entity_type, entity_id, course_id) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![title, body.split_whitespace().collect::<Vec<_>>().join(" "), kind.as_str(), id, course_id],
        )?;
    }
    Ok(())
}

/// Rebuild the whole index (a few milliseconds for a teacher's workspace).
pub fn rebuild(conn: &Connection) -> AppResult<usize> {
    conn.execute("DELETE FROM search_index", [])?;
    let mut n = 0;
    let sources: [(Kind, &str); 7] = [
        (Kind::Course, "SELECT id FROM courses"),
        (
            Kind::Unit,
            "SELECT id FROM curriculum_nodes WHERE kind = 'unit'",
        ),
        (
            Kind::Chapter,
            "SELECT id FROM curriculum_nodes WHERE kind = 'chapter'",
        ),
        (Kind::Lesson, "SELECT id FROM lessons"),
        (Kind::Deadline, "SELECT id FROM deadlines"),
        (Kind::Resource, "SELECT id FROM resources"),
        (Kind::Note, "SELECT id FROM notes"),
    ];
    for (kind, sql) in sources {
        let ids = conn
            .prepare(sql)?
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        for id in ids {
            reindex(conn, kind, &id)?;
            n += 1;
        }
    }
    Ok(n)
}

/// Drop index rows whose entity was permanently deleted.
pub fn prune(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(
        "DELETE FROM search_index WHERE
           (entity_type = 'course' AND entity_id NOT IN (SELECT id FROM courses)) OR
           (entity_type IN ('unit','chapter','lesson') AND entity_id NOT IN (SELECT id FROM curriculum_nodes)) OR
           (entity_type = 'deadline' AND entity_id NOT IN (SELECT id FROM deadlines)) OR
           (entity_type = 'resource' AND entity_id NOT IN (SELECT id FROM resources)) OR
           (entity_type = 'note' AND entity_id NOT IN (SELECT id FROM notes));",
    )?;
    Ok(())
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    pub kind: String,
    pub id: String,
    pub course_id: Option<String>,
    pub title: String,
    /// Matching text with matches wrapped in \u{2} … \u{3} (rendered as highlights by the UI).
    pub snippet: String,
}

/// Turn what the teacher typed into a safe FTS5 query: every word must match, as a prefix.
/// Quotes and operators are never passed through, so no input can produce a syntax error.
pub fn to_fts_query(input: &str) -> Option<String> {
    let terms: Vec<String> = input
        .split(|c: char| !c.is_alphanumeric())
        .filter(|t| !t.is_empty())
        .take(8)
        .map(|t| format!("\"{t}\"*"))
        .collect();
    (!terms.is_empty()).then(|| terms.join(" "))
}

pub fn search(conn: &Connection, input: &str, limit: usize) -> AppResult<Vec<Hit>> {
    let Some(query) = to_fts_query(input) else {
        return Ok(Vec::new());
    };
    let mut stmt = conn.prepare(
        "SELECT s.entity_type, s.entity_id, s.course_id, s.title,
                snippet(search_index, 1, char(2), char(3), '…', 12)
         FROM search_index s
         LEFT JOIN courses c ON c.id = s.course_id
         LEFT JOIN curriculum_nodes n ON n.id = s.entity_id AND s.entity_type IN ('unit','chapter','lesson')
         LEFT JOIN deadlines d ON d.id = s.entity_id AND s.entity_type = 'deadline'
         LEFT JOIN resources r ON r.id = s.entity_id AND s.entity_type = 'resource'
         LEFT JOIN notes nt ON nt.id = s.entity_id AND s.entity_type = 'note'
         WHERE search_index MATCH ?1
           AND (s.course_id IS NULL OR c.deleted_at IS NULL OR s.entity_type = 'resource')
           AND n.deleted_at IS NULL AND d.deleted_at IS NULL AND r.deleted_at IS NULL AND nt.deleted_at IS NULL
         ORDER BY bm25(search_index, 4.0, 1.0)
         LIMIT ?2",
    )?;
    let hits = stmt
        .query_map(params![query, limit as i64], |r| {
            Ok(Hit {
                kind: r.get(0)?,
                id: r.get(1)?,
                course_id: r.get(2)?,
                title: r.get(3)?,
                snippet: r.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(hits)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn queries_are_sanitised() {
        assert_eq!(to_fts_query("  "), None);
        assert_eq!(
            to_fts_query("krebs cyc"),
            Some("\"krebs\"* \"cyc\"*".into())
        );
        // Operators, quotes and column filters are treated as plain text.
        assert_eq!(
            to_fts_query("title:\"x\" OR NEAR(y)"),
            Some("\"title\"* \"x\"* \"OR\"* \"NEAR\"* \"y\"*".into())
        );
        assert_eq!(to_fts_query("célula"), Some("\"célula\"*".into()));
    }
}

#[cfg(test)]
mod db_tests {
    use super::*;
    use crate::models::Op;
    use crate::repo::{
        self,
        tests::{open_temp, sample},
    };
    use crate::trash;

    fn ids(conn: &Connection, q: &str) -> Vec<String> {
        search(conn, q, 20)
            .unwrap()
            .into_iter()
            .map(|h| format!("{}:{}", h.kind, h.id))
            .collect()
    }

    #[test]
    fn finds_titles_prefixes_and_lesson_content() {
        let (_d, mut conn) = open_temp();
        repo::import(&mut conn, &sample(), false).unwrap();
        assert_eq!(ids(&conn, "membr"), vec!["chapter:ch1"]);
        // Objective text ("Describe") and timeline titles ("Warm-up") are searchable.
        let hits = search(&conn, "describ", 20).unwrap();
        assert!(hits.iter().any(|h| h.id == "l1"));
        assert!(
            hits[0].snippet.contains('\u{2}'),
            "the match is marked for highlighting"
        );
        assert!(ids(&conn, "warm").contains(&"lesson:l2".to_string()));
        assert!(ids(&conn, "\"unterminated OR").is_empty());
    }

    #[test]
    fn saving_updates_the_index_and_the_trash_hides_results() {
        let (_d, mut conn) = open_temp();
        repo::import(&mut conn, &sample(), false).unwrap();
        let mut l = repo::load_data(&conn)
            .unwrap()
            .lessons
            .into_iter()
            .find(|l| l.id == "l2")
            .unwrap();
        l.title = "Photosynthèse".into();
        repo::apply_ops(&mut conn, &[Op::UpsertLesson { lesson: l }]).unwrap();
        assert_eq!(
            ids(&conn, "photosynthese"),
            vec!["lesson:l2"],
            "accents do not matter"
        );
        trash::move_to_trash(&mut conn, trash::Kind::Unit, "u1").unwrap();
        assert!(ids(&conn, "photosynthese").is_empty());
        trash::restore(&mut conn, trash::Kind::Unit, "u1").unwrap();
        assert_eq!(ids(&conn, "photosynthese"), vec!["lesson:l2"]);
        trash::move_to_trash(&mut conn, trash::Kind::Course, "c1").unwrap();
        assert!(
            ids(&conn, "photosynthese").is_empty(),
            "content of a trashed course is hidden"
        );
    }

    /// Milestone 1 databases (schema v2) keep all their content and become searchable.
    #[test]
    fn milestone_1_data_survives_the_upgrade() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("t.db");
        {
            let c = crate::db::tests::database_at_version(&path, 2);
            c.execute_batch(
                "INSERT INTO courses (id, code, name) VALUES ('c1', 'BIO 201', 'Cell Biology');
                 INSERT INTO curriculum_nodes (id, course_id, kind, title) VALUES ('u1', 'c1', 'unit', 'Energy');
                 INSERT INTO curriculum_nodes (id, course_id, parent_id, kind, title) VALUES ('l1', 'c1', 'u1', 'lesson', 'The Krebs Cycle');
                 INSERT INTO lessons (id) VALUES ('l1');
                 INSERT INTO deadlines (id, course_id, title, kind, due_at) VALUES ('d1', 'c1', 'Quiz', 'exam', '2027-01-10');
                 INSERT INTO drafts (key, entity_type, entity_id, label, payload_json) VALUES ('lesson:l1', 'lesson', 'l1', 'Lesson', '{}');",
            )
            .unwrap();
        }
        let (conn, report) = crate::db::open(&path, |_, _| Ok(())).unwrap();
        assert_eq!(report.migrated_from, Some(2));
        let d = repo::load_data(&conn).unwrap();
        assert_eq!(
            (
                d.courses.len(),
                d.units.len(),
                d.lessons.len(),
                d.deadlines.len()
            ),
            (1, 1, 1, 1)
        );
        assert_eq!(
            repo::load_drafts(&conn).unwrap().len(),
            1,
            "pending recovery survives too"
        );
        rebuild(&conn).unwrap(); // done at start-up
        assert_eq!(ids(&conn, "krebs"), vec!["lesson:l1"]);
    }
}
