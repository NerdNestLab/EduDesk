//! AI drafts of lesson adaptations (analysis kind `differentiate`, task `differentiate`,
//! Milestone 12). Only the lesson's content is sent (no student data). The reply is checked
//! against the lesson before the teacher sees it: every adapted objective must name a lesson
//! objective it adapts (or be marked new), every lesson objective should have an adapted
//! version, and the timeline should fit the lesson's length. Problems are listed, not hidden;
//! the teacher accepts the draft into a new adaptation, never into the lesson.

use std::collections::BTreeMap;

use rusqlite::Connection;
use serde::{Deserialize, Deserializer, Serialize};

use crate::differentiation::{BLOOM, COMPONENT_KINDS, LEVELS, SECTION_KEYS};
use crate::error::AppResult;

fn minutes<'de, D: Deserializer<'de>>(d: D) -> Result<u32, D::Error> {
    let v = serde_json::Value::deserialize(d)?;
    Ok(match v {
        serde_json::Value::Number(n) => n.as_f64().unwrap_or(0.0).round().clamp(0.0, 600.0) as u32,
        serde_json::Value::String(s) => s
            .trim()
            .trim_end_matches("min")
            .trim()
            .parse::<f64>()
            .map_or(0, |f| f.round().clamp(0.0, 600.0) as u32),
        _ => 0,
    })
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DraftObjective {
    pub text: String,
    pub bloom: String,
    /// The lesson objective it adapts, as the model copied it; empty for a new objective.
    pub based_on: String,
    /// The matching lesson objective's id, filled in by the check.
    pub based_on_id: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DraftStep {
    pub kind: String,
    pub title: String,
    #[serde(deserialize_with = "minutes")]
    pub minutes: u32,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DifferentiateResult {
    pub title: String,
    pub summary: String,
    pub objectives: Vec<DraftObjective>,
    pub timeline: Vec<DraftStep>,
    pub sections: BTreeMap<String, String>,
    pub strategies: Vec<String>,
    /// What the check found; filled in by EduDesk, never taken from the reply.
    pub problems: Vec<String>,
    pub lesson_minutes: u32,
}

/// For the system prompt: what each level asks of the model.
fn level_text(level: &str) -> &'static str {
    match level {
        "support" => {
            "MORE SUPPORT: for students who find this lesson hard. Keep the same learning goals where possible but break them into smaller steps; plainer wording and shorter sentences; worked examples, word banks, sentence starters, visuals and checks for understanding; more guided practice."
        }
        "extension" => {
            "EXTENSION: for students ready to go further. Keep the lesson's goals and add depth: higher-order tasks (analyse, evaluate, create), open-ended questions, independent investigation, connections to other topics."
        }
        "language" => {
            "LANGUAGE SUPPORT: for students still learning the language of instruction. Same content and goals; key vocabulary taught first with pictures or a glossary, sentence frames for speaking and writing, simpler sentence structures, visual and hands-on ways to show understanding."
        }
        _ => {
            "A DIFFERENT VERSION the teacher asked for (see their message): keep the lesson's goals and change how it is taught."
        }
    }
}

pub fn instructions(level: &str, json_rules: &str) -> String {
    format!(
        "\nOutput format: EduDesk analysis (differentiate).\n\
         You are writing an adapted version of the lesson above for one group of students. The original lesson is not changed; the teacher reviews your version before using it. {}\n\
         Write for the teacher, in the lesson's language. Do not invent facts the lesson does not contain; do not mention individual students.\n\
         For every objective, say which lesson objective it adapts by copying that objective's text exactly into basedOn; use an empty basedOn only for an objective the lesson does not have. Keep the timeline within the lesson's length.{json_rules}\n\
         Schema:\n\
         {{\"title\": \"short name of this version\",\n \"summary\": \"two sentences: what changes and why\",\n \"objectives\": [{{\"text\": \"adapted objective\", \"bloom\": \"remember|understand|apply|analyze|evaluate|create\", \"basedOn\": \"the lesson objective, copied exactly\"}}],\n \"timeline\": [{{\"kind\": \"intro|lecture|activity|assessment|discussion|break|homework|reflection|other\", \"title\": \"...\", \"minutes\": 10}}],\n \"sections\": {{\"introduction\": \"...\", \"content\": \"...\", \"activities\": \"...\", \"assessment\": \"...\", \"homework\": \"...\"}},\n \"strategies\": [\"one strategy used, in a few words\"]}}\n\
         Give one objective per lesson objective (plus any new ones), a complete timeline, the sections that change, and 3 to 8 strategies.",
        level_text(level)
    )
}

pub fn valid_level(level: Option<&str>) -> bool {
    level.is_some_and(|l| LEVELS.contains(&l))
}

fn norm(s: &str) -> String {
    s.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .trim_end_matches(['.', '!', '?', ';', ':'])
        .to_lowercase()
}

/// Check a reply against the lesson: objectives matched to the lesson's, timeline length,
/// sections and kinds tidied. Problems go into `problems`.
pub fn check(
    conn: &Connection,
    lesson_id: &str,
    mut r: DifferentiateResult,
) -> AppResult<DifferentiateResult> {
    let lesson: Vec<(String, String)> = conn
        .prepare("SELECT id, text FROM lesson_objectives WHERE lesson_id = ?1 AND trim(text) <> '' ORDER BY position")?
        .query_map([lesson_id], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    let lesson_minutes: i64 = conn
        .query_row(
            "SELECT planned_minutes FROM lessons WHERE id = ?1",
            [lesson_id],
            |row| row.get(0),
        )
        .unwrap_or(0);
    let mut problems = Vec::new();
    r.title = r.title.trim().chars().take(200).collect();
    r.summary = r.summary.trim().chars().take(2_000).collect();
    r.objectives.retain(|o| !o.text.trim().is_empty());
    r.objectives.truncate(30);
    for o in &mut r.objectives {
        o.text = o.text.trim().chars().take(1_000).collect();
        o.bloom = o.bloom.trim().to_lowercase();
        if !BLOOM.contains(&o.bloom.as_str()) {
            o.bloom = "understand".into();
        }
        o.based_on = o.based_on.trim().to_string();
        o.based_on_id = None;
        if !o.based_on.is_empty() {
            let want = norm(&o.based_on);
            o.based_on_id = lesson
                .iter()
                .find(|(_, t)| norm(t) == want)
                .map(|(id, _)| id.clone());
            if o.based_on_id.is_none() {
                problems.push(format!(
                    "\u{201c}{}\u{201d} says it adapts an objective the lesson does not have.",
                    o.text
                ));
            }
        }
    }
    for (id, text) in &lesson {
        if !r
            .objectives
            .iter()
            .any(|o| o.based_on_id.as_deref() == Some(id))
        {
            problems.push(format!(
                "The lesson objective \u{201c}{}\u{201d} has no adapted version.",
                text.trim()
            ));
        }
    }
    r.timeline
        .retain(|s| !s.title.trim().is_empty() && s.minutes > 0);
    r.timeline.truncate(40);
    for s in &mut r.timeline {
        s.title = s.title.trim().chars().take(1_000).collect();
        s.kind = s.kind.trim().to_lowercase();
        // "other" is valid in the database but has no place on the lesson timeline.
        if s.kind == "other" || !COMPONENT_KINDS.contains(&s.kind.as_str()) {
            s.kind = "activity".into();
        }
    }
    let total: u32 = r.timeline.iter().map(|s| s.minutes).sum();
    if !r.timeline.is_empty() && lesson_minutes > 0 && (i64::from(total) - lesson_minutes).abs() > 5
    {
        problems.push(format!(
            "The timeline adds up to {total} minutes; the lesson is {lesson_minutes} minutes."
        ));
    }
    r.sections = std::mem::take(&mut r.sections)
        .into_iter()
        .map(|(k, v)| {
            (
                k.trim().to_lowercase(),
                v.trim().chars().take(20_000).collect::<String>(),
            )
        })
        .filter(|(k, v)| SECTION_KEYS.contains(&k.as_str()) && k != "reflection" && !v.is_empty())
        .collect();
    let mut seen = std::collections::HashSet::new();
    r.strategies = std::mem::take(&mut r.strategies)
        .into_iter()
        .map(|s| s.trim().chars().take(300).collect::<String>())
        .filter(|s| !s.is_empty() && seen.insert(s.to_lowercase()))
        .take(12)
        .collect();
    r.problems = problems;
    r.lesson_minutes = u32::try_from(lesson_minutes).unwrap_or(0);
    Ok(r)
}
