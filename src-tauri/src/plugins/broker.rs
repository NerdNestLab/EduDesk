//! The permission broker: every request a plugin makes comes through `call`, which checks that the
//! plugin may run, limits the rate, checks the permission, does the work and records the request.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use serde_json::{Map, Value, json};

use super::{API_VERSION, audit, get, settings, stopped_reason};
use crate::error::AppError;
use crate::models::{Lesson, LessonSections, Objective, SECTION_KINDS};
use crate::students::hide_students;

/// Largest request a plugin may send (its parameters as JSON).
pub const MAX_REQUEST: usize = 256 * 1024;
/// Largest value a plugin may store under one key, and all its values together.
pub const MAX_VALUE: usize = 256 * 1024;
pub const MAX_STORAGE: i64 = 5 * 1024 * 1024;
pub const MAX_KEYS: i64 = 1_000;

/// An answer a plugin receives when its request fails: `{ code, message }`.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PluginError {
    pub code: &'static str,
    pub message: String,
}

impl PluginError {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

impl From<AppError> for PluginError {
    fn from(e: AppError) -> Self {
        match e {
            AppError::Validation(m) => Self::new("invalid", m),
            AppError::NotFound(m) => Self::new("not_found", format!("not found: {m}")),
            AppError::ReadOnly(_) => {
                Self::new("unavailable", "EduDesk cannot save changes right now.")
            }
            other => {
                log::warn!("plugin request failed: {other}");
                Self::new("unavailable", "EduDesk could not do this right now.")
            }
        }
    }
}

type Answer = Result<Value, PluginError>;

// ───────────────────────────── rate limits ─────────────────────────────

/// Kinds of request with their own limit: (burst, refill interval).
fn limit_of(class: &str) -> (f64, Duration) {
    match class {
        // Any request: 40 at once, then 20 a second.
        "any" => (40.0, Duration::from_millis(50)),
        // Adding lessons: 5 at once, then one every 6 seconds.
        "write" => (5.0, Duration::from_secs(6)),
        // Messages to the teacher: 3 at once, then one every 10 seconds.
        "notify" => (3.0, Duration::from_secs(10)),
        // Reports of what the sandbox blocked: 5, then one every 6 seconds.
        _ => (5.0, Duration::from_secs(6)),
    }
}

struct Bucket {
    tokens: f64,
    at: Instant,
}

/// Token buckets per plugin and kind of request. Kept in memory: limits start fresh each run.
#[derive(Default)]
pub struct Limiter {
    buckets: Mutex<HashMap<(String, &'static str), Bucket>>,
    /// When a "too many requests" entry was last written to a plugin's log (at most one in 10 s).
    logged: Mutex<HashMap<String, Instant>>,
}

impl Limiter {
    /// Take one request from the bucket; `false` when it is empty.
    pub fn allow(&self, plugin: &str, class: &'static str, now: Instant) -> bool {
        let (burst, every) = limit_of(class);
        let mut b = self.buckets.lock().unwrap_or_else(|p| p.into_inner());
        let bucket = b.entry((plugin.to_string(), class)).or_insert(Bucket {
            tokens: burst,
            at: now,
        });
        let gained = now.saturating_duration_since(bucket.at).as_secs_f64() / every.as_secs_f64();
        bucket.tokens = (bucket.tokens + gained).min(burst);
        bucket.at = now;
        if bucket.tokens >= 1.0 {
            bucket.tokens -= 1.0;
            true
        } else {
            false
        }
    }

    fn should_log(&self, plugin: &str, now: Instant) -> bool {
        let mut l = self.logged.lock().unwrap_or_else(|p| p.into_inner());
        match l.get(plugin) {
            Some(at) if now.saturating_duration_since(*at) < Duration::from_secs(10) => false,
            _ => {
                l.insert(plugin.to_string(), now);
                true
            }
        }
    }
}

// ───────────────────────────── methods ─────────────────────────────

/// The permission a method needs (`None` = none) and its rate class, or `None` if unknown.
pub fn method_info(method: &str) -> Option<(Option<&'static str>, &'static str)> {
    Some(match method {
        "app.info" => (None, "any"),
        "sandbox.violation" => (None, "report"),
        "courses.list" | "courses.outcomes" | "courses.units" => (Some("courses:read"), "any"),
        "lessons.list" | "lessons.get" => (Some("lessons:read"), "any"),
        "lessons.create" => (Some("lessons:write"), "write"),
        "storage.get" | "storage.set" | "storage.delete" | "storage.keys" => {
            (Some("storage"), "any")
        }
        "ui.notify" => (Some("notifications"), "notify"),
        _ => return None,
    })
}

/// Handle one request from plugin `id`. Every request is recorded in the plugin's log, with what
/// was asked and what happened, never the data.
pub fn call(
    conn: &mut Connection,
    limiter: &Limiter,
    id: &str,
    method: &str,
    params: Value,
) -> Answer {
    call_at(conn, limiter, id, method, params, Instant::now())
}

pub fn call_at(
    conn: &mut Connection,
    limiter: &Limiter,
    id: &str,
    method: &str,
    params: Value,
    now: Instant,
) -> Answer {
    let row = get(conn, id)?
        .ok_or_else(|| PluginError::new("stopped", "This plugin is not installed."))?;
    let shown: String = method
        .chars()
        .filter(|c| c.is_ascii_graphic())
        .take(40)
        .collect();
    let Some((permission, class)) = method_info(method) else {
        audit(conn, id, &shown, "error", "unknown request")?;
        return Err(PluginError::new(
            "unknown_method",
            format!("EduDesk has no request called \"{shown}\"."),
        ));
    };
    if let Some(why) = stopped_reason(&row, settings(conn)?) {
        audit(conn, id, method, "blocked", why)?;
        return Err(PluginError::new("stopped", why));
    }
    if !limiter.allow(id, "any", now) || (class != "any" && !limiter.allow(id, class, now)) {
        if limiter.should_log(id, now) {
            audit(
                conn,
                id,
                method,
                "limited",
                "too many requests; later ones refused for a moment",
            )?;
        }
        return Err(PluginError::new(
            "rate_limited",
            "Too many requests; wait a moment and try again.",
        ));
    }
    if let Some(p) = permission
        && !row.granted.iter().any(|g| g == p)
    {
        audit(conn, id, method, "denied", &format!("needs {p}"))?;
        return Err(PluginError::new(
            "permission_denied",
            format!("This plugin is not allowed to do this (it needs the \"{p}\" permission)."),
        ));
    }
    let params = match params {
        Value::Null => Map::new(),
        Value::Object(m) => m,
        _ => {
            audit(conn, id, method, "error", "parameters are not an object")?;
            return Err(PluginError::new("invalid", "Parameters must be an object."));
        }
    };
    if serde_json::to_string(&params)
        .map(|s| s.len())
        .unwrap_or(usize::MAX)
        > MAX_REQUEST
    {
        audit(conn, id, method, "error", "request too large")?;
        return Err(PluginError::new("invalid", "The request is too large."));
    }
    let result = dispatch(conn, &row, method, &params);
    match &result {
        Ok((_, detail)) => audit(conn, id, method, "ok", detail)?,
        Err(e) => audit(conn, id, method, "error", &e.message)?,
    }
    result.map(|(v, _)| v)
}

/// The answer and a short note for the log (counts and ids, never content).
type Done = Result<(Value, String), PluginError>;

fn dispatch(conn: &mut Connection, row: &super::Row, method: &str, p: &Map<String, Value>) -> Done {
    match method {
        "app.info" => Ok((
            json!({
                "apiVersion": API_VERSION,
                "appVersion": env!("CARGO_PKG_VERSION"),
                "id": row.id,
                "name": row.name,
                "version": row.version,
                "permissions": row.granted,
            }),
            String::new(),
        )),
        "sandbox.violation" => {
            let directive = text(p, "directive", 60).unwrap_or_default();
            let blocked = text(p, "blocked", 300).unwrap_or_default();
            // Only where it tried to reach, never the full address (it may carry data).
            let place = blocked
                .split_once("://")
                .map(|(scheme, rest)| {
                    format!(
                        "{scheme}://{}",
                        rest.split(['/', '?', '#']).next().unwrap_or("")
                    )
                })
                .unwrap_or_else(|| blocked.chars().take(40).collect());
            audit(
                conn,
                &row.id,
                "sandbox",
                "blocked",
                &format!("{directive} {place}"),
            )?;
            Ok((Value::Null, String::new()))
        }
        "courses.list" => courses_list(conn),
        "courses.outcomes" => course_outcomes(conn, &required(p, "courseId")?),
        "courses.units" => course_units(conn, &required(p, "courseId")?),
        "lessons.list" => lessons_list(conn, &required(p, "courseId")?),
        "lessons.get" => lesson_get(conn, &required(p, "lessonId")?),
        "lessons.create" => lesson_create(conn, &row.name, p),
        "storage.get" => {
            let key = key(p)?;
            let v: Option<String> = conn
                .query_row(
                    "SELECT value_json FROM plugin_kv WHERE plugin_id = ?1 AND key = ?2",
                    params![row.id, key],
                    |r| r.get(0),
                )
                .optional()
                .map_err(AppError::from)?;
            let v = v
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or(Value::Null);
            Ok((v, String::new()))
        }
        "storage.set" => storage_set(conn, &row.id, p),
        "storage.delete" => {
            let key = key(p)?;
            let n = conn
                .execute(
                    "DELETE FROM plugin_kv WHERE plugin_id = ?1 AND key = ?2",
                    params![row.id, key],
                )
                .map_err(AppError::from)?;
            Ok((json!(n > 0), String::new()))
        }
        "storage.keys" => {
            let mut stmt = conn
                .prepare("SELECT key FROM plugin_kv WHERE plugin_id = ?1 ORDER BY key")
                .map_err(AppError::from)?;
            let keys = stmt
                .query_map([&row.id], |r| r.get::<_, String>(0))
                .and_then(|r| r.collect::<Result<Vec<_>, _>>())
                .map_err(AppError::from)?;
            let n = keys.len();
            Ok((json!(keys), format!("{n} key(s)")))
        }
        "ui.notify" => {
            let Some(t) = text(p, "text", 200).filter(|t| !t.is_empty()) else {
                return Err(PluginError::new(
                    "invalid",
                    "A message needs text (at most 200 characters).",
                ));
            };
            let tone = p
                .get("tone")
                .and_then(Value::as_str)
                .filter(|t| matches!(*t, "info" | "success" | "warning"))
                .unwrap_or("info");
            // The window shows it, under the plugin's name.
            Ok((json!({ "text": t, "tone": tone }), String::new()))
        }
        _ => Err(PluginError::new("unknown_method", "Unknown request.")),
    }
}

// ───────────────────────────── parameters ─────────────────────────────

fn text(p: &Map<String, Value>, k: &str, max: usize) -> Option<String> {
    let s = p.get(k)?.as_str()?;
    Some(
        s.chars()
            .filter(|c| !c.is_control() || *c == '\n' || *c == '\t')
            .take(max)
            .collect::<String>()
            .trim()
            .to_string(),
    )
}

fn required(p: &Map<String, Value>, k: &str) -> Result<String, PluginError> {
    match p.get(k).and_then(Value::as_str) {
        Some(s) if !s.is_empty() && s.len() <= 100 => Ok(s.to_string()),
        _ => Err(PluginError::new("invalid", format!("\"{k}\" is required."))),
    }
}

fn key(p: &Map<String, Value>) -> Result<String, PluginError> {
    match p.get("key").and_then(Value::as_str) {
        Some(k)
            if !k.is_empty() && k.chars().count() <= 128 && !k.chars().any(char::is_control) =>
        {
            Ok(k.to_string())
        }
        _ => Err(PluginError::new("invalid", "A key is 1 to 128 characters.")),
    }
}

fn mask(conn: &Connection, texts: &mut [&mut String]) -> Result<(), PluginError> {
    hide_students(conn, texts)?;
    Ok(())
}

fn live_course(conn: &Connection, id: &str) -> Result<(), PluginError> {
    let ok: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM courses WHERE id = ?1 AND deleted_at IS NULL",
            [id],
            |r| r.get(0),
        )
        .optional()
        .map_err(AppError::from)?;
    ok.map(|_| ())
        .ok_or_else(|| PluginError::new("not_found", "That course does not exist."))
}

// ───────────────────────────── courses ─────────────────────────────

fn courses_list(conn: &Connection) -> Done {
    let mut stmt = conn
        .prepare(
            "SELECT c.id, c.code, c.name, t.name, c.is_master, c.archived_at IS NOT NULL
             FROM courses c LEFT JOIN terms t ON t.id = c.term_id
             WHERE c.deleted_at IS NULL ORDER BY c.is_master, c.position, c.name",
        )
        .map_err(AppError::from)?;
    let mut rows: Vec<(String, String, String, Option<String>, bool, bool)> = stmt
        .query_map([], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
            ))
        })
        .and_then(|r| r.collect::<Result<Vec<_>, _>>())
        .map_err(AppError::from)?;
    {
        let mut texts: Vec<&mut String> = Vec::new();
        for r in rows.iter_mut() {
            texts.push(&mut r.1);
            texts.push(&mut r.2);
        }
        mask(conn, &mut texts)?;
    }
    let n = rows.len();
    let out: Vec<Value> = rows
        .into_iter()
        .map(|(id, code, name, term, master, archived)| {
            json!({ "id": id, "code": code, "name": name, "term": term, "master": master, "archived": archived })
        })
        .collect();
    Ok((json!(out), format!("{n} course(s)")))
}

fn course_outcomes(conn: &Connection, course: &str) -> Done {
    live_course(conn, course)?;
    let mut stmt = conn
        .prepare("SELECT id, code, text FROM outcomes WHERE course_id = ?1 ORDER BY position")
        .map_err(AppError::from)?;
    let mut rows: Vec<(String, String, String)> = stmt
        .query_map([course], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .and_then(|r| r.collect::<Result<Vec<_>, _>>())
        .map_err(AppError::from)?;
    {
        let mut texts: Vec<&mut String> = rows.iter_mut().map(|r| &mut r.2).collect();
        mask(conn, &mut texts)?;
    }
    let n = rows.len();
    let out: Vec<Value> = rows
        .into_iter()
        .map(|(id, code, text)| json!({ "id": id, "code": code, "text": text }))
        .collect();
    Ok((json!(out), format!("course {course}: {n} outcome(s)")))
}

fn course_units(conn: &Connection, course: &str) -> Done {
    live_course(conn, course)?;
    let mut stmt = conn
        .prepare(
            "SELECT id, parent_id, kind, title FROM curriculum_nodes
             WHERE course_id = ?1 AND kind IN ('unit','chapter') AND deleted_at IS NULL
             ORDER BY kind = 'chapter', position",
        )
        .map_err(AppError::from)?;
    let mut rows: Vec<(String, Option<String>, String, String)> = stmt
        .query_map([course], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })
        .and_then(|r| r.collect::<Result<Vec<_>, _>>())
        .map_err(AppError::from)?;
    {
        let mut texts: Vec<&mut String> = rows.iter_mut().map(|r| &mut r.3).collect();
        mask(conn, &mut texts)?;
    }
    let units: Vec<Value> = rows
        .iter()
        .filter(|r| r.2 == "unit")
        .map(|u| {
            let chapters: Vec<Value> = rows
                .iter()
                .filter(|c| c.2 == "chapter" && c.1.as_deref() == Some(u.0.as_str()))
                .map(|c| json!({ "id": c.0, "title": c.3 }))
                .collect();
            json!({ "id": u.0, "title": u.3, "chapters": chapters })
        })
        .collect();
    let n = units.len();
    Ok((json!(units), format!("course {course}: {n} unit(s)")))
}

// ───────────────────────────── lessons ─────────────────────────────

fn lessons_list(conn: &Connection, course: &str) -> Done {
    live_course(conn, course)?;
    let mut stmt = conn
        .prepare(
            "SELECT n.id, n.title, l.status, l.planned_date, l.planned_minutes,
                    CASE p.kind WHEN 'unit' THEN p.id WHEN 'chapter' THEN gp.id END,
                    CASE p.kind WHEN 'unit' THEN p.title WHEN 'chapter' THEN gp.title END,
                    CASE p.kind WHEN 'chapter' THEN p.id END,
                    CASE p.kind WHEN 'chapter' THEN p.title END
             FROM curriculum_nodes n
             JOIN lessons l ON l.id = n.id
             LEFT JOIN curriculum_nodes p ON p.id = n.parent_id
             LEFT JOIN curriculum_nodes gp ON gp.id = p.parent_id
             WHERE n.course_id = ?1 AND n.kind = 'lesson' AND n.deleted_at IS NULL
               AND (p.id IS NULL OR p.deleted_at IS NULL) AND (gp.id IS NULL OR gp.deleted_at IS NULL)
             ORDER BY COALESCE(CASE p.kind WHEN 'unit' THEN p.position WHEN 'chapter' THEN gp.position END, -1),
                      COALESCE(CASE p.kind WHEN 'chapter' THEN p.position END, -1), n.position",
        )
        .map_err(AppError::from)?;
    type R = (
        String,
        String,
        String,
        Option<String>,
        i64,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
    );
    let mut rows: Vec<R> = stmt
        .query_map([course], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
                r.get(6)?,
                r.get(7)?,
                r.get(8)?,
            ))
        })
        .and_then(|r| r.collect::<Result<Vec<_>, _>>())
        .map_err(AppError::from)?;
    {
        let mut texts: Vec<&mut String> = Vec::new();
        for r in rows.iter_mut() {
            texts.push(&mut r.1);
            if let Some(u) = r.6.as_mut() {
                texts.push(u);
            }
            if let Some(c) = r.8.as_mut() {
                texts.push(c);
            }
        }
        mask(conn, &mut texts)?;
    }
    let n = rows.len();
    let out: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({ "id": r.0, "title": r.1, "status": r.2, "date": r.3, "minutes": r.4,
                    "unitId": r.5, "unit": r.6, "chapterId": r.7, "chapter": r.8 })
        })
        .collect();
    Ok((json!(out), format!("course {course}: {n} lesson(s)")))
}

/// One lesson's plan. Not shared: the teacher's private notes and after-class reflection.
fn lesson_get(conn: &Connection, lesson: &str) -> Done {
    let head: Option<(String, String, String, Option<String>, i64)> = conn
        .query_row(
            "SELECT n.course_id, n.title, l.status, l.planned_date, l.planned_minutes
             FROM curriculum_nodes n JOIN lessons l ON l.id = n.id
             JOIN courses c ON c.id = n.course_id
             WHERE n.id = ?1 AND n.deleted_at IS NULL AND c.deleted_at IS NULL",
            [lesson],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()
        .map_err(AppError::from)?;
    let Some((course, mut title, status, date, minutes)) = head else {
        return Err(PluginError::new("not_found", "That lesson does not exist."));
    };
    let q = |sql: &str| -> Result<Vec<(String, String, String)>, PluginError> {
        let mut stmt = conn.prepare(sql).map_err(AppError::from)?;
        stmt.query_map([lesson], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .and_then(|r| r.collect::<Result<Vec<_>, _>>())
            .map_err(|e| AppError::from(e).into())
    };
    let mut objectives = q(
        "SELECT text, bloom_level, COALESCE(outcome_id, '') FROM lesson_objectives WHERE lesson_id = ?1 ORDER BY position",
    )?;
    let mut sections = q(
        "SELECT kind, title, COALESCE(content_text, '') FROM lesson_sections
         WHERE lesson_id = ?1 AND kind <> 'reflection' AND COALESCE(content_text, '') <> '' ORDER BY position",
    )?;
    let mut steps = q(
        "SELECT kind, title, CAST(minutes AS TEXT) FROM lesson_components WHERE lesson_id = ?1 ORDER BY position",
    )?;
    {
        let mut texts: Vec<&mut String> = vec![&mut title];
        texts.extend(objectives.iter_mut().map(|o| &mut o.0));
        for s in sections.iter_mut() {
            texts.push(&mut s.1);
            texts.push(&mut s.2);
        }
        texts.extend(steps.iter_mut().map(|s| &mut s.1));
        mask(conn, &mut texts)?;
    }
    let out = json!({
        "id": lesson, "courseId": course, "title": title, "status": status, "date": date, "minutes": minutes,
        "objectives": objectives.into_iter().map(|(text, bloom, outcome)| json!({
            "text": text, "bloom": bloom, "outcomeId": if outcome.is_empty() { Value::Null } else { json!(outcome) }
        })).collect::<Vec<_>>(),
        "sections": sections.into_iter().map(|(kind, title, text)| json!({ "kind": kind, "title": title, "text": text })).collect::<Vec<_>>(),
        "timeline": steps.into_iter().map(|(kind, title, minutes)| json!({
            "kind": kind, "title": title, "minutes": minutes.parse::<i64>().unwrap_or(0)
        })).collect::<Vec<_>>(),
    });
    Ok((out, format!("lesson {lesson}")))
}

/// Add a new draft lesson. Plugins can never change or delete lessons that exist.
fn lesson_create(conn: &mut Connection, plugin_name: &str, p: &Map<String, Value>) -> Done {
    let course = required(p, "courseId")?;
    let opt_id = |k: &str| -> Result<Option<String>, PluginError> {
        match p.get(k) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) if !s.is_empty() && s.len() <= 100 => Ok(Some(s.clone())),
            _ => Err(PluginError::new(
                "invalid",
                format!("\"{k}\" must be an id."),
            )),
        }
    };
    let unit_id = opt_id("unitId")?;
    let chapter_id = opt_id("chapterId")?;
    let title = text(p, "title", 200).unwrap_or_default();
    if title.is_empty() {
        return Err(PluginError::new(
            "invalid",
            "A lesson needs a title (at most 200 characters).",
        ));
    }
    let session: Option<i64> = conn
        .query_row(
            "SELECT session_minutes FROM courses WHERE id = ?1 AND deleted_at IS NULL",
            [&course],
            |r| r.get(0),
        )
        .optional()
        .map_err(AppError::from)?;
    let Some(session) = session else {
        return Err(PluginError::new("not_found", "That course does not exist."));
    };
    let minutes = match p.get("minutes") {
        None | Some(Value::Null) => session,
        Some(v) => match v.as_i64() {
            Some(m) if (5..=600).contains(&m) => m,
            _ => return Err(PluginError::new("invalid", "\"minutes\" must be 5 to 600.")),
        },
    };
    let mut objectives = Vec::new();
    if let Some(list) = p.get("objectives") {
        let Some(list) = list.as_array().filter(|l| l.len() <= 20) else {
            return Err(PluginError::new(
                "invalid",
                "\"objectives\" must be a list of at most 20 texts.",
            ));
        };
        for o in list {
            let t: String = o
                .as_str()
                .unwrap_or("")
                .chars()
                .filter(|c| !c.is_control())
                .take(500)
                .collect();
            if !t.trim().is_empty() {
                objectives.push(Objective {
                    id: crate::ai::new_id("obj"),
                    text: t.trim().to_string(),
                    bloom: "understand".into(),
                    outcome_id: None,
                    origin: None,
                });
            }
        }
    }
    let mut sections = LessonSections::default();
    if let Some(given) = p.get("sections") {
        let Some(given) = given.as_object() else {
            return Err(PluginError::new(
                "invalid",
                "\"sections\" must map section kinds to text.",
            ));
        };
        for (kind, v) in given {
            if kind == "reflection" || !SECTION_KINDS.iter().any(|(k, _)| k == kind) {
                return Err(PluginError::new(
                    "invalid",
                    format!(
                        "\"{}\" is not a section a plugin can fill.",
                        kind.chars().take(30).collect::<String>()
                    ),
                ));
            }
            let t: String = v
                .as_str()
                .unwrap_or("")
                .chars()
                .filter(|c| !c.is_control() || *c == '\n' || *c == '\t')
                .take(20_000)
                .collect();
            sections.set(kind, t);
        }
    }
    let lesson = Lesson {
        id: crate::ai::new_id("lesson"),
        course_id: course.clone(),
        unit_id,
        chapter_id,
        title: title.clone(),
        date: None,
        duration_minutes: minutes,
        status: "draft".into(),
        objectives,
        components: Vec::new(),
        sections,
        section_origins: Default::default(),
        resources: Vec::new(),
        updated_at: String::new(),
    };
    let tx = conn.transaction().map_err(AppError::from)?;
    crate::repo::upsert_lesson(&tx, &lesson)?;
    crate::search::reindex(&tx, crate::search::Kind::Lesson, &lesson.id)?;
    tx.commit().map_err(AppError::from)?;
    log::info!("plugin {plugin_name} added a draft lesson");
    Ok((
        json!({ "lessonId": lesson.id, "courseId": course, "title": title }),
        format!("added draft lesson {} to course {course}", lesson.id),
    ))
}

// ───────────────────────────── storage ─────────────────────────────

fn storage_set(conn: &Connection, plugin: &str, p: &Map<String, Value>) -> Done {
    let key = key(p)?;
    let value = p.get("value").cloned().unwrap_or(Value::Null);
    let raw = serde_json::to_string(&value).map_err(AppError::from)?;
    if raw.len() > MAX_VALUE {
        return Err(PluginError::new(
            "invalid",
            format!("A value can be at most {} KB.", MAX_VALUE / 1024),
        ));
    }
    let (keys, bytes, had): (i64, i64, i64) = conn
        .query_row(
            "SELECT COUNT(*), COALESCE(SUM(length(key) + length(value_json)), 0),
                    COALESCE(SUM(CASE WHEN key = ?2 THEN length(key) + length(value_json) END), -1)
             FROM plugin_kv WHERE plugin_id = ?1",
            params![plugin, key],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(AppError::from)?;
    let new_keys = if had >= 0 { keys } else { keys + 1 };
    let new_bytes = bytes - had.max(0) + (key.len() + raw.len()) as i64;
    if new_keys > MAX_KEYS {
        return Err(PluginError::new(
            "storage_full",
            format!("A plugin can keep at most {MAX_KEYS} keys."),
        ));
    }
    if new_bytes > MAX_STORAGE {
        return Err(PluginError::new(
            "storage_full",
            format!(
                "A plugin can keep at most {} MB.",
                MAX_STORAGE / 1024 / 1024
            ),
        ));
    }
    conn.execute(
        "INSERT INTO plugin_kv (plugin_id, key, value_json, updated_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(plugin_id, key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
        params![plugin, key, raw, crate::db::now()],
    )
    .map_err(AppError::from)?;
    Ok((Value::Null, format!("{} bytes", raw.len())))
}
