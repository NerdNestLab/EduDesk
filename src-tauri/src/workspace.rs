//! Teacher-made lesson templates, and the personal workspace: notes and to-dos linked to the
//! things they are about.

use std::collections::{BTreeMap, HashMap};

use rusqlite::{Connection, Transaction, params};

use crate::db::now;
use crate::error::{AppResult, invalid};
use crate::models::{EntityRef, LessonTemplate, Note, TemplatePart, Todo};

pub const COMPONENT_KINDS: &[&str] = &[
    "intro",
    "lecture",
    "activity",
    "assessment",
    "discussion",
    "break",
    "homework",
    "reflection",
];
pub const SECTION_KEYS: &[&str] = &[
    "preparation",
    "introduction",
    "content",
    "activities",
    "assessment",
    "homework",
    "reflection",
];
pub const LINK_KINDS: &[&str] = &["course", "unit", "lesson", "resource", "deadline", "event"];

// ───────────────────────────── templates ─────────────────────────────

pub fn load_templates(conn: &Connection) -> AppResult<Vec<LessonTemplate>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, description, parts_json, sections_json, objectives_json, position, updated_at
         FROM lesson_templates ORDER BY position, name COLLATE NOCASE, id",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, String>(3)?,
            r.get::<_, String>(4)?,
            r.get::<_, String>(5)?,
            r.get::<_, i64>(6)?,
            r.get::<_, String>(7)?,
        ))
    })?;
    let mut out = Vec::new();
    for row in rows {
        let (id, name, description, parts, sections, objectives, position, updated_at) = row?;
        out.push(LessonTemplate {
            id,
            name,
            description,
            parts: serde_json::from_str(&parts).unwrap_or_default(),
            sections: serde_json::from_str(&sections).unwrap_or_default(),
            objectives: serde_json::from_str(&objectives).unwrap_or_default(),
            position,
            updated_at,
        });
    }
    Ok(out)
}

pub fn upsert_template(tx: &Transaction, t: &LessonTemplate) -> AppResult<()> {
    if t.name.trim().is_empty() {
        return invalid("A template needs a name.");
    }
    if t.parts.is_empty() || t.parts.len() > 40 {
        return invalid("A template needs between 1 and 40 timeline parts.");
    }
    for p in &t.parts {
        if !COMPONENT_KINDS.contains(&p.kind.as_str()) {
            return invalid(format!("Unknown kind of timeline part: {}.", p.kind));
        }
        if !p.share.is_finite() || p.share <= 0.0 {
            return invalid("Every timeline part needs some of the class time.");
        }
    }
    // Shares are stored adding up to 1, whatever minutes the editor used.
    let total: f64 = t.parts.iter().map(|p| p.share).sum();
    let parts: Vec<TemplatePart> = t
        .parts
        .iter()
        .map(|p| TemplatePart {
            kind: p.kind.clone(),
            title: p.title.trim().to_string(),
            share: p.share / total,
        })
        .collect();
    let mut sections = BTreeMap::new();
    for (k, v) in &t.sections {
        if !SECTION_KEYS.contains(&k.as_str()) {
            return invalid(format!("Unknown lesson section: {k}."));
        }
        if !v.trim().is_empty() {
            sections.insert(k.clone(), v.clone());
        }
    }
    let objectives: Vec<&str> = t
        .objectives
        .iter()
        .map(|o| o.trim())
        .filter(|o| !o.is_empty())
        .collect();
    tx.execute(
        "INSERT INTO lesson_templates (id, name, description, parts_json, sections_json, objectives_json, position, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description,
           parts_json = excluded.parts_json, sections_json = excluded.sections_json,
           objectives_json = excluded.objectives_json, position = excluded.position, updated_at = excluded.updated_at",
        params![
            t.id,
            t.name.trim(),
            t.description.trim(),
            serde_json::to_string(&parts)?,
            serde_json::to_string(&sections)?,
            serde_json::to_string(&objectives)?,
            t.position,
            now()
        ],
    )?;
    Ok(())
}

// ───────────────────────────── links ─────────────────────────────

fn load_links(conn: &Connection, owner_kind: &str) -> AppResult<HashMap<String, Vec<EntityRef>>> {
    let mut out: HashMap<String, Vec<EntityRef>> = HashMap::new();
    let mut stmt = conn.prepare(
        "SELECT owner_id, target_kind, target_id FROM entity_links WHERE owner_kind = ?1 ORDER BY owner_id, position",
    )?;
    for row in stmt.query_map([owner_kind], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
        ))
    })? {
        let (owner, kind, id) = row?;
        out.entry(owner).or_default().push(EntityRef { kind, id });
    }
    Ok(out)
}

fn target_exists(tx: &Transaction, link: &EntityRef) -> AppResult<bool> {
    let sql = match link.kind.as_str() {
        "course" => "SELECT EXISTS (SELECT 1 FROM courses WHERE id = ?1)",
        "unit" => "SELECT EXISTS (SELECT 1 FROM curriculum_nodes WHERE id = ?1 AND kind = 'unit')",
        "lesson" => {
            "SELECT EXISTS (SELECT 1 FROM curriculum_nodes WHERE id = ?1 AND kind = 'lesson')"
        }
        "resource" => "SELECT EXISTS (SELECT 1 FROM resources WHERE id = ?1)",
        "deadline" => "SELECT EXISTS (SELECT 1 FROM deadlines WHERE id = ?1)",
        "event" => "SELECT EXISTS (SELECT 1 FROM calendar_events WHERE id = ?1)",
        _ => return invalid(format!("Notes and to-dos cannot link to a {}.", link.kind)),
    };
    Ok(tx.query_row(sql, [&link.id], |r| r.get(0))?)
}

/// Replace an owner's links. Links to things deleted for good in the meantime are dropped.
fn save_links(
    tx: &Transaction,
    owner_kind: &str,
    owner_id: &str,
    links: &[EntityRef],
) -> AppResult<()> {
    tx.execute(
        "DELETE FROM entity_links WHERE owner_kind = ?1 AND owner_id = ?2",
        params![owner_kind, owner_id],
    )?;
    for (i, l) in links.iter().enumerate() {
        if !LINK_KINDS.contains(&l.kind.as_str()) {
            return invalid(format!("Notes and to-dos cannot link to a {}.", l.kind));
        }
        if !target_exists(tx, l)? {
            continue;
        }
        tx.execute(
            "INSERT INTO entity_links (owner_kind, owner_id, target_kind, target_id, position)
             VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT DO NOTHING",
            params![owner_kind, owner_id, l.kind, l.id, i as i64],
        )?;
    }
    Ok(())
}

// ───────────────────────────── notes ─────────────────────────────

pub fn load_notes(conn: &Connection) -> AppResult<Vec<Note>> {
    let mut links = load_links(conn, "note")?;
    let mut stmt = conn.prepare(
        "SELECT id, title, body, pinned, created_at, updated_at FROM notes
         WHERE deleted_at IS NULL ORDER BY pinned DESC, updated_at DESC, id",
    )?;
    let notes = stmt
        .query_map([], |r| {
            Ok(Note {
                id: r.get(0)?,
                title: r.get(1)?,
                body: r.get(2)?,
                pinned: r.get(3)?,
                links: Vec::new(),
                created_at: r.get(4)?,
                updated_at: r.get(5)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(notes
        .into_iter()
        .map(|mut n| {
            n.links = links.remove(&n.id).unwrap_or_default();
            n
        })
        .collect())
}

pub fn upsert_note(tx: &Transaction, n: &Note) -> AppResult<()> {
    if n.title.trim().is_empty() && n.body.trim().is_empty() && n.links.is_empty() {
        // An empty note is not worth a row; an existing one keeps its last content.
        let exists: bool = tx.query_row(
            "SELECT EXISTS (SELECT 1 FROM notes WHERE id = ?1)",
            [&n.id],
            |r| r.get(0),
        )?;
        if !exists {
            return Ok(());
        }
    }
    if n.body.len() > 2_000_000 {
        return invalid("A note can hold up to 2 million characters.");
    }
    tx.execute(
        "INSERT INTO notes (id, title, body, pinned, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(id) DO UPDATE SET title = excluded.title, body = excluded.body, pinned = excluded.pinned,
           updated_at = excluded.updated_at",
        params![n.id, n.title.trim(), n.body, n.pinned, now()],
    )?;
    save_links(tx, "note", &n.id, &n.links)
}

// ───────────────────────────── to-dos ─────────────────────────────

pub fn load_todos(conn: &Connection) -> AppResult<Vec<Todo>> {
    let mut links = load_links(conn, "todo")?;
    let mut stmt = conn.prepare(
        "SELECT id, text, due_date, done_at IS NOT NULL, position, created_at FROM todos
         ORDER BY done_at IS NOT NULL, position, created_at, id",
    )?;
    let todos = stmt
        .query_map([], |r| {
            Ok(Todo {
                id: r.get(0)?,
                text: r.get(1)?,
                due: r.get(2)?,
                done: r.get(3)?,
                position: r.get(4)?,
                links: Vec::new(),
                created_at: r.get(5)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(todos
        .into_iter()
        .map(|mut t| {
            t.links = links.remove(&t.id).unwrap_or_default();
            t
        })
        .collect())
}

pub fn upsert_todo(tx: &Transaction, t: &Todo) -> AppResult<()> {
    if t.text.trim().is_empty() {
        return invalid("A to-do needs some text.");
    }
    if let Some(d) = &t.due
        && chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").is_err()
    {
        return invalid("A to-do's due date must be a date (YYYY-MM-DD).");
    }
    let ts = now();
    tx.execute(
        "INSERT INTO todos (id, text, due_date, done_at, position, updated_at)
         VALUES (?1, ?2, ?3, CASE WHEN ?4 THEN ?6 END, ?5, ?6)
         ON CONFLICT(id) DO UPDATE SET text = excluded.text, due_date = excluded.due_date,
           done_at = CASE WHEN ?4 THEN COALESCE(todos.done_at, ?6) END,
           position = excluded.position, updated_at = excluded.updated_at",
        params![t.id, t.text.trim(), t.due, t.done, t.position, ts],
    )?;
    save_links(tx, "todo", &t.id, &t.links)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{Op, WorkspaceData};
    use crate::repo::tests::{open_temp, sample};
    use crate::repo::{apply_ops, import, load_data};

    fn template() -> LessonTemplate {
        LessonTemplate {
            id: "t1".into(),
            name: " Lab with pre-lab quiz ".into(),
            description: "".into(),
            parts: vec![
                TemplatePart {
                    kind: "assessment".into(),
                    title: "Pre-lab quiz".into(),
                    share: 10.0,
                },
                TemplatePart {
                    kind: "activity".into(),
                    title: "Lab work".into(),
                    share: 30.0,
                },
            ],
            sections: BTreeMap::from([
                ("preparation".into(), "Goggles, gloves".into()),
                ("homework".into(), "  ".into()),
            ]),
            objectives: vec!["Measure enzyme activity".into(), "".into()],
            position: 0,
            updated_at: String::new(),
        }
    }

    #[test]
    fn templates_are_normalised_and_checked() {
        let (_d, mut conn) = open_temp();
        apply_ops(
            &mut conn,
            &[Op::UpsertTemplate {
                template: template(),
            }],
        )
        .unwrap();
        let t = &load_data(&conn).unwrap().templates[0];
        assert_eq!(t.name, "Lab with pre-lab quiz");
        assert_eq!(
            t.parts.iter().map(|p| p.share).collect::<Vec<_>>(),
            vec![0.25, 0.75]
        );
        assert_eq!(t.sections.len(), 1, "empty starters are not kept");
        assert_eq!(t.objectives, vec!["Measure enzyme activity"]);

        let mut bad = template();
        bad.parts[0].kind = "nap".into();
        assert!(apply_ops(&mut conn, &[Op::UpsertTemplate { template: bad }]).is_err());
        let mut bad = template();
        bad.sections.insert("gossip".into(), "x".into());
        assert!(apply_ops(&mut conn, &[Op::UpsertTemplate { template: bad }]).is_err());
        let mut bad = template();
        bad.parts[1].share = 0.0;
        assert!(apply_ops(&mut conn, &[Op::UpsertTemplate { template: bad }]).is_err());

        apply_ops(&mut conn, &[Op::DeleteTemplate { id: "t1".into() }]).unwrap();
        assert!(load_data(&conn).unwrap().templates.is_empty());
    }

    #[test]
    fn notes_and_todos_keep_links_until_the_target_is_gone() {
        let (_d, mut conn) = open_temp();
        import(&mut conn, &sample(), false).unwrap();
        let data = load_data(&conn).unwrap();
        let lesson = data.lessons[0].id.clone();
        let course = data.courses[0].id.clone();
        let note = Note {
            id: "n1".into(),
            title: "Ideas".into(),
            body: "Use the lava lamp demo".into(),
            pinned: true,
            links: vec![
                EntityRef {
                    kind: "lesson".into(),
                    id: lesson.clone(),
                },
                EntityRef {
                    kind: "course".into(),
                    id: course.clone(),
                },
                EntityRef {
                    kind: "resource".into(),
                    id: "never-existed".into(),
                },
            ],
            created_at: String::new(),
            updated_at: String::new(),
        };
        let todo = Todo {
            id: "td1".into(),
            text: "Book the lab".into(),
            due: Some("2027-01-15".into()),
            done: false,
            position: 0,
            links: vec![EntityRef {
                kind: "lesson".into(),
                id: lesson.clone(),
            }],
            created_at: String::new(),
        };
        apply_ops(
            &mut conn,
            &[
                Op::UpsertNote { note: note.clone() },
                Op::UpsertTodo { todo: todo.clone() },
            ],
        )
        .unwrap();
        let data = load_data(&conn).unwrap();
        assert_eq!(
            data.notes[0].links.len(),
            2,
            "links to missing things are dropped"
        );
        assert_eq!(data.todos[0].due.as_deref(), Some("2027-01-15"));
        assert!(
            crate::search::search(&conn, "lava", 5)
                .unwrap()
                .iter()
                .any(|h| h.id == "n1")
        );

        // Done keeps its first completion time; undone clears it.
        let done = Todo {
            done: true,
            ..todo.clone()
        };
        apply_ops(&mut conn, &[Op::UpsertTodo { todo: done }]).unwrap();
        assert!(load_data(&conn).unwrap().todos[0].done);

        // A trashed lesson keeps the link (for the restore); deleted for good, it goes.
        crate::trash::move_to_trash(&mut conn, crate::trash::Kind::Lesson, &lesson).unwrap();
        assert_eq!(load_data(&conn).unwrap().notes[0].links.len(), 2);
        crate::trash::delete_forever(&mut conn, crate::trash::Kind::Lesson, &lesson).unwrap();
        let data = load_data(&conn).unwrap();
        assert_eq!(
            data.notes[0].links,
            vec![EntityRef {
                kind: "course".into(),
                id: course
            }]
        );
        assert!(data.todos[0].links.is_empty());

        // Notes go through the Trash; to-dos are deleted at once.
        crate::trash::move_to_trash(&mut conn, crate::trash::Kind::Note, "n1").unwrap();
        assert!(load_data(&conn).unwrap().notes.is_empty());
        assert!(crate::search::search(&conn, "lava", 5).unwrap().is_empty());
        crate::trash::restore(&mut conn, crate::trash::Kind::Note, "n1").unwrap();
        assert_eq!(load_data(&conn).unwrap().notes.len(), 1);
        apply_ops(&mut conn, &[Op::DeleteTodo { id: "td1".into() }]).unwrap();
        let left: i64 = conn
            .query_row(
                "SELECT count(*) FROM entity_links WHERE owner_kind = 'todo'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(left, 0);

        let bad = Todo {
            due: Some("15/01/2027".into()),
            ..todo
        };
        assert!(apply_ops(&mut conn, &[Op::UpsertTodo { todo: bad }]).is_err());
    }

    #[test]
    fn sample_notes_and_todos_leave_with_the_samples() {
        let (_d, mut conn) = open_temp();
        let mut data: WorkspaceData = sample();
        data.notes.push(Note {
            id: "sn".into(),
            title: "Sample".into(),
            body: "x".into(),
            pinned: false,
            links: vec![],
            created_at: String::new(),
            updated_at: String::new(),
        });
        data.todos.push(Todo {
            id: "st".into(),
            text: "Sample".into(),
            due: None,
            done: false,
            position: 0,
            links: vec![],
            created_at: String::new(),
        });
        import(&mut conn, &data, true).unwrap();
        assert!(crate::repo::has_sample_data(&conn).unwrap());
        let loaded = load_data(&conn).unwrap();
        assert_eq!((loaded.notes.len(), loaded.todos.len()), (1, 1));
        crate::repo::remove_sample(&mut conn).unwrap();
        let loaded = load_data(&conn).unwrap();
        assert!(loaded.notes.is_empty() && loaded.todos.is_empty());
    }
}
