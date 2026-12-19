//! Reading and writing the teaching workspace. All writes go through a transaction.

use std::collections::{BTreeMap, HashMap};

use rusqlite::{Connection, OptionalExtension, Transaction, params};

use crate::db::now;
use crate::error::{AppResult, invalid};
use crate::models::*;
use crate::search;
use crate::workspace;

// ───────────────────────────── reading ─────────────────────────────

pub fn load_snapshot(conn: &Connection, health: Health) -> AppResult<Snapshot> {
    Ok(Snapshot {
        data: load_data(conn)?,
        settings: load_settings(conn)?,
        modules: load_modules(conn)?,
        favorites: load_favorites(conn)?,
        recent: load_recent(conn)?,
        initialized: get_meta(conn, "workspace_initialized")?.is_some(),
        has_sample_data: has_sample_data(conn)?,
        drafts: load_drafts(conn)?,
        health,
    })
}

pub fn load_drafts(conn: &Connection) -> AppResult<Vec<Draft>> {
    let rows = conn
        .prepare("SELECT key, label, payload_json, updated_at FROM drafts ORDER BY updated_at")?
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    rows.into_iter()
        .map(|(key, label, payload, updated_at)| {
            Ok(Draft {
                key,
                label,
                payload: serde_json::from_str(&payload)?,
                updated_at,
            })
        })
        .collect()
}

/// Journal unsaved changes (one row per entity, newest wins). Cheap: one small row each.
pub fn save_drafts(conn: &mut Connection, drafts: &[Draft]) -> AppResult<()> {
    write_tx(conn, |tx| {
        let ts = now();
        for d in drafts {
            let Some((entity_type, entity_id)) = d.key.split_once(':') else {
                return invalid(format!("invalid draft key {}", d.key));
            };
            tx.execute(
                "INSERT INTO drafts (key, entity_type, entity_id, label, payload_json, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT(key) DO UPDATE SET label = excluded.label, payload_json = excluded.payload_json,
                   updated_at = excluded.updated_at",
                params![d.key, entity_type, entity_id, d.label, serde_json::to_string(&d.payload)?, ts],
            )?;
        }
        Ok(())
    })
}

pub fn clear_drafts(conn: &Connection) -> AppResult<usize> {
    Ok(conn.execute("DELETE FROM drafts", [])?)
}

pub fn load_data(conn: &Connection) -> AppResult<WorkspaceData> {
    let years = conn
        .prepare("SELECT id, name, start_date, end_date FROM academic_years WHERE archived_at IS NULL ORDER BY start_date, id")?
        .query_map([], |r| Ok(AcademicYear { id: r.get(0)?, name: r.get(1)?, start_date: r.get(2)?, end_date: r.get(3)? }))?
        .collect::<Result<Vec<_>, _>>()?;

    let terms = conn
        .prepare("SELECT id, academic_year_id, name, start_date, end_date FROM terms ORDER BY position, start_date, id")?
        .query_map([], |r| {
            Ok(Term { id: r.get(0)?, year_id: r.get(1)?, name: r.get(2)?, start_date: r.get(3)?, end_date: r.get(4)? })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut outcomes: HashMap<String, Vec<Outcome>> = HashMap::new();
    for row in conn
        .prepare("SELECT course_id, id, code, text FROM outcomes WHERE course_id IS NOT NULL ORDER BY course_id, position, id")?
        .query_map([], |r| Ok((r.get::<_, String>(0)?, Outcome { id: r.get(1)?, code: r.get(2)?, text: r.get(3)? })))?
    {
        let (course_id, o) = row?;
        outcomes.entry(course_id).or_default().push(o);
    }

    let courses = conn
        .prepare(
            "SELECT id, code, name, description, term_id, level, credits, class_size, meeting_pattern, session_minutes,
                    color, is_master, archived_at IS NOT NULL, textbook, room, updated_at
             FROM courses WHERE deleted_at IS NULL ORDER BY position, created_at, id",
        )?
        .query_map([], |r| {
            Ok(Course {
                id: r.get(0)?,
                code: r.get(1)?,
                name: r.get(2)?,
                description: r.get(3)?,
                term_id: r.get(4)?,
                level: r.get(5)?,
                credits: r.get(6)?,
                class_size: r.get(7)?,
                meeting_pattern: r.get(8)?,
                session_minutes: r.get(9)?,
                color: r.get(10)?,
                is_master: r.get(11)?,
                archived: r.get(12)?,
                textbook: r.get(13)?,
                room: r.get(14)?,
                outcomes: Vec::new(),
                updated_at: r.get(15)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?
        .into_iter()
        .map(|mut c| {
            c.outcomes = outcomes.remove(&c.id).unwrap_or_default();
            c
        })
        .collect();

    let units = conn
        .prepare(
            "SELECT n.id, n.course_id, n.title, n.position FROM curriculum_nodes n
             JOIN courses c ON c.id = n.course_id AND c.deleted_at IS NULL
             WHERE n.kind = 'unit' AND n.deleted_at IS NULL ORDER BY n.course_id, n.position, n.created_at",
        )?
        .query_map([], |r| Ok(Unit { id: r.get(0)?, course_id: r.get(1)?, title: r.get(2)?, position: r.get(3)? }))?
        .collect::<Result<Vec<_>, _>>()?;

    let chapters = conn
        .prepare(
            "SELECT n.id, n.parent_id, n.title, n.position FROM curriculum_nodes n
             JOIN courses c ON c.id = n.course_id AND c.deleted_at IS NULL
             WHERE n.kind = 'chapter' AND n.deleted_at IS NULL AND n.parent_id IS NOT NULL
             ORDER BY n.parent_id, n.position, n.created_at",
        )?
        .query_map([], |r| {
            Ok(Chapter {
                id: r.get(0)?,
                unit_id: r.get(1)?,
                title: r.get(2)?,
                position: r.get(3)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let lessons = load_lessons(conn)?;

    let events = load_events(conn)?;
    let holidays = conn
        .prepare(
            "SELECT id, title, start_date, end_date, kind, ics_uid FROM holidays
             WHERE deleted_at IS NULL ORDER BY start_date, id",
        )?
        .query_map([], |r| {
            Ok(Holiday {
                id: r.get(0)?,
                title: r.get(1)?,
                start_date: r.get(2)?,
                end_date: r.get(3)?,
                kind: r.get(4)?,
                ics_uid: r.get(5)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let deadlines = conn
        .prepare(
            "SELECT d.id, d.course_id, d.title, d.kind, d.due_at, d.done_at IS NOT NULL
             FROM deadlines d LEFT JOIN courses c ON c.id = d.course_id
             WHERE d.deleted_at IS NULL AND (d.course_id IS NULL OR c.deleted_at IS NULL)
             ORDER BY d.due_at, d.id",
        )?
        .query_map([], |r| {
            Ok(Deadline {
                id: r.get(0)?,
                course_id: r.get(1)?,
                title: r.get(2)?,
                kind: r.get(3)?,
                due: r.get(4)?,
                done: r.get(5)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    Ok(WorkspaceData {
        years,
        terms,
        courses,
        units,
        chapters,
        lessons,
        events,
        holidays,
        deadlines,
        resources: load_resources(conn)?,
        collections: load_collections(conn)?,
        templates: workspace::load_templates(conn)?,
        notes: workspace::load_notes(conn)?,
        todos: workspace::load_todos(conn)?,
    })
}

/// Live resources (not trashed) with their file, tags and collections.
pub fn load_resources(conn: &Connection) -> AppResult<Vec<Resource>> {
    let mut tags: HashMap<String, Vec<String>> = HashMap::new();
    for row in conn
        .prepare("SELECT rt.resource_id, t.name FROM resource_tags rt JOIN tags t ON t.id = rt.tag_id ORDER BY t.name COLLATE NOCASE")?
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
    {
        let (id, name) = row?;
        tags.entry(id).or_default().push(name);
    }
    let mut collections: HashMap<String, Vec<String>> = HashMap::new();
    for row in conn
        .prepare("SELECT resource_id, collection_id FROM collection_items ORDER BY collection_id")?
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
    {
        let (id, col) = row?;
        collections.entry(id).or_default().push(col);
    }
    let rows = conn
        .prepare(
            "SELECT r.id, r.title, r.kind, r.course_id, r.blob_sha256, b.size_bytes, b.ext, b.mime, b.text_status,
                    r.original_name, r.url, r.doi, r.csl_json, r.notes, r.created_at, r.updated_at
             FROM resources r LEFT JOIN file_blobs b ON b.sha256 = r.blob_sha256
             WHERE r.deleted_at IS NULL ORDER BY r.created_at DESC, r.id",
        )?
        .query_map([], |r| {
            let sha: Option<String> = r.get(4)?;
            let csl: Option<String> = r.get(12)?;
            Ok((
                Resource {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    kind: r.get(2)?,
                    course_id: r.get(3)?,
                    blob: match sha {
                        Some(sha256) => Some(BlobInfo {
                            sha256,
                            size_bytes: r.get(5)?,
                            ext: r.get(6)?,
                            mime: r.get(7)?,
                            text_status: r.get(8)?,
                        }),
                        None => None,
                    },
                    original_name: r.get(9)?,
                    url: r.get(10)?,
                    doi: r.get(11)?,
                    citation: None,
                    notes: r.get(13)?,
                    tags: Vec::new(),
                    collection_ids: Vec::new(),
                    created_at: r.get(14)?,
                    updated_at: r.get(15)?,
                },
                csl,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    rows.into_iter()
        .map(|(mut res, csl)| {
            res.citation = csl.map(|c| serde_json::from_str(&c)).transpose()?;
            res.tags = tags.remove(&res.id).unwrap_or_default();
            res.collection_ids = collections.remove(&res.id).unwrap_or_default();
            Ok(res)
        })
        .collect()
}

fn load_collections(conn: &Connection) -> AppResult<Vec<Collection>> {
    Ok(conn
        .prepare(
            "SELECT id, name, position FROM collections ORDER BY position, name COLLATE NOCASE",
        )?
        .query_map([], |r| {
            Ok(Collection {
                id: r.get(0)?,
                name: r.get(1)?,
                position: r.get(2)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?)
}

/// Live events: not trashed, of a live course (or none), and not part of a trashed series.
fn load_events(conn: &Connection) -> AppResult<Vec<CalendarEvent>> {
    let mut stmt = conn.prepare(
        "SELECT e.id, e.course_id, e.title, e.kind, e.start_date, e.end_date, e.start_time, e.end_time,
                e.rrule, e.exdates, e.skip_holidays, e.location, e.notes, e.series_id, e.recurrence_date,
                e.ics_uid, e.updated_at
         FROM calendar_events e
         LEFT JOIN courses c ON c.id = e.course_id
         LEFT JOIN calendar_events s ON s.id = e.series_id
         WHERE e.deleted_at IS NULL AND (e.course_id IS NULL OR c.deleted_at IS NULL)
           AND (e.series_id IS NULL OR s.deleted_at IS NULL)
         ORDER BY e.start_date, e.start_time, e.id",
    )?;
    let rows = stmt.query_map([], |r| {
        let exdates: String = r.get(9)?;
        Ok(CalendarEvent {
            id: r.get(0)?,
            course_id: r.get(1)?,
            title: r.get(2)?,
            kind: r.get(3)?,
            start_date: r.get(4)?,
            end_date: r.get(5)?,
            start_time: r.get(6)?,
            end_time: r.get(7)?,
            rrule: r.get(8)?,
            exdates: serde_json::from_str(&exdates).unwrap_or_default(),
            skip_holidays: r.get(10)?,
            location: r.get(11)?,
            notes: r.get(12)?,
            series_id: r.get(13)?,
            recurrence_date: r.get(14)?,
            ics_uid: r.get(15)?,
            updated_at: r.get(16)?,
        })
    })?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

fn load_lessons(conn: &Connection) -> AppResult<Vec<Lesson>> {
    // Links to trashed resources are kept (restoring the resource brings them back); the UI
    // shows only resources it knows.
    let mut refs: HashMap<String, Vec<LessonResource>> = HashMap::new();
    for row in conn
        .prepare("SELECT lesson_id, resource_id, locator FROM lesson_resources ORDER BY lesson_id, position")?
        .query_map([], |r| {
            Ok((r.get::<_, String>(0)?, LessonResource { resource_id: r.get(1)?, locator: r.get(2)? }))
        })?
    {
        let (lesson_id, lr) = row?;
        refs.entry(lesson_id).or_default().push(lr);
    }
    let mut objectives: HashMap<String, Vec<Objective>> = HashMap::new();
    for row in conn
        .prepare("SELECT lesson_id, id, text, bloom_level, outcome_id, origin FROM lesson_objectives ORDER BY lesson_id, position, id")?
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                Objective {
                    id: r.get(1)?,
                    text: r.get(2)?,
                    bloom: r.get(3)?,
                    outcome_id: r.get(4)?,
                    origin: r.get::<_, String>(5).map(|o| (o != "human").then_some(o))?,
                },
            ))
        })?
    {
        let (lesson_id, o) = row?;
        objectives.entry(lesson_id).or_default().push(o);
    }

    let mut components: HashMap<String, Vec<LessonComponent>> = HashMap::new();
    for row in conn
        .prepare("SELECT lesson_id, id, kind, title, minutes FROM lesson_components ORDER BY lesson_id, position, id")?
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                LessonComponent { id: r.get(1)?, kind: r.get(2)?, title: r.get(3)?, minutes: r.get(4)? },
            ))
        })?
    {
        let (lesson_id, c) = row?;
        components.entry(lesson_id).or_default().push(c);
    }

    let mut sections: HashMap<String, LessonSections> = HashMap::new();
    let mut section_origins: HashMap<String, std::collections::BTreeMap<String, String>> =
        HashMap::new();
    for row in conn
        .prepare(
            "SELECT lesson_id, kind, content_text, origin FROM lesson_sections WHERE kind <> 'custom'",
        )?
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
            ))
        })?
    {
        let (lesson_id, kind, text, origin) = row?;
        if origin != "human" {
            section_origins.entry(lesson_id.clone()).or_default().insert(kind.clone(), origin);
        }
        sections.entry(lesson_id).or_default().set(&kind, text);
    }

    let lessons = conn
        .prepare(
            "SELECT n.id, n.course_id, n.parent_id, p.kind, p.parent_id, n.title, l.planned_date, l.planned_minutes,
                    l.status, l.updated_at
             FROM lessons l
             JOIN curriculum_nodes n ON n.id = l.id
             JOIN courses c ON c.id = n.course_id AND c.deleted_at IS NULL
             LEFT JOIN curriculum_nodes p ON p.id = n.parent_id
             WHERE n.deleted_at IS NULL
             ORDER BY n.course_id, n.position, n.created_at, n.id",
        )?
        .query_map([], |r| {
            let parent: Option<String> = r.get(2)?;
            let parent_kind: Option<String> = r.get(3)?;
            let grandparent: Option<String> = r.get(4)?;
            let (unit_id, chapter_id) = match parent_kind.as_deref() {
                Some("unit") => (parent, None),
                Some("chapter") => (grandparent, parent),
                _ => (None, None),
            };
            Ok(Lesson {
                id: r.get(0)?,
                course_id: r.get(1)?,
                unit_id,
                chapter_id,
                title: r.get(5)?,
                date: r.get(6)?,
                duration_minutes: r.get(7)?,
                status: r.get(8)?,
                objectives: Vec::new(),
                components: Vec::new(),
                sections: LessonSections::default(),
                section_origins: Default::default(),
                resources: Vec::new(),
                updated_at: r.get(9)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?
        .into_iter()
        .map(|mut l| {
            l.objectives = objectives.remove(&l.id).unwrap_or_default();
            l.components = components.remove(&l.id).unwrap_or_default();
            l.sections = sections.remove(&l.id).unwrap_or_default();
            l.section_origins = section_origins.remove(&l.id).unwrap_or_default();
            l.resources = refs.remove(&l.id).unwrap_or_default();
            l
        })
        .collect();
    Ok(lessons)
}

fn load_settings(conn: &Connection) -> AppResult<BTreeMap<String, serde_json::Value>> {
    let mut map = BTreeMap::new();
    for row in conn
        .prepare("SELECT key, value_json FROM settings")?
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
    {
        let (k, v) = row?;
        map.insert(k, serde_json::from_str(&v)?);
    }
    Ok(map)
}

pub fn get_setting(conn: &Connection, key: &str) -> AppResult<Option<serde_json::Value>> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value_json FROM settings WHERE key = ?1",
            [key],
            |r| r.get(0),
        )
        .optional()?;
    Ok(match raw {
        Some(s) => Some(serde_json::from_str(&s)?),
        None => None,
    })
}

fn load_modules(conn: &Connection) -> AppResult<Vec<ModuleState>> {
    Ok(conn
        .prepare("SELECT module_id, enabled, COALESCE(sidebar_position, 0) FROM module_state ORDER BY 3, module_id")?
        .query_map([], |r| Ok(ModuleState { id: r.get(0)?, enabled: r.get(1)?, position: r.get(2)? }))?
        .collect::<Result<Vec<_>, _>>()?)
}

fn load_favorites(conn: &Connection) -> AppResult<Vec<Favorite>> {
    Ok(conn
        .prepare("SELECT entity_type, entity_id, title, color FROM favorites ORDER BY position, created_at")?
        .query_map([], |r| Ok(Favorite { kind: r.get(0)?, id: r.get(1)?, title: r.get(2)?, color: r.get(3)? }))?
        .collect::<Result<Vec<_>, _>>()?)
}

fn load_recent(conn: &Connection) -> AppResult<Vec<RecentItem>> {
    let rows = conn
        .prepare("SELECT entity_type, entity_id, title, color, opened_at FROM recent_items ORDER BY opened_at DESC")?
        .query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, Option<String>>(3)?, r.get::<_, String>(4)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows
        .into_iter()
        .map(|(kind, id, title, color, opened)| RecentItem {
            kind,
            id,
            title,
            color,
            at: chrono::DateTime::parse_from_rfc3339(&opened)
                .map(|d| d.timestamp_millis())
                .unwrap_or(0),
        })
        .collect())
}

pub fn get_meta(conn: &Connection, key: &str) -> AppResult<Option<String>> {
    Ok(conn
        .query_row("SELECT value FROM app_meta WHERE key = ?1", [key], |r| {
            r.get(0)
        })
        .optional()?)
}

pub fn set_meta(conn: &Connection, key: &str, value: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO app_meta (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

pub fn delete_meta(conn: &Connection, key: &str) -> AppResult<()> {
    conn.execute("DELETE FROM app_meta WHERE key = ?1", [key])?;
    Ok(())
}

pub fn has_sample_data(conn: &Connection) -> AppResult<bool> {
    Ok(conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM courses WHERE is_sample = 1)
             OR EXISTS (SELECT 1 FROM academic_years WHERE is_sample = 1)
             OR EXISTS (SELECT 1 FROM terms WHERE is_sample = 1)
             OR EXISTS (SELECT 1 FROM calendar_events WHERE is_sample = 1)
             OR EXISTS (SELECT 1 FROM holidays WHERE is_sample = 1)
             OR EXISTS (SELECT 1 FROM deadlines WHERE is_sample = 1)
             OR EXISTS (SELECT 1 FROM resources WHERE is_sample = 1)
             OR EXISTS (SELECT 1 FROM notes WHERE is_sample = 1)
             OR EXISTS (SELECT 1 FROM todos WHERE is_sample = 1)
             OR EXISTS (SELECT 1 FROM documents WHERE is_sample = 1)
             OR EXISTS (SELECT 1 FROM standards_frameworks WHERE is_sample = 1)
             OR EXISTS (SELECT 1 FROM lesson_adaptations WHERE is_sample = 1)
             OR EXISTS (SELECT 1 FROM concept_maps WHERE is_sample = 1)
             OR EXISTS (SELECT 1 FROM substitute_packets WHERE is_sample = 1)
             OR EXISTS (SELECT 1 FROM portfolio_entries WHERE is_sample = 1)",
        [],
        |r| r.get(0),
    )?)
}

/// (courses, lessons) — used in backup sidecars and the restore preview.
pub fn counts(conn: &Connection) -> AppResult<(i64, i64)> {
    Ok(conn.query_row(
        "SELECT (SELECT count(*) FROM courses WHERE deleted_at IS NULL),
                (SELECT count(*) FROM curriculum_nodes n JOIN courses c ON c.id = n.course_id
                  WHERE n.kind = 'lesson' AND n.deleted_at IS NULL AND c.deleted_at IS NULL)",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?)
}

// ───────────────────────────── writing ─────────────────────────────

/// Run `f` in an IMMEDIATE transaction with foreign keys checked at commit, so a batch may
/// create a parent after its children.
fn write_tx<T>(
    conn: &mut Connection,
    f: impl FnOnce(&Transaction) -> AppResult<T>,
) -> AppResult<T> {
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    tx.execute_batch("PRAGMA defer_foreign_keys = ON")?;
    let out = f(&tx)?;
    tx.commit()?;
    Ok(out)
}

pub fn apply_ops(conn: &mut Connection, ops: &[Op]) -> AppResult<()> {
    write_tx(conn, |tx| {
        for op in ops {
            match op {
                Op::UpsertYear { year } => save_year(tx, year)?,
                Op::UpsertTerm { term } => save_term(tx, term)?,
                Op::UpsertCourse { course } => upsert_course(tx, course)?,
                Op::UpsertUnit { unit } => upsert_unit(tx, unit)?,
                Op::UpsertChapter { chapter } => upsert_chapter(tx, chapter)?,
                Op::UpsertLesson { lesson } => upsert_lesson(tx, lesson)?,
                Op::UpsertDeadline { deadline } => upsert_deadline(tx, deadline)?,
                Op::UpsertEvent { event } => upsert_event(tx, event)?,
                Op::UpsertHoliday { holiday } => upsert_holiday(tx, holiday)?,
                Op::UpsertResource { resource } => upsert_resource(tx, resource)?,
                Op::UpsertCollection { collection } => upsert_collection(tx, collection)?,
                Op::DeleteCollection { id } => {
                    tx.execute("DELETE FROM collections WHERE id = ?1", [id])?;
                }
                Op::UpsertTemplate { template } => workspace::upsert_template(tx, template)?,
                Op::DeleteTemplate { id } => {
                    tx.execute("DELETE FROM lesson_templates WHERE id = ?1", [id])?;
                }
                Op::UpsertNote { note } => workspace::upsert_note(tx, note)?,
                Op::UpsertTodo { todo } => workspace::upsert_todo(tx, todo)?,
                Op::DeleteTodo { id } => {
                    tx.execute("DELETE FROM todos WHERE id = ?1", [id])?;
                }
            }
            if let Some((kind, id)) = op.search_target() {
                search::reindex(tx, kind, id)?;
            }
            // Saved: its crash-recovery draft is no longer needed (same transaction).
            tx.execute("DELETE FROM drafts WHERE key = ?1", [op.key()])?;
        }
        Ok(())
    })
}

fn exists(tx: &Transaction, table: &str, id: &str) -> AppResult<bool> {
    let sql = format!("SELECT EXISTS (SELECT 1 FROM {table} WHERE id = ?1)");
    Ok(tx.query_row(&sql, [id], |r| r.get(0))?)
}

/// Refuse to move a child row (objective, component, outcome) from one parent to another by id reuse.
fn ensure_owner(
    tx: &Transaction,
    table: &str,
    owner_col: &str,
    id: &str,
    owner: &str,
) -> AppResult<()> {
    let sql = format!("SELECT {owner_col} FROM {table} WHERE id = ?1");
    let current: Option<Option<String>> = tx.query_row(&sql, [id], |r| r.get(0)).optional()?;
    match current {
        Some(Some(cur)) if cur != owner => {
            invalid(format!("{table} {id} already belongs to {cur}"))
        }
        _ => Ok(()),
    }
}

fn node_kind(tx: &Transaction, id: &str) -> AppResult<Option<(String, String, Option<String>)>> {
    Ok(tx
        .query_row(
            "SELECT kind, course_id, parent_id FROM curriculum_nodes WHERE id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?)
}

fn ensure_node_kind(tx: &Transaction, id: &str, kind: &str) -> AppResult<()> {
    if let Some((existing, _, _)) = node_kind(tx, id)?
        && existing != kind
    {
        return invalid(format!("{id} is a {existing}, not a {kind}"));
    }
    Ok(())
}

fn next_position(tx: &Transaction, course_id: &str, parent_id: Option<&str>) -> AppResult<i64> {
    Ok(tx.query_row(
        "SELECT COALESCE(MAX(position) + 1, 0) FROM curriculum_nodes WHERE course_id = ?1 AND parent_id IS ?2",
        params![course_id, parent_id],
        |r| r.get(0),
    )?)
}

pub fn upsert_year(tx: &Transaction, y: &AcademicYear) -> AppResult<()> {
    tx.execute(
        "INSERT INTO academic_years (id, name, start_date, end_date, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, start_date = excluded.start_date,
           end_date = excluded.end_date, updated_at = excluded.updated_at",
        params![y.id, y.name, y.start_date, y.end_date, now()],
    )?;
    Ok(())
}

pub fn upsert_term(tx: &Transaction, t: &Term, position: i64) -> AppResult<()> {
    tx.execute(
        "INSERT INTO terms (id, academic_year_id, name, start_date, end_date, position, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(id) DO UPDATE SET academic_year_id = excluded.academic_year_id, name = excluded.name,
           start_date = excluded.start_date, end_date = excluded.end_date, updated_at = excluded.updated_at",
        params![t.id, t.year_id, t.name, t.start_date, t.end_date, position, now()],
    )?;
    Ok(())
}

/// A year edited in the app: checked, then saved.
fn save_year(tx: &Transaction, y: &AcademicYear) -> AppResult<()> {
    if y.name.trim().is_empty() {
        return invalid("An academic year needs a name.");
    }
    if !is_date(&y.start_date) || !is_date(&y.end_date) || y.end_date < y.start_date {
        return invalid("An academic year needs a start date and an end date after it.");
    }
    upsert_year(tx, y)
}

/// A term edited in the app: checked, then saved (new terms go after the year's others).
fn save_term(tx: &Transaction, t: &Term) -> AppResult<()> {
    if t.name.trim().is_empty() {
        return invalid("A term needs a name.");
    }
    if !is_date(&t.start_date) || !is_date(&t.end_date) || t.end_date < t.start_date {
        return invalid("A term needs a start date and an end date after it.");
    }
    if !exists(tx, "academic_years", &t.year_id)? {
        return invalid("A term must belong to an academic year.");
    }
    let position: i64 = tx.query_row(
        "SELECT COALESCE((SELECT position FROM terms WHERE id = ?1),
                         (SELECT COALESCE(MAX(position) + 1, 0) FROM terms WHERE academic_year_id = ?2))",
        params![t.id, t.year_id],
        |r| r.get(0),
    )?;
    upsert_term(tx, t, position)
}

pub fn upsert_course(tx: &Transaction, c: &Course) -> AppResult<()> {
    if c.id.trim().is_empty() {
        return invalid("a course needs an id");
    }
    if c.is_master && c.term_id.is_some() {
        return invalid("a master course cannot belong to a term");
    }
    let ts = now();
    tx.execute(
        "INSERT INTO courses (id, code, name, description, term_id, level, credits, class_size, meeting_pattern,
                              session_minutes, color, is_master, archived_at, textbook, room, position, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, CASE WHEN ?13 THEN ?17 END, ?14, ?15,
                 (SELECT COALESCE(MAX(position) + 1, 0) FROM courses), ?16)
         ON CONFLICT(id) DO UPDATE SET code = excluded.code, name = excluded.name, description = excluded.description,
           term_id = excluded.term_id, level = excluded.level, credits = excluded.credits,
           class_size = excluded.class_size, meeting_pattern = excluded.meeting_pattern,
           session_minutes = excluded.session_minutes, color = excluded.color, is_master = excluded.is_master,
           archived_at = CASE WHEN ?13 THEN COALESCE(courses.archived_at, ?17) END,
           textbook = excluded.textbook, room = excluded.room, updated_at = excluded.updated_at",
        params![
            c.id, c.code, c.name, c.description, c.term_id, c.level, c.credits, c.class_size, c.meeting_pattern,
            c.session_minutes, c.color, c.is_master, c.archived, c.textbook, c.room, ts, ts
        ],
    )?;

    // Outcomes: upsert in order, drop the ones no longer listed.
    let keep: Vec<&str> = c.outcomes.iter().map(|o| o.id.as_str()).collect();
    tx.execute(
        "DELETE FROM outcomes WHERE course_id = ?1 AND id NOT IN (SELECT value FROM json_each(?2))",
        params![c.id, serde_json::to_string(&keep)?],
    )?;
    for (i, o) in c.outcomes.iter().enumerate() {
        ensure_owner(tx, "outcomes", "course_id", &o.id, &c.id)?;
        tx.execute(
            "INSERT INTO outcomes (id, course_id, code, text, position, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(id) DO UPDATE SET code = excluded.code, text = excluded.text, position = excluded.position,
               updated_at = excluded.updated_at",
            params![o.id, c.id, o.code, o.text, i as i64, ts],
        )?;
    }
    Ok(())
}

pub fn upsert_unit(tx: &Transaction, u: &Unit) -> AppResult<()> {
    ensure_node_kind(tx, &u.id, "unit")?;
    tx.execute(
        "INSERT INTO curriculum_nodes (id, course_id, parent_id, kind, title, position, updated_at)
         VALUES (?1, ?2, NULL, 'unit', ?3, ?4, ?5)
         ON CONFLICT(id) DO UPDATE SET course_id = excluded.course_id, title = excluded.title,
           position = excluded.position, updated_at = excluded.updated_at",
        params![u.id, u.course_id, u.title, u.position, now()],
    )?;
    Ok(())
}

pub fn upsert_chapter(tx: &Transaction, ch: &Chapter) -> AppResult<()> {
    ensure_node_kind(tx, &ch.id, "chapter")?;
    let Some((kind, course_id, _)) = node_kind(tx, &ch.unit_id)? else {
        return invalid(format!("unit {} does not exist", ch.unit_id));
    };
    if kind != "unit" {
        return invalid(format!("a chapter must sit inside a unit, not a {kind}"));
    }
    tx.execute(
        "INSERT INTO curriculum_nodes (id, course_id, parent_id, kind, title, position, updated_at)
         VALUES (?1, ?2, ?3, 'chapter', ?4, ?5, ?6)
         ON CONFLICT(id) DO UPDATE SET course_id = excluded.course_id, parent_id = excluded.parent_id,
           title = excluded.title, position = excluded.position, updated_at = excluded.updated_at",
        params![ch.id, course_id, ch.unit_id, ch.title, ch.position, now()],
    )?;
    Ok(())
}

pub fn upsert_lesson(tx: &Transaction, l: &Lesson) -> AppResult<()> {
    ensure_node_kind(tx, &l.id, "lesson")?;
    if l.duration_minutes <= 0 {
        return invalid("a lesson needs a positive duration");
    }

    // Parent: the chapter when it belongs to the chosen unit, otherwise the unit itself.
    let mut parent: Option<String> = None;
    if let Some(ch) = &l.chapter_id {
        if let Some((kind, course, unit)) = node_kind(tx, ch)? {
            if kind == "chapter" && (l.unit_id.is_none() || unit == l.unit_id) {
                if course != l.course_id {
                    return invalid("the chapter belongs to another course");
                }
                parent = Some(ch.clone());
            }
        } else {
            return invalid(format!("chapter {ch} does not exist"));
        }
    }
    if parent.is_none()
        && let Some(u) = &l.unit_id
    {
        match node_kind(tx, u)? {
            Some((kind, course, _)) if kind == "unit" => {
                if course != l.course_id {
                    return invalid("the unit belongs to another course");
                }
                parent = Some(u.clone());
            }
            Some((kind, _, _)) => return invalid(format!("{u} is a {kind}, not a unit")),
            None => return invalid(format!("unit {u} does not exist")),
        }
    }

    let ts = now();
    let current = node_kind(tx, &l.id)?;
    let position = match &current {
        Some((_, course, old_parent)) if course == &l.course_id && *old_parent == parent => None,
        _ => Some(next_position(tx, &l.course_id, parent.as_deref())?),
    };
    tx.execute(
        "INSERT INTO curriculum_nodes (id, course_id, parent_id, kind, title, position, updated_at)
         VALUES (?1, ?2, ?3, 'lesson', ?4, COALESCE(?5, 0), ?6)
         ON CONFLICT(id) DO UPDATE SET course_id = excluded.course_id, parent_id = excluded.parent_id,
           title = excluded.title, position = COALESCE(?5, curriculum_nodes.position), updated_at = excluded.updated_at",
        params![l.id, l.course_id, parent, l.title, position, ts],
    )?;
    tx.execute(
        "INSERT INTO lessons (id, status, planned_date, planned_minutes, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(id) DO UPDATE SET status = excluded.status, planned_date = excluded.planned_date,
           planned_minutes = excluded.planned_minutes, updated_at = excluded.updated_at",
        params![l.id, l.status, l.date, l.duration_minutes, ts],
    )?;

    // Objectives
    let keep: Vec<&str> = l.objectives.iter().map(|o| o.id.as_str()).collect();
    tx.execute(
        "DELETE FROM lesson_objectives WHERE lesson_id = ?1 AND id NOT IN (SELECT value FROM json_each(?2))",
        params![l.id, serde_json::to_string(&keep)?],
    )?;
    for (i, o) in l.objectives.iter().enumerate() {
        ensure_owner(tx, "lesson_objectives", "lesson_id", &o.id, &l.id)?;
        tx.execute(
            "INSERT INTO lesson_objectives (id, lesson_id, text, bloom_level, outcome_id, position, origin, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(id) DO UPDATE SET text = excluded.text, bloom_level = excluded.bloom_level,
               outcome_id = excluded.outcome_id, position = excluded.position, origin = excluded.origin,
               updated_at = excluded.updated_at",
            params![o.id, l.id, o.text, o.bloom, o.outcome_id, i as i64, origin(o.origin.as_deref()), ts],
        )?;
    }

    // Timeline components
    let keep: Vec<&str> = l.components.iter().map(|c| c.id.as_str()).collect();
    tx.execute(
        "DELETE FROM lesson_components WHERE lesson_id = ?1 AND id NOT IN (SELECT value FROM json_each(?2))",
        params![l.id, serde_json::to_string(&keep)?],
    )?;
    for (i, c) in l.components.iter().enumerate() {
        ensure_owner(tx, "lesson_components", "lesson_id", &c.id, &l.id)?;
        tx.execute(
            "INSERT INTO lesson_components (id, lesson_id, kind, title, minutes, position, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, title = excluded.title, minutes = excluded.minutes,
               position = excluded.position, updated_at = excluded.updated_at",
            params![c.id, l.id, c.kind, c.title, c.minutes, i as i64, ts],
        )?;
    }

    // Sections (one row per kind; only rewritten when the text changed)
    for (i, (kind, title)) in SECTION_KINDS.iter().enumerate() {
        tx.execute(
            "INSERT INTO lesson_sections (id, lesson_id, kind, title, content_text, position, origin, updated_at)
             VALUES (?1 || ':' || ?2, ?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(id) DO UPDATE SET content_text = excluded.content_text, origin = excluded.origin,
               updated_at = excluded.updated_at
             WHERE lesson_sections.content_text IS NOT excluded.content_text OR lesson_sections.origin IS NOT excluded.origin",
            params![
                l.id,
                kind,
                title,
                l.sections.get(kind),
                i as i64,
                origin(l.section_origins.get(*kind).map(String::as_str)),
                ts
            ],
        )?;
    }

    // Resources used or cited, in order. A resource deleted for good in the meantime is dropped
    // (the window may still list it), so the lesson itself always saves.
    tx.execute("DELETE FROM lesson_resources WHERE lesson_id = ?1", [&l.id])?;
    for (i, r) in l.resources.iter().enumerate() {
        tx.execute(
            "INSERT INTO lesson_resources (lesson_id, resource_id, position, locator)
             SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM resources WHERE id = ?2)
             ON CONFLICT(lesson_id, resource_id) DO NOTHING",
            params![l.id, r.resource_id, i as i64, r.locator.trim()],
        )?;
    }
    Ok(())
}

/// Where text came from: `ai` / `ai_edited` as given, anything else is the teacher's own.
fn origin(o: Option<&str>) -> &'static str {
    match o {
        Some("ai") => "ai",
        Some("ai_edited") => "ai_edited",
        _ => "human",
    }
}

pub const RESOURCE_KINDS: &[&str] = &[
    "document",
    "slides",
    "spreadsheet",
    "image",
    "audio",
    "video",
    "article",
    "book",
    "chapter",
    "webpage",
    "link",
    "other",
];

/// Normalise a DOI: lower-case, without `https://doi.org/` or `doi:`. None if it is not one.
pub fn normalize_doi(input: &str) -> Option<String> {
    let s = input.trim();
    let start = s.find("10.")?;
    let doi = s[start..]
        .trim_end_matches(['.', ',', ';', ')'])
        .to_lowercase();
    let (prefix, suffix) = doi.split_once('/')?;
    let ok = prefix.len() > 3
        && prefix[3..].chars().all(|c| c.is_ascii_digit() || c == '.')
        && !suffix.is_empty()
        && !suffix.chars().any(char::is_whitespace);
    ok.then_some(doi)
}

pub fn upsert_resource(tx: &Transaction, r: &Resource) -> AppResult<()> {
    if r.title.trim().is_empty() {
        return invalid("A resource needs a title.");
    }
    if !RESOURCE_KINDS.contains(&r.kind.as_str()) {
        return invalid(format!("unknown resource kind {}", r.kind));
    }
    if let Some(u) = &r.url
        && !u.is_empty()
        && !(u.starts_with("http://") || u.starts_with("https://"))
    {
        return invalid("Web addresses must start with http:// or https://.");
    }
    let doi = match r.doi.as_deref().map(str::trim) {
        None | Some("") => None,
        Some(d) => Some(normalize_doi(d).ok_or_else(|| {
            crate::error::AppError::Validation(format!("{d} is not a DOI (they start with 10.)"))
        })?),
    };
    if let Some(c) = &r.citation
        && !c.is_object()
    {
        return invalid("A citation must be a CSL-JSON object.");
    }
    let sha = r.blob.as_ref().map(|b| b.sha256.as_str());
    // The file of an existing resource cannot be swapped by the UI; it comes from importing.
    let current: Option<Option<String>> = tx
        .query_row(
            "SELECT blob_sha256 FROM resources WHERE id = ?1",
            [&r.id],
            |row| row.get(0),
        )
        .optional()?;
    if let Some(cur) = &current
        && cur.as_deref() != sha
    {
        return invalid("The stored file of a resource cannot be changed.");
    }
    if current.is_none()
        && let Some(sha) = sha
        && !tx.query_row(
            "SELECT EXISTS (SELECT 1 FROM file_blobs WHERE sha256 = ?1)",
            [sha],
            |row| row.get::<_, bool>(0),
        )?
    {
        return invalid("That file is not in the library store.");
    }
    let empty_none = |o: &Option<String>| {
        o.as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from)
    };
    tx.execute(
        "INSERT INTO resources (id, title, kind, course_id, blob_sha256, original_name, url, doi, csl_json, notes, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
         ON CONFLICT(id) DO UPDATE SET title = excluded.title, kind = excluded.kind, course_id = excluded.course_id,
           url = excluded.url, doi = excluded.doi, csl_json = excluded.csl_json, notes = excluded.notes,
           updated_at = excluded.updated_at",
        params![
            r.id,
            r.title.trim(),
            r.kind,
            r.course_id,
            sha,
            r.original_name,
            empty_none(&r.url),
            doi,
            r.citation.as_ref().map(serde_json::to_string).transpose()?,
            r.notes,
            now()
        ],
    )?;

    // Tags by name (case-insensitive); unused tags disappear.
    tx.execute("DELETE FROM resource_tags WHERE resource_id = ?1", [&r.id])?;
    for name in &r.tags {
        let name = name.trim();
        if name.is_empty() {
            continue;
        }
        tx.execute(
            "INSERT INTO tags (id, name) VALUES ('tag_' || lower(hex(randomblob(8))), ?1) ON CONFLICT(name) DO NOTHING",
            [name],
        )?;
        tx.execute(
            "INSERT OR IGNORE INTO resource_tags (resource_id, tag_id) SELECT ?1, id FROM tags WHERE name = ?2",
            params![r.id, name],
        )?;
    }
    tx.execute(
        "DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM resource_tags)",
        [],
    )?;

    tx.execute(
        "DELETE FROM collection_items WHERE resource_id = ?1",
        [&r.id],
    )?;
    for c in &r.collection_ids {
        if !exists(tx, "collections", c)? {
            return invalid(format!("collection {c} does not exist"));
        }
        tx.execute(
            "INSERT OR IGNORE INTO collection_items (collection_id, resource_id) VALUES (?1, ?2)",
            params![c, r.id],
        )?;
    }
    Ok(())
}

pub fn upsert_collection(tx: &Transaction, c: &Collection) -> AppResult<()> {
    if c.name.trim().is_empty() {
        return invalid("A collection needs a name.");
    }
    tx.execute(
        "INSERT INTO collections (id, name, position, updated_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, position = excluded.position, updated_at = excluded.updated_at",
        params![c.id, c.name.trim(), c.position, now()],
    )?;
    Ok(())
}

fn is_date(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10
        && b[4] == b'-'
        && b[7] == b'-'
        && b.iter()
            .enumerate()
            .all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

fn is_time(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 5
        && b[2] == b':'
        && s[..2] < *"24"
        && s[3..] < *"60"
        && b.iter()
            .enumerate()
            .all(|(i, c)| i == 2 || c.is_ascii_digit())
}

fn check_event(e: &CalendarEvent) -> AppResult<()> {
    if e.title.trim().is_empty() {
        return invalid("An event needs a title.");
    }
    if !is_date(&e.start_date) || !is_date(&e.end_date) || e.exdates.iter().any(|d| !is_date(d)) {
        return invalid("Event dates must look like YYYY-MM-DD.");
    }
    for t in [&e.start_time, &e.end_time].into_iter().flatten() {
        if !is_time(t) {
            return invalid("Event times must look like HH:MM.");
        }
    }
    if let Some(r) = &e.rrule
        && (r.is_empty()
            || !r
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"=;,-+".contains(&c)))
    {
        return invalid("The repeat rule is not valid.");
    }
    Ok(())
}

pub fn upsert_event(tx: &Transaction, e: &CalendarEvent) -> AppResult<()> {
    check_event(e)?;
    tx.execute(
        "INSERT INTO calendar_events (id, course_id, title, kind, start_date, end_date, start_time, end_time, rrule,
           exdates, skip_holidays, location, notes, series_id, recurrence_date, ics_uid, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)
         ON CONFLICT(id) DO UPDATE SET course_id = excluded.course_id, title = excluded.title, kind = excluded.kind,
           start_date = excluded.start_date, end_date = excluded.end_date, start_time = excluded.start_time,
           end_time = excluded.end_time, rrule = excluded.rrule, exdates = excluded.exdates,
           skip_holidays = excluded.skip_holidays, location = excluded.location, notes = excluded.notes,
           series_id = excluded.series_id, recurrence_date = excluded.recurrence_date,
           ics_uid = COALESCE(excluded.ics_uid, calendar_events.ics_uid), updated_at = excluded.updated_at",
        params![
            e.id,
            e.course_id,
            e.title,
            e.kind,
            e.start_date,
            e.end_date,
            e.start_time,
            e.end_time,
            e.rrule,
            serde_json::to_string(&e.exdates)?,
            e.skip_holidays,
            e.location,
            e.notes,
            e.series_id,
            e.recurrence_date,
            e.ics_uid,
            now()
        ],
    )?;
    Ok(())
}

pub fn upsert_holiday(tx: &Transaction, h: &Holiday) -> AppResult<()> {
    if h.title.trim().is_empty() {
        return invalid("A holiday needs a name.");
    }
    if !is_date(&h.start_date) || !is_date(&h.end_date) {
        return invalid("Holiday dates must look like YYYY-MM-DD.");
    }
    tx.execute(
        "INSERT INTO holidays (id, title, start_date, end_date, kind, ics_uid, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(id) DO UPDATE SET title = excluded.title, start_date = excluded.start_date,
           end_date = excluded.end_date, kind = excluded.kind,
           ics_uid = COALESCE(excluded.ics_uid, holidays.ics_uid), updated_at = excluded.updated_at",
        params![h.id, h.title, h.start_date, h.end_date, h.kind, h.ics_uid, now()],
    )?;
    Ok(())
}

pub fn upsert_deadline(tx: &Transaction, d: &Deadline) -> AppResult<()> {
    if d.title.trim().is_empty() {
        return invalid("A deadline needs a title.");
    }
    if d.due.trim().is_empty() {
        return invalid("A deadline needs a due date.");
    }
    let ts = now();
    tx.execute(
        "INSERT INTO deadlines (id, course_id, title, kind, due_at, done_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, CASE WHEN ?6 THEN ?7 END, ?7)
         ON CONFLICT(id) DO UPDATE SET course_id = excluded.course_id, title = excluded.title, kind = excluded.kind,
           due_at = excluded.due_at, done_at = CASE WHEN ?6 THEN COALESCE(deadlines.done_at, ?7) END,
           updated_at = excluded.updated_at",
        params![d.id, d.course_id, d.title, d.kind, d.due, d.done, ts],
    )?;
    Ok(())
}

/// What an import added (rows that already existed are left untouched).
#[derive(Debug, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub courses: usize,
    pub lessons: usize,
    pub skipped: usize,
}

/// Import teaching content. Rows whose id already exists are skipped, so running it twice
/// changes nothing. With `sample`, top-level rows are flagged so they can be removed in one step.
pub fn import(
    conn: &mut Connection,
    data: &WorkspaceData,
    sample: bool,
) -> AppResult<ImportReport> {
    write_tx(conn, |tx| {
        let mut rep = ImportReport::default();
        let flag = |table: &str, id: &str| -> AppResult<()> {
            if sample {
                tx.execute(
                    &format!("UPDATE {table} SET is_sample = 1 WHERE id = ?1"),
                    [id],
                )?;
            }
            Ok(())
        };
        for y in &data.years {
            if exists(tx, "academic_years", &y.id)? {
                rep.skipped += 1;
                continue;
            }
            upsert_year(tx, y)?;
            flag("academic_years", &y.id)?;
        }
        for (i, t) in data.terms.iter().enumerate() {
            if exists(tx, "terms", &t.id)? {
                rep.skipped += 1;
                continue;
            }
            upsert_term(tx, t, i as i64)?;
            flag("terms", &t.id)?;
        }
        for c in &data.courses {
            if exists(tx, "courses", &c.id)? {
                rep.skipped += 1;
                continue;
            }
            upsert_course(tx, c)?;
            flag("courses", &c.id)?;
            rep.courses += 1;
        }
        for u in &data.units {
            if exists(tx, "curriculum_nodes", &u.id)? {
                rep.skipped += 1;
                continue;
            }
            upsert_unit(tx, u)?;
        }
        for ch in &data.chapters {
            if exists(tx, "curriculum_nodes", &ch.id)? {
                rep.skipped += 1;
                continue;
            }
            upsert_chapter(tx, ch)?;
        }
        // Resources before lessons, which cite them.
        for c in &data.collections {
            if exists(tx, "collections", &c.id)? {
                rep.skipped += 1;
                continue;
            }
            upsert_collection(tx, c)?;
        }
        for r in &data.resources {
            if exists(tx, "resources", &r.id)? {
                rep.skipped += 1;
                continue;
            }
            upsert_resource(tx, r)?;
            flag("resources", &r.id)?;
        }
        for l in &data.lessons {
            if exists(tx, "curriculum_nodes", &l.id)? {
                rep.skipped += 1;
                continue;
            }
            upsert_lesson(tx, l)?;
            rep.lessons += 1;
        }
        // Series first, then the occurrences that point at them.
        let mut events: Vec<&CalendarEvent> = data.events.iter().collect();
        events.sort_by_key(|e| e.series_id.is_some());
        for e in events {
            if exists(tx, "calendar_events", &e.id)? {
                rep.skipped += 1;
                continue;
            }
            upsert_event(tx, e)?;
            flag("calendar_events", &e.id)?;
        }
        for h in &data.holidays {
            if exists(tx, "holidays", &h.id)? {
                rep.skipped += 1;
                continue;
            }
            upsert_holiday(tx, h)?;
            flag("holidays", &h.id)?;
        }
        for d in &data.deadlines {
            if exists(tx, "deadlines", &d.id)? {
                rep.skipped += 1;
                continue;
            }
            upsert_deadline(tx, d)?;
            flag("deadlines", &d.id)?;
        }
        for t in &data.templates {
            if exists(tx, "lesson_templates", &t.id)? {
                rep.skipped += 1;
                continue;
            }
            workspace::upsert_template(tx, t)?;
        }
        for n in &data.notes {
            if exists(tx, "notes", &n.id)? {
                rep.skipped += 1;
                continue;
            }
            workspace::upsert_note(tx, n)?;
            flag("notes", &n.id)?;
        }
        for t in &data.todos {
            if exists(tx, "todos", &t.id)? {
                rep.skipped += 1;
                continue;
            }
            workspace::upsert_todo(tx, t)?;
            flag("todos", &t.id)?;
        }
        search::rebuild(tx)?;
        Ok(rep)
    })
}

/// Delete everything flagged as sample data. Terms and years are kept while your own courses use them.
pub fn remove_sample(conn: &mut Connection) -> AppResult<usize> {
    write_tx(conn, |tx| {
        let mut n = tx.execute("DELETE FROM courses WHERE is_sample = 1", [])?;
        n += tx.execute("DELETE FROM calendar_events WHERE is_sample = 1", [])?;
        n += tx.execute("DELETE FROM holidays WHERE is_sample = 1", [])?;
        n += tx.execute("DELETE FROM deadlines WHERE is_sample = 1", [])?;
        // Sample resources carry no stored files, so nothing is left behind on disk.
        n += tx.execute("DELETE FROM resources WHERE is_sample = 1", [])?;
        n += tx.execute("DELETE FROM notes WHERE is_sample = 1", [])?;
        n += tx.execute("DELETE FROM todos WHERE is_sample = 1", [])?;
        n += tx.execute("DELETE FROM students WHERE is_sample = 1", [])?;
        n += tx.execute("DELETE FROM documents WHERE is_sample = 1", [])?;
        n += tx.execute("DELETE FROM standards_frameworks WHERE is_sample = 1", [])?;
        n += tx.execute("DELETE FROM lesson_adaptations WHERE is_sample = 1", [])?;
        n += tx.execute("DELETE FROM concept_maps WHERE is_sample = 1", [])?;
        n += tx.execute("DELETE FROM substitute_packets WHERE is_sample = 1", [])?;
        n += tx.execute("DELETE FROM portfolio_entries WHERE is_sample = 1", [])?;
        tx.execute(
            "DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM resource_tags)",
            [],
        )?;
        n += tx.execute(
            "DELETE FROM terms WHERE is_sample = 1 AND NOT EXISTS (SELECT 1 FROM courses WHERE term_id = terms.id)",
            [],
        )?;
        n += tx.execute(
            "DELETE FROM academic_years WHERE is_sample = 1
               AND NOT EXISTS (SELECT 1 FROM terms WHERE academic_year_id = academic_years.id)",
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
        search::prune(tx)?;
        Ok(n)
    })
}

pub fn set_setting(conn: &Connection, key: &str, value: &serde_json::Value) -> AppResult<()> {
    if key.is_empty() || key.len() > 100 {
        return invalid("invalid setting key");
    }
    conn.execute(
        "INSERT INTO settings (key, value_json, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
        params![key, serde_json::to_string(value)?, now()],
    )?;
    Ok(())
}

/// Save enabled flags and sidebar order. Modules not listed keep their stored state and config.
pub fn save_modules(conn: &mut Connection, modules: &[ModuleState]) -> AppResult<()> {
    write_tx(conn, |tx| {
        let ts = now();
        for m in modules {
            tx.execute(
                "INSERT INTO module_state (module_id, enabled, sidebar_position, updated_at) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(module_id) DO UPDATE SET enabled = excluded.enabled,
                   sidebar_position = excluded.sidebar_position, updated_at = excluded.updated_at",
                params![m.id, m.enabled, m.position, ts],
            )?;
        }
        Ok(())
    })
}

/// Replace the favorites and recent lists.
pub fn save_nav(
    conn: &mut Connection,
    favorites: &[Favorite],
    recent: &[RecentItem],
) -> AppResult<()> {
    write_tx(conn, |tx| {
        tx.execute("DELETE FROM favorites", [])?;
        for (i, f) in favorites.iter().enumerate() {
            tx.execute(
                "INSERT OR REPLACE INTO favorites (entity_type, entity_id, title, color, position) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![f.kind, f.id, f.title, f.color, i as i64],
            )?;
        }
        tx.execute("DELETE FROM recent_items", [])?;
        for r in recent {
            let at = chrono::DateTime::from_timestamp_millis(r.at)
                .unwrap_or_else(chrono::Utc::now)
                .format("%Y-%m-%dT%H:%M:%S%.3fZ")
                .to_string();
            tx.execute(
                "INSERT OR REPLACE INTO recent_items (entity_type, entity_id, title, color, opened_at) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![r.kind, r.id, r.title, r.color, at],
            )?;
        }
        Ok(())
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::db;

    pub fn open_temp() -> (tempfile::TempDir, Connection) {
        let dir = tempfile::tempdir().unwrap();
        let (conn, _) = db::open(&dir.path().join("t.db"), |_, _| Ok(())).unwrap();
        (dir, conn)
    }

    pub fn sample() -> WorkspaceData {
        let course = |id: &str, master: bool| Course {
            id: id.into(),
            code: "BIO 1".into(),
            name: "Biology".into(),
            description: String::new(),
            term_id: if master { None } else { Some("t1".into()) },
            level: "undergraduate".into(),
            credits: Some(3.0),
            class_size: Some(30),
            meeting_pattern: "Mon".into(),
            session_minutes: 50,
            color: "#3B82F6".into(),
            is_master: master,
            archived: false,
            textbook: None,
            room: Some("R1".into()),
            outcomes: vec![Outcome {
                id: format!("{id}-o1"),
                code: "CO1".into(),
                text: "Explain".into(),
            }],
            updated_at: String::new(),
        };
        WorkspaceData {
            years: vec![AcademicYear {
                id: "y1".into(),
                name: "2026".into(),
                start_date: "2026-08-01".into(),
                end_date: "2027-06-01".into(),
            }],
            terms: vec![Term {
                id: "t1".into(),
                year_id: "y1".into(),
                name: "Fall".into(),
                start_date: "2026-08-01".into(),
                end_date: "2026-12-20".into(),
            }],
            courses: vec![course("c1", false), course("cm", true)],
            units: vec![Unit {
                id: "u1".into(),
                course_id: "c1".into(),
                title: "Cells".into(),
                position: 1,
            }],
            chapters: vec![Chapter {
                id: "ch1".into(),
                unit_id: "u1".into(),
                title: "Membranes".into(),
                position: 1,
            }],
            lessons: vec![
                lesson("l1", "c1", Some("u1"), Some("ch1")),
                lesson("l2", "c1", Some("u1"), None),
            ],
            events: vec![event("e1", Some("c1"))],
            holidays: vec![Holiday {
                id: "h1".into(),
                title: "Reading week".into(),
                start_date: "2026-10-12".into(),
                end_date: "2026-10-16".into(),
                kind: "break".into(),
                ics_uid: None,
            }],
            deadlines: vec![Deadline {
                id: "d1".into(),
                course_id: Some("c1".into()),
                title: "Exam".into(),
                kind: "exam".into(),
                due: "2026-10-01T09:00:00.000Z".into(),
                done: false,
            }],
            resources: vec![resource("r1")],
            collections: vec![Collection {
                id: "col1".into(),
                name: "Readings".into(),
                position: 0,
            }],
            ..Default::default()
        }
    }

    pub fn resource(id: &str) -> Resource {
        Resource {
            id: id.into(),
            title: "A programmable dual-RNA-guided DNA endonuclease".into(),
            kind: "article".into(),
            course_id: Some("c1".into()),
            blob: None,
            original_name: None,
            url: None,
            doi: Some("10.1126/science.1225829".into()),
            citation: Some(serde_json::json!({
                "type": "article-journal",
                "title": "A programmable dual-RNA-guided DNA endonuclease",
                "author": [{"family": "Jinek", "given": "Martin"}, {"family": "Doudna", "given": "Jennifer A."}],
                "container-title": "Science",
                "issued": {"date-parts": [[2012]]}
            })),
            notes: "Key CRISPR paper".into(),
            tags: vec!["CRISPR".into(), "genome editing".into()],
            collection_ids: vec!["col1".into()],
            created_at: String::new(),
            updated_at: String::new(),
        }
    }

    pub fn event(id: &str, course: Option<&str>) -> CalendarEvent {
        CalendarEvent {
            id: id.into(),
            course_id: course.map(Into::into),
            title: "Lecture".into(),
            kind: "class".into(),
            start_date: "2026-08-31".into(),
            end_date: "2026-08-31".into(),
            start_time: Some("09:00".into()),
            end_time: Some("09:50".into()),
            rrule: Some("FREQ=WEEKLY;UNTIL=20261218".into()),
            exdates: vec!["2026-09-14".into()],
            skip_holidays: true,
            location: "SCI 204".into(),
            notes: String::new(),
            series_id: None,
            recurrence_date: None,
            ics_uid: None,
            updated_at: String::new(),
        }
    }

    pub fn lesson(id: &str, course: &str, unit: Option<&str>, chapter: Option<&str>) -> Lesson {
        Lesson {
            id: id.into(),
            course_id: course.into(),
            unit_id: unit.map(Into::into),
            chapter_id: chapter.map(Into::into),
            title: format!("Lesson {id}"),
            date: None,
            duration_minutes: 50,
            status: "draft".into(),
            objectives: vec![Objective {
                id: format!("{id}-ob1"),
                text: "Describe".into(),
                bloom: "understand".into(),
                outcome_id: Some("c1-o1".into()),
                origin: None,
            }],
            components: vec![
                LessonComponent {
                    id: format!("{id}-c1"),
                    kind: "intro".into(),
                    title: "Warm-up".into(),
                    minutes: 5,
                },
                LessonComponent {
                    id: format!("{id}-c2"),
                    kind: "lecture".into(),
                    title: "Talk".into(),
                    minutes: 30,
                },
            ],
            sections: LessonSections {
                introduction: "Hook".into(),
                ..Default::default()
            },
            section_origins: Default::default(),
            resources: if id == "l1" {
                vec![LessonResource {
                    resource_id: "r1".into(),
                    locator: "p. 817".into(),
                }]
            } else {
                Vec::new()
            },
            updated_at: String::new(),
        }
    }

    fn strip(mut d: WorkspaceData) -> WorkspaceData {
        for c in &mut d.courses {
            c.updated_at.clear();
        }
        for l in &mut d.lessons {
            l.updated_at.clear();
        }
        for e in &mut d.events {
            e.updated_at.clear();
        }
        for r in &mut d.resources {
            r.created_at.clear();
            r.updated_at.clear();
        }
        d
    }

    #[test]
    fn import_round_trips_and_is_idempotent() {
        let (_d, mut conn) = open_temp();
        let data = sample();
        let rep = import(&mut conn, &data, true).unwrap();
        assert_eq!((rep.courses, rep.lessons), (2, 2));
        assert_eq!(strip(load_data(&conn).unwrap()), data);

        let again = import(&mut conn, &data, true).unwrap();
        assert_eq!((again.courses, again.lessons), (0, 0));
        assert_eq!(strip(load_data(&conn).unwrap()), data);
        let fk: i64 = conn
            .query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(fk, 0);
    }

    #[test]
    fn lesson_edits_persist_and_children_follow() {
        let (_d, mut conn) = open_temp();
        import(&mut conn, &sample(), false).unwrap();
        let mut l = load_data(&conn)
            .unwrap()
            .lessons
            .into_iter()
            .find(|l| l.id == "l1")
            .unwrap();
        l.title = "Renamed".into();
        l.components.remove(0);
        l.components.push(LessonComponent {
            id: "new".into(),
            kind: "activity".into(),
            title: "Lab".into(),
            minutes: 20,
        });
        l.sections.homework = "Read ch. 2".into();
        l.objectives.clear();
        l.status = "ready".into();
        apply_ops(&mut conn, &[Op::UpsertLesson { lesson: l.clone() }]).unwrap();
        let saved = load_data(&conn)
            .unwrap()
            .lessons
            .into_iter()
            .find(|x| x.id == "l1")
            .unwrap();
        assert_eq!(saved.title, "Renamed");
        assert_eq!(
            saved
                .components
                .iter()
                .map(|c| c.id.as_str())
                .collect::<Vec<_>>(),
            ["l1-c2", "new"]
        );
        assert_eq!(saved.sections.homework, "Read ch. 2");
        assert!(saved.objectives.is_empty());
        assert_eq!(saved.status, "ready");
    }

    #[test]
    fn moving_a_lesson_to_another_unit_drops_the_old_chapter() {
        let (_d, mut conn) = open_temp();
        import(&mut conn, &sample(), false).unwrap();
        apply_ops(
            &mut conn,
            &[Op::UpsertUnit {
                unit: Unit {
                    id: "u2".into(),
                    course_id: "c1".into(),
                    title: "Energy".into(),
                    position: 2,
                },
            }],
        )
        .unwrap();
        let mut l = load_data(&conn)
            .unwrap()
            .lessons
            .into_iter()
            .find(|l| l.id == "l1")
            .unwrap();
        assert_eq!(l.chapter_id.as_deref(), Some("ch1"));
        l.unit_id = Some("u2".into()); // chapter ch1 still set, but it belongs to u1
        apply_ops(&mut conn, &[Op::UpsertLesson { lesson: l }]).unwrap();
        let saved = load_data(&conn)
            .unwrap()
            .lessons
            .into_iter()
            .find(|x| x.id == "l1")
            .unwrap();
        assert_eq!(
            (saved.unit_id.as_deref(), saved.chapter_id.as_deref()),
            (Some("u2"), None)
        );
    }

    #[test]
    fn reusing_a_child_id_from_another_lesson_is_refused() {
        let (_d, mut conn) = open_temp();
        import(&mut conn, &sample(), false).unwrap();
        let mut l2 = load_data(&conn)
            .unwrap()
            .lessons
            .into_iter()
            .find(|l| l.id == "l2")
            .unwrap();
        l2.components[0].id = "l1-c1".into();
        assert!(apply_ops(&mut conn, &[Op::UpsertLesson { lesson: l2 }]).is_err());
        // the failed batch rolled back completely
        let l1 = load_data(&conn)
            .unwrap()
            .lessons
            .into_iter()
            .find(|l| l.id == "l1")
            .unwrap();
        assert_eq!(l1.components[0].id, "l1-c1");
    }

    #[test]
    fn a_batch_can_create_course_unit_and_lesson_together() {
        let (_d, mut conn) = open_temp();
        import(&mut conn, &sample(), false).unwrap();
        let mut c = sample().courses[0].clone();
        c.id = "c9".into();
        c.outcomes = vec![];
        let mut l = lesson("l9", "c9", Some("u9"), None);
        l.objectives.clear();
        // children first: foreign keys are checked at commit
        apply_ops(
            &mut conn,
            &[
                Op::UpsertLesson { lesson: l },
                Op::UpsertUnit {
                    unit: Unit {
                        id: "u9".into(),
                        course_id: "c9".into(),
                        title: "U".into(),
                        position: 1,
                    },
                },
                Op::UpsertCourse { course: c },
            ],
        )
        .unwrap_err(); // the lesson's unit must exist when the lesson is validated
        let mut c = sample().courses[0].clone();
        c.id = "c9".into();
        c.outcomes = vec![];
        let mut l = lesson("l9", "c9", Some("u9"), None);
        l.objectives.clear();
        apply_ops(
            &mut conn,
            &[
                Op::UpsertUnit {
                    unit: Unit {
                        id: "u9".into(),
                        course_id: "c9".into(),
                        title: "U".into(),
                        position: 1,
                    },
                },
                Op::UpsertCourse { course: c },
                Op::UpsertLesson { lesson: l },
            ],
        )
        .unwrap();
        assert!(
            load_data(&conn)
                .unwrap()
                .lessons
                .iter()
                .any(|l| l.id == "l9" && l.unit_id.as_deref() == Some("u9"))
        );
    }

    #[test]
    fn years_and_terms_can_be_edited_and_added() {
        let (_d, mut conn) = open_temp();
        import(&mut conn, &sample(), false).unwrap();
        let data = load_data(&conn).unwrap();
        let mut term = data.terms[0].clone();
        term.name = "Autumn".into();
        let spring = Term {
            id: "t-new".into(),
            year_id: term.year_id.clone(),
            name: "Spring".into(),
            start_date: "2027-01-11".into(),
            end_date: "2027-05-14".into(),
        };
        apply_ops(
            &mut conn,
            &[
                Op::UpsertTerm { term: spring },
                Op::UpsertTerm { term: term.clone() },
            ],
        )
        .unwrap();
        let data = load_data(&conn).unwrap();
        let names: Vec<_> = data.terms.iter().map(|t| t.name.as_str()).collect();
        assert_eq!(names, vec!["Autumn", "Spring"]);

        let mut bad = term.clone();
        bad.end_date = "2020-01-01".into();
        assert!(apply_ops(&mut conn, &[Op::UpsertTerm { term: bad }]).is_err());
        let mut orphan = term;
        orphan.id = "t-orphan".into();
        orphan.year_id = "nope".into();
        assert!(apply_ops(&mut conn, &[Op::UpsertTerm { term: orphan }]).is_err());
        let mut year = data.years[0].clone();
        year.name = " ".into();
        assert!(apply_ops(&mut conn, &[Op::UpsertYear { year }]).is_err());
    }

    #[test]
    fn calendar_events_and_holidays_round_trip() {
        let (_d, mut conn) = open_temp();
        import(&mut conn, &sample(), false).unwrap();
        let data = load_data(&conn).unwrap();
        assert_eq!(
            data.events,
            vec![{
                let mut e = event("e1", Some("c1"));
                e.updated_at = data.events[0].updated_at.clone();
                e
            }]
        );
        assert_eq!(data.holidays[0].kind, "break");

        // Moving one occurrence: the series skips that date, a single event takes its place.
        let mut series = data.events[0].clone();
        series.exdates.push("2026-09-21".into());
        let mut moved = event("e1-x", Some("c1"));
        moved.rrule = None;
        moved.exdates.clear();
        moved.start_date = "2026-09-22".into();
        moved.end_date = "2026-09-22".into();
        moved.series_id = Some("e1".into());
        moved.recurrence_date = Some("2026-09-21".into());
        apply_ops(
            &mut conn,
            &[
                Op::UpsertEvent { event: moved },
                Op::UpsertEvent { event: series },
            ],
        )
        .unwrap();
        let data = load_data(&conn).unwrap();
        assert_eq!(data.events.len(), 2);
        assert_eq!(data.events[0].exdates, vec!["2026-09-14", "2026-09-21"]);
        assert_eq!(data.events[1].series_id.as_deref(), Some("e1"));
    }

    #[test]
    fn resources_keep_tags_collections_and_lesson_references() {
        let (_d, mut conn) = open_temp();
        import(&mut conn, &sample(), false).unwrap();
        let data = load_data(&conn).unwrap();
        let r = &data.resources[0];
        assert_eq!(r.tags, vec!["CRISPR", "genome editing"]);
        assert_eq!(r.collection_ids, vec!["col1"]);
        assert_eq!(data.lessons[0].resources[0].locator, "p. 817");

        // Tags are matched by name whatever the case, and unused ones disappear.
        let mut r2 = resource("r2");
        r2.tags = vec!["crispr".into()];
        r2.doi = Some("https://doi.org/10.1038/171737A0".into());
        let mut r1 = r.clone();
        r1.tags = vec!["CRISPR".into()];
        apply_ops(
            &mut conn,
            &[
                Op::UpsertResource { resource: r2 },
                Op::UpsertResource { resource: r1 },
            ],
        )
        .unwrap();
        let tags: Vec<String> = conn
            .prepare("SELECT name FROM tags")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(tags, vec!["CRISPR"]);
        let data = load_data(&conn).unwrap();
        let r2 = data.resources.iter().find(|r| r.id == "r2").unwrap();
        assert_eq!(
            r2.doi.as_deref(),
            Some("10.1038/171737a0"),
            "DOIs are normalised"
        );
        assert_eq!(r2.tags, vec!["CRISPR"]);

        // Deleting a collection keeps its resources.
        apply_ops(&mut conn, &[Op::DeleteCollection { id: "col1".into() }]).unwrap();
        let data = load_data(&conn).unwrap();
        assert_eq!(data.resources.len(), 2);
        assert!(data.resources.iter().all(|r| r.collection_ids.is_empty()));

        // Trashing a resource hides it but keeps the lesson's reference for the restore.
        crate::trash::move_to_trash(&mut conn, crate::trash::Kind::Resource, "r1").unwrap();
        let data = load_data(&conn).unwrap();
        assert_eq!(data.resources.len(), 1);
        assert_eq!(data.lessons[0].resources.len(), 1);
        assert!(
            crate::search::search(&conn, "endonuclease", 5)
                .unwrap()
                .iter()
                .all(|h| h.id != "r1")
        );
        crate::trash::restore(&mut conn, crate::trash::Kind::Resource, "r1").unwrap();
        assert!(
            crate::search::search(&conn, "jinek", 5)
                .unwrap()
                .iter()
                .any(|h| h.id == "r1")
        );
        // Deleted for good: the lesson loses the reference, and still saves while the
        // window lists it.
        let stale = load_data(&conn).unwrap().lessons[0].clone();
        assert_eq!(stale.resources.len(), 1);
        crate::trash::move_to_trash(&mut conn, crate::trash::Kind::Resource, "r1").unwrap();
        crate::trash::delete_forever(&mut conn, crate::trash::Kind::Resource, "r1").unwrap();
        assert!(load_data(&conn).unwrap().lessons[0].resources.is_empty());
        apply_ops(&mut conn, &[Op::UpsertLesson { lesson: stale }]).unwrap();
        assert!(load_data(&conn).unwrap().lessons[0].resources.is_empty());
    }

    #[test]
    fn malformed_resources_are_refused() {
        let (_d, mut conn) = open_temp();
        import(&mut conn, &sample(), false).unwrap();
        type Change = Box<dyn Fn(&mut Resource)>;
        let cases: Vec<(&str, Change)> = vec![
            ("title", Box::new(|r| r.title = "  ".into())),
            ("kind", Box::new(|r| r.kind = "poster".into())),
            (
                "url",
                Box::new(|r| r.url = Some("file:///etc/passwd".into())),
            ),
            ("doi", Box::new(|r| r.doi = Some("not a doi".into()))),
            (
                "citation",
                Box::new(|r| r.citation = Some(serde_json::json!("text"))),
            ),
            (
                "blob",
                Box::new(|r| {
                    r.blob = Some(BlobInfo {
                        sha256: "0".repeat(64),
                        size_bytes: 0,
                        ext: String::new(),
                        mime: String::new(),
                        text_status: String::new(),
                    })
                }),
            ),
            (
                "collection",
                Box::new(|r| r.collection_ids = vec!["nope".into()]),
            ),
        ];
        for (what, change) in cases {
            let mut r = resource("r1");
            change(&mut r);
            assert!(
                apply_ops(&mut conn, &[Op::UpsertResource { resource: r }]).is_err(),
                "{what} should be refused"
            );
        }
        assert_eq!(load_data(&conn).unwrap().resources[0].kind, "article");
    }

    #[test]
    fn dois_are_recognised() {
        assert_eq!(
            normalize_doi("10.1126/science.1225829"),
            Some("10.1126/science.1225829".into())
        );
        assert_eq!(
            normalize_doi("https://doi.org/10.1016/J.CELL.2011.02.013."),
            Some("10.1016/j.cell.2011.02.013".into())
        );
        assert_eq!(
            normalize_doi("doi:10.1038/171737a0"),
            Some("10.1038/171737a0".into())
        );
        assert_eq!(normalize_doi("10.1234"), None);
        assert_eq!(normalize_doi("version 10.2/3 of the app"), None);
        assert_eq!(normalize_doi("hello"), None);
    }

    #[test]
    fn malformed_events_are_refused() {
        let (_d, mut conn) = open_temp();
        import(&mut conn, &sample(), false).unwrap();
        type Change = Box<dyn Fn(&mut CalendarEvent)>;
        let cases: Vec<(&str, Change)> = vec![
            ("title", Box::new(|e| e.title = " ".into())),
            ("date", Box::new(|e| e.start_date = "31/08/2026".into())),
            ("time", Box::new(|e| e.start_time = Some("9am".into()))),
            ("hour", Box::new(|e| e.end_time = Some("25:00".into()))),
            (
                "rrule",
                Box::new(|e| e.rrule = Some("FREQ=WEEKLY'; DROP".into())),
            ),
            ("order", Box::new(|e| e.end_time = Some("08:00".into()))),
            ("kind", Box::new(|e| e.kind = "party".into())),
        ];
        for (what, change) in cases {
            let mut e = event("e1", Some("c1"));
            change(&mut e);
            assert!(
                apply_ops(&mut conn, &[Op::UpsertEvent { event: e }]).is_err(),
                "{what} should be refused"
            );
        }
        assert_eq!(load_data(&conn).unwrap().events[0].title, "Lecture");
    }

    #[test]
    fn archive_and_deadline_flags_round_trip() {
        let (_d, mut conn) = open_temp();
        import(&mut conn, &sample(), false).unwrap();
        let data = load_data(&conn).unwrap();
        let mut c = data.courses[0].clone();
        c.archived = true;
        let mut d = data.deadlines[0].clone();
        d.done = true;
        apply_ops(
            &mut conn,
            &[
                Op::UpsertCourse { course: c },
                Op::UpsertDeadline { deadline: d },
            ],
        )
        .unwrap();
        let data = load_data(&conn).unwrap();
        assert!(data.courses[0].archived);
        assert!(data.deadlines[0].done);
    }

    #[test]
    fn removing_sample_keeps_own_courses_and_their_term() {
        let (_d, mut conn) = open_temp();
        import(&mut conn, &sample(), true).unwrap();
        let mut own = sample().courses[0].clone();
        own.id = "mine".into();
        own.outcomes = vec![];
        apply_ops(&mut conn, &[Op::UpsertCourse { course: own }]).unwrap();
        save_nav(
            &mut conn,
            &[Favorite {
                kind: "course".into(),
                id: "c1".into(),
                title: "x".into(),
                color: None,
            }],
            &[],
        )
        .unwrap();
        assert!(has_sample_data(&conn).unwrap());

        remove_sample(&mut conn).unwrap();
        let data = load_data(&conn).unwrap();
        assert_eq!(
            data.courses
                .iter()
                .map(|c| c.id.as_str())
                .collect::<Vec<_>>(),
            ["mine"]
        );
        assert_eq!(data.terms.len(), 1, "term still used by my course");
        assert!(data.lessons.is_empty() && data.events.is_empty() && data.deadlines.is_empty());
        assert!(data.holidays.is_empty());
        assert!(
            load_snapshot(&conn, Health::default())
                .unwrap()
                .favorites
                .is_empty()
        );
    }

    #[test]
    fn settings_modules_and_nav_round_trip() {
        let (_d, mut conn) = open_temp();
        set_setting(&conn, "appearance.theme", &serde_json::json!("light")).unwrap();
        save_modules(
            &mut conn,
            &[ModuleState {
                id: "courses".into(),
                enabled: true,
                position: 2,
            }],
        )
        .unwrap();
        save_modules(
            &mut conn,
            &[ModuleState {
                id: "courses".into(),
                enabled: false,
                position: 3,
            }],
        )
        .unwrap();
        save_nav(
            &mut conn,
            &[],
            &[RecentItem {
                kind: "lesson".into(),
                id: "l1".into(),
                title: "L".into(),
                color: None,
                at: 1_766_000_000_123,
            }],
        )
        .unwrap();
        let s = load_snapshot(&conn, Health::default()).unwrap();
        assert_eq!(s.settings["appearance.theme"], serde_json::json!("light"));
        assert_eq!(
            s.modules,
            vec![ModuleState {
                id: "courses".into(),
                enabled: false,
                position: 3
            }]
        );
        assert_eq!(s.recent[0].at, 1_766_000_000_123);
    }

    #[test]
    fn drafts_survive_until_the_change_is_saved() {
        let (_d, mut conn) = open_temp();
        import(&mut conn, &sample(), false).unwrap();
        let mut l = load_data(&conn)
            .unwrap()
            .lessons
            .into_iter()
            .find(|l| l.id == "l1")
            .unwrap();
        l.title = "Edited before a crash".into();
        let payload = serde_json::json!({ "op": "upsertLesson", "lesson": l });
        let draft = |p: serde_json::Value| Draft {
            key: "lesson:l1".into(),
            label: "Lesson".into(),
            payload: p,
            updated_at: String::new(),
        };
        save_drafts(&mut conn, &[draft(serde_json::json!({ "op": "old" }))]).unwrap();
        save_drafts(&mut conn, &[draft(payload.clone())]).unwrap(); // newest wins
        let drafts = load_drafts(&conn).unwrap();
        assert_eq!((drafts.len(), &drafts[0].payload), (1, &payload));

        // Recovering = applying the journaled op; that also removes the draft.
        let op: Op = serde_json::from_value(drafts[0].payload.clone()).unwrap();
        apply_ops(&mut conn, &[op]).unwrap();
        assert!(load_drafts(&conn).unwrap().is_empty());
        assert!(
            load_data(&conn)
                .unwrap()
                .lessons
                .iter()
                .any(|l| l.title == "Edited before a crash")
        );
    }
}
