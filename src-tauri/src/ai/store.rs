//! AI tables: provider profiles, task routes, private terms, settings, usage and proposals.

use std::collections::BTreeMap;

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use super::{DataClass, Locality, ProviderKind, TASKS, new_id};
use crate::db::now;
use crate::error::{AppResult, invalid};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub kind: ProviderKind,
    #[serde(default)]
    pub base_url: Option<String>,
    #[serde(default)]
    pub default_model: String,
    #[serde(default = "yes")]
    pub enabled: bool,
    #[serde(default)]
    pub allowed_classes: Vec<DataClass>,
    /// Set by EduDesk only (last four characters of the stored key).
    #[serde(default)]
    pub key_hint: Option<String>,
    #[serde(default)]
    pub position: i64,
}

fn yes() -> bool {
    true
}

impl Profile {
    /// The address requests go to.
    pub fn endpoint(&self) -> Option<String> {
        self.base_url
            .as_deref()
            .map(str::trim)
            .filter(|u| !u.is_empty())
            .map(|u| u.trim_end_matches('/').to_string())
            .or_else(|| self.kind.default_base_url().map(String::from))
    }

    /// Local when the endpoint is this computer (Ollama, LM Studio) or the test provider.
    pub fn locality(&self) -> Locality {
        if self.kind == ProviderKind::Mock {
            return Locality::Local;
        }
        match self.endpoint() {
            Some(url) if is_local_url(&url) => Locality::Local,
            _ => Locality::Remote,
        }
    }
}

pub fn is_local_url(url: &str) -> bool {
    let rest = url
        .strip_prefix("http://")
        .or_else(|| url.strip_prefix("https://"))
        .unwrap_or(url);
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host = if let Some(v6) = authority.strip_prefix('[') {
        v6.split(']').next().unwrap_or("")
    } else {
        authority.rsplit_once(':').map_or(authority, |(h, _)| h)
    }
    .to_ascii_lowercase();
    host == "localhost" || host.ends_with(".localhost") || host == "::1" || host.starts_with("127.")
}

/// Data classes a new profile allows: everything except student data.
pub fn default_classes() -> Vec<DataClass> {
    DataClass::ALL
        .into_iter()
        .filter(|c| {
            !matches!(
                c,
                DataClass::StudentAggregate | DataClass::StudentIdentifiable
            )
        })
        .collect()
}

fn row_to_profile(r: &rusqlite::Row) -> rusqlite::Result<Profile> {
    let kind: String = r.get(2)?;
    let classes: String = r.get(6)?;
    Ok(Profile {
        id: r.get(0)?,
        name: r.get(1)?,
        kind: ProviderKind::parse(&kind).unwrap_or(ProviderKind::OpenaiCompatible),
        base_url: r.get(3)?,
        default_model: r.get(4)?,
        enabled: r.get(5)?,
        allowed_classes: serde_json::from_str(&classes).unwrap_or_default(),
        key_hint: r.get(7)?,
        position: r.get(8)?,
    })
}

const PROFILE_COLS: &str =
    "id, name, kind, base_url, default_model, enabled, allowed_classes, key_hint, position";

pub fn profiles(conn: &Connection) -> AppResult<Vec<Profile>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {PROFILE_COLS} FROM ai_profiles ORDER BY position, created_at"
    ))?;
    let rows = stmt.query_map([], row_to_profile)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn profile(conn: &Connection, id: &str) -> AppResult<Option<Profile>> {
    Ok(conn
        .query_row(
            &format!("SELECT {PROFILE_COLS} FROM ai_profiles WHERE id = ?1"),
            [id],
            row_to_profile,
        )
        .optional()?)
}

/// Save a profile from the window. The key hint is kept as stored; the test provider exists in
/// development builds only.
pub fn save_profile(conn: &Connection, p: &Profile) -> AppResult<()> {
    let name = p.name.trim();
    if name.is_empty() {
        return invalid("Give the provider a name.");
    }
    if p.id.trim().is_empty() || p.id.len() > 64 {
        return invalid("This provider has no valid id.");
    }
    if p.kind == ProviderKind::Mock && !cfg!(debug_assertions) && !cfg!(test) {
        return invalid("The test provider is only available in development builds.");
    }
    let base = p
        .base_url
        .as_deref()
        .map(str::trim)
        .filter(|u| !u.is_empty());
    if let Some(url) = base {
        if !(url.starts_with("https://") || url.starts_with("http://")) {
            return invalid("The address must start with https:// (or http:// for this computer).");
        }
        if url.starts_with("http://") && !is_local_url(url) {
            return invalid(
                "Use https:// for providers on the internet, so the key and your text are encrypted on the way.",
            );
        }
    } else if p.kind == ProviderKind::OpenaiCompatible {
        return invalid(
            "Enter the address of the compatible endpoint (for example http://localhost:1234/v1).",
        );
    }
    let mut classes: Vec<DataClass> = p.allowed_classes.clone();
    classes.sort();
    classes.dedup();
    conn.execute(
        "INSERT INTO ai_profiles (id, name, kind, base_url, default_model, enabled, allowed_classes, position, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, kind = excluded.kind, base_url = excluded.base_url,
           default_model = excluded.default_model, enabled = excluded.enabled,
           allowed_classes = excluded.allowed_classes, position = excluded.position, updated_at = excluded.updated_at",
        params![
            p.id,
            name,
            p.kind.as_str(),
            base,
            p.default_model.trim(),
            p.enabled,
            serde_json::to_string(&classes)?,
            p.position,
            now()
        ],
    )?;
    Ok(())
}

pub fn set_key_hint(conn: &Connection, id: &str, hint: Option<&str>) -> AppResult<()> {
    conn.execute(
        "UPDATE ai_profiles SET key_hint = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, hint, now()],
    )?;
    Ok(())
}

pub fn delete_profile(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM ai_profiles WHERE id = ?1", [id])?;
    Ok(())
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Route {
    pub task: String,
    #[serde(default)]
    pub profile_id: Option<String>,
    #[serde(default)]
    pub fallback_profile_id: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub local_only: bool,
}

pub fn routes(conn: &Connection) -> AppResult<Vec<Route>> {
    let mut stmt = conn.prepare(
        "SELECT task, profile_id, fallback_profile_id, model, local_only FROM ai_routes ORDER BY task",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(Route {
            task: r.get(0)?,
            profile_id: r.get(1)?,
            fallback_profile_id: r.get(2)?,
            model: r.get(3)?,
            local_only: r.get(4)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn route(conn: &Connection, task: &str) -> AppResult<Option<Route>> {
    Ok(routes(conn)?.into_iter().find(|r| r.task == task))
}

/// Replace the routing table. Routes to unknown tasks or profiles are refused.
pub fn save_routes(conn: &mut Connection, list: &[Route]) -> AppResult<()> {
    let tx = conn.transaction()?;
    tx.execute("DELETE FROM ai_routes", [])?;
    for r in list {
        if !TASKS.iter().any(|(t, _)| *t == r.task) {
            return invalid(format!("Unknown AI task: {}", r.task));
        }
        let pick = |id: &Option<String>| -> AppResult<Option<String>> {
            match id.as_deref().filter(|s| !s.is_empty()) {
                None => Ok(None),
                Some(id) => {
                    let exists: bool = tx.query_row(
                        "SELECT EXISTS(SELECT 1 FROM ai_profiles WHERE id = ?1)",
                        [id],
                        |r| r.get(0),
                    )?;
                    if exists {
                        Ok(Some(id.to_string()))
                    } else {
                        invalid("That provider no longer exists.")
                    }
                }
            }
        };
        let profile = pick(&r.profile_id)?;
        let fallback = pick(&r.fallback_profile_id)?;
        let model = r.model.as_deref().map(str::trim).filter(|m| !m.is_empty());
        if profile.is_none() && fallback.is_none() && model.is_none() && !r.local_only {
            continue; // nothing set: the task follows the default
        }
        tx.execute(
            "INSERT INTO ai_routes (task, profile_id, fallback_profile_id, model, local_only, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![r.task, profile, fallback, model, r.local_only, now()],
        )?;
    }
    tx.commit()?;
    Ok(())
}

pub fn private_terms(conn: &Connection) -> AppResult<Vec<String>> {
    let mut stmt = conn.prepare("SELECT term FROM ai_private_terms ORDER BY created_at, id")?;
    let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Replace the list of private names. Order is kept, so a name keeps its placeholder number.
pub fn save_private_terms(conn: &mut Connection, terms: &[String]) -> AppResult<()> {
    let existing = private_terms(conn)?;
    let mut seen = std::collections::HashSet::new();
    let wanted: Vec<String> = terms
        .iter()
        .map(|t| t.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|t| t.chars().count() >= 2 && seen.insert(t.to_lowercase()))
        .collect();
    if wanted.len() > 5000 {
        return invalid("That list is too long (at most 5,000 names).");
    }
    let tx = conn.transaction()?;
    for old in &existing {
        if !wanted.iter().any(|w| w.eq_ignore_ascii_case(old)) {
            tx.execute(
                "DELETE FROM ai_private_terms WHERE term = ?1 COLLATE NOCASE",
                [old],
            )?;
        }
    }
    let base = chrono::Utc::now();
    for (i, t) in wanted.iter().enumerate() {
        if existing.iter().any(|e| e.eq_ignore_ascii_case(t)) {
            continue;
        }
        // Later names sort after the existing ones, in the order given.
        let at = (base + chrono::Duration::milliseconds(i as i64))
            .format("%Y-%m-%dT%H:%M:%S%.3fZ")
            .to_string();
        tx.execute(
            "INSERT INTO ai_private_terms (id, term, created_at) VALUES (?1, ?2, ?3)",
            params![new_id("pt"), t, at],
        )?;
    }
    tx.commit()?;
    Ok(())
}

// ── Settings ─────────────────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AiSettings {
    /// The profile used when a task has no route.
    pub default_profile_id: Option<String>,
    /// USD per million tokens, input and output, by model id or id prefix.
    pub prices: BTreeMap<String, [f64; 2]>,
    /// Monthly budget in USD; a warning appears from 80 %.
    pub monthly_budget: Option<f64>,
    /// Show "What will be sent" before every request (it is always shown the first time per task).
    pub always_preview: bool,
    pub previewed_tasks: Vec<String>,
}

impl Default for AiSettings {
    fn default() -> Self {
        Self {
            default_profile_id: None,
            prices: default_prices(),
            monthly_budget: None,
            always_preview: false,
            previewed_tasks: Vec::new(),
        }
    }
}

/// Anthropic's published API prices (USD per million tokens) as of 2026-11. Editable in Settings;
/// other providers' prices are entered by the teacher, as EduDesk cannot know their plans.
pub fn default_prices() -> BTreeMap<String, [f64; 2]> {
    [
        ("claude-opus-5-5", [4.0, 20.0]),
        ("claude-opus-5", [5.0, 25.0]),
        ("claude-sonnet-5-5", [2.0, 10.0]),
        ("claude-sonnet-5", [2.0, 10.0]),
        ("claude-haiku-5-5", [0.10, 0.50]),
        ("claude-fable-5-2", [8.0, 40.0]),
    ]
    .into_iter()
    .map(|(k, v)| (k.to_string(), v))
    .collect()
}

const SETTINGS_KEY: &str = "ai.settings";

pub fn settings(conn: &Connection) -> AppResult<AiSettings> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value_json FROM settings WHERE key = ?1",
            [SETTINGS_KEY],
            |r| r.get(0),
        )
        .optional()?;
    Ok(raw
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default())
}

pub fn save_settings(conn: &Connection, s: &AiSettings) -> AppResult<()> {
    if s.prices
        .values()
        .flatten()
        .any(|p| !p.is_finite() || *p < 0.0)
    {
        return invalid("Prices must be zero or more.");
    }
    if s.monthly_budget.is_some_and(|b| !b.is_finite() || b < 0.0) {
        return invalid("The budget must be zero or more.");
    }
    conn.execute(
        "INSERT INTO settings (key, value_json, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
        params![SETTINGS_KEY, serde_json::to_string(s)?, now()],
    )?;
    Ok(())
}

/// Estimated cost in USD, from the exact model id or the longest matching prefix.
pub fn estimate_cost(
    prices: &BTreeMap<String, [f64; 2]>,
    model: &str,
    input: u64,
    output: u64,
) -> Option<f64> {
    let price = prices.get(model).or_else(|| {
        prices
            .iter()
            .filter(|(k, _)| model.starts_with(k.as_str()))
            .max_by_key(|(k, _)| k.len())
            .map(|(_, v)| v)
    })?;
    Some((input as f64 * price[0] + output as f64 * price[1]) / 1_000_000.0)
}

// ── Usage ────────────────────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageRow {
    pub id: String,
    pub task: String,
    pub profile_id: Option<String>,
    pub provider: String,
    pub model: String,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub est_cost: Option<f64>,
    pub latency_ms: u64,
    pub status: String,
    pub error_code: Option<String>,
    pub payload_hash: String,
    pub redactions: u64,
    pub created_at: String,
}

pub fn record_usage(conn: &Connection, u: &UsageRow) -> AppResult<()> {
    conn.execute(
        "INSERT INTO ai_usage (id, task, profile_id, provider, model, input_tokens, output_tokens, est_cost,
           latency_ms, status, error_code, payload_hash, redactions, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
        params![
            u.id, u.task, u.profile_id, u.provider, u.model, u.input_tokens as i64, u.output_tokens as i64,
            u.est_cost, u.latency_ms as i64, u.status, u.error_code, u.payload_hash, u.redactions as i64,
            u.created_at
        ],
    )?;
    Ok(())
}

/// Usage since a date (`YYYY-MM-DD`, UTC), newest first, at most 500 rows.
pub fn usage_since(conn: &Connection, since: &str) -> AppResult<Vec<UsageRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, task, profile_id, provider, model, input_tokens, output_tokens, est_cost, latency_ms,
                status, error_code, payload_hash, redactions, created_at
         FROM ai_usage WHERE created_at >= ?1 ORDER BY created_at DESC LIMIT 500",
    )?;
    let rows = stmt.query_map([since], |r| {
        Ok(UsageRow {
            id: r.get(0)?,
            task: r.get(1)?,
            profile_id: r.get(2)?,
            provider: r.get(3)?,
            model: r.get(4)?,
            input_tokens: r.get::<_, i64>(5)? as u64,
            output_tokens: r.get::<_, i64>(6)? as u64,
            est_cost: r.get(7)?,
            latency_ms: r.get::<_, i64>(8)? as u64,
            status: r.get(9)?,
            error_code: r.get(10)?,
            payload_hash: r.get(11)?,
            redactions: r.get::<_, i64>(12)? as u64,
            created_at: r.get(13)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Estimated spend since the first day of this month (UTC).
pub fn month_spend(conn: &Connection) -> AppResult<f64> {
    let start = chrono::Utc::now().format("%Y-%m-01").to_string();
    Ok(conn.query_row(
        "SELECT COALESCE(SUM(est_cost), 0) FROM ai_usage WHERE created_at >= ?1",
        [start],
        |r| r.get(0),
    )?)
}

pub fn clear_usage(conn: &Connection) -> AppResult<()> {
    conn.execute("DELETE FROM ai_usage", [])?;
    Ok(())
}

// ── Proposals ────────────────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    /// `lesson_section` or `lesson_objectives`.
    #[serde(rename = "type")]
    pub kind: String,
    pub lesson_id: String,
    /// The section kind, for `lesson_section`.
    #[serde(default)]
    pub part: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Proposal {
    pub id: String,
    pub run_id: String,
    pub task: String,
    pub target: Target,
    pub content: String,
    pub status: String,
    pub created_at: String,
}

pub fn create_proposal(
    conn: &Connection,
    run_id: &str,
    task: &str,
    target: &Target,
    content: &str,
) -> AppResult<String> {
    let id = new_id("prop");
    conn.execute(
        "INSERT INTO ai_proposals (id, run_id, task, target_type, target_id, target_part, content)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            id,
            run_id,
            task,
            target.kind,
            target.lesson_id,
            target.part,
            content
        ],
    )?;
    Ok(id)
}

pub fn pending_proposals(conn: &Connection, lesson_id: &str) -> AppResult<Vec<Proposal>> {
    let mut stmt = conn.prepare(
        "SELECT id, run_id, task, target_type, target_id, target_part, content, status, created_at
         FROM ai_proposals WHERE target_id = ?1 AND status = 'pending' ORDER BY created_at",
    )?;
    let rows = stmt.query_map([lesson_id], |r| {
        Ok(Proposal {
            id: r.get(0)?,
            run_id: r.get(1)?,
            task: r.get(2)?,
            target: Target {
                kind: r.get(3)?,
                lesson_id: r.get(4)?,
                part: r.get(5)?,
            },
            content: r.get(6)?,
            status: r.get(7)?,
            created_at: r.get(8)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Mark a proposal accepted (`insert` / `replace`) or rejected. The window applies accepted text to
/// the lesson itself, through the normal save, so it is undoable and saved like any edit.
pub fn decide_proposal(conn: &Connection, id: &str, decision: &str) -> AppResult<()> {
    let (status, how) = match decision {
        "insert" | "replace" => ("accepted", Some(decision)),
        "reject" => ("rejected", None),
        _ => return invalid("Unknown decision."),
    };
    let n = conn.execute(
        "UPDATE ai_proposals SET status = ?2, decided_as = ?3, decided_at = ?4 WHERE id = ?1 AND status = 'pending'",
        params![id, status, how, now()],
    )?;
    if n == 0 {
        return invalid("This suggestion was already handled.");
    }
    Ok(())
}
