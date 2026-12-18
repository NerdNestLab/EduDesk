//! One AI request from start to finish: context → policy gate → redactor → payload (which the
//! teacher can inspect first) → provider, with fallback, usage logging and, for lesson targets,
//! a proposal instead of a direct change.

use std::collections::BTreeMap;
use std::sync::Mutex;
use std::time::Instant;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::analysis::{self, AnalysisSpec};
use super::context::{self, ContextRef};
use super::policy::{self, Dropped};
use super::redact::{RedactState, Redactor, rehydrate};
use super::router::{self, Choice};
use super::store::{self, Target, UsageRow};
use super::{
    AiError, ChatRequest, DataClass, Finish, Fragment, Locality, ProviderKind, Role, keys,
    providers, task_classes,
};
use crate::db::now;
use crate::error::AppResult;

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Turn {
    pub role: Role,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiRequest {
    pub task: String,
    pub prompt: String,
    /// Earlier turns of the conversation, as shown to the teacher (they are redacted again).
    #[serde(default)]
    pub history: Vec<Turn>,
    #[serde(default)]
    pub context: Vec<ContextRef>,
    #[serde(default)]
    pub target: Option<Target>,
    #[serde(default)]
    pub profile_id: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    /// Consent, for this request only, to student records going to a local model.
    #[serde(default)]
    pub allow_student_data: bool,
    /// An AI-module analysis (paper, textbook, lesson review): the reply is JSON, checked against
    /// the source and stored as an analysis.
    #[serde(default)]
    pub analysis: Option<AnalysisSpec>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Included {
    pub label: String,
    pub class: DataClass,
}

/// "What will be sent": exactly the payload, after the gate and the redactor.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Payload {
    pub profile_id: String,
    pub profile_name: String,
    pub provider: ProviderKind,
    pub locality: Locality,
    pub model: String,
    pub request: ChatRequest,
    pub included: Vec<Included>,
    pub dropped: Vec<Dropped>,
    pub redactions: u64,
    /// Placeholder → original, for showing replies here. Never sent.
    pub placeholders: BTreeMap<String, String>,
    pub hash: String,
}

const MAX_PROMPT_CHARS: usize = 20_000;
const MAX_HISTORY_TURNS: usize = 20;

fn system_prompt(task: &str, target: Option<&Target>, spec: Option<&AnalysisSpec>) -> String {
    let mut s = String::from(
        "You are the teaching assistant inside EduDesk, a lesson-planning app for teachers. Be practical, specific and concise, and match the course level.\n\
         Some names, e-mail addresses and numbers were replaced with placeholders such as [NAME_1] or [EMAIL_1] before this request left the teacher's computer. Keep any placeholder exactly as written and never guess what it stands for.\n\
         Never invent references, quotations, page numbers, URLs or statistics. If a claim needs a source and none was provided, say that the teacher should check it.",
    );
    match task {
        "lesson.review" => s.push_str("\nYou are reviewing a lesson plan: point out what works, then the most important improvements, briefly."),
        "lesson.generate" => s.push_str("\nYou are helping draft lesson material the teacher will review and edit."),
        _ => {}
    }
    if let Some(spec) = spec {
        s.push_str(&analysis::instructions(spec));
        return s;
    }
    if let Some(t) = target {
        match t.kind.as_str() {
            "lesson_objectives" => s.push_str(
                "\nReply with learning objectives only, one per line, each starting with a measurable verb. No numbering, bullets, headings or other text.",
            ),
            "lesson_section" => {
                let part = t.part.as_deref().unwrap_or("content");
                s.push_str(&format!(
                    "\nReply only with the text for the lesson's \"{part}\" section, ready to paste into the lesson plan. Plain text with short lines; no preamble or closing remarks."
                ));
            }
            _ => {}
        }
    }
    s
}

/// Build the payload for one profile. Fails only on a bad request (empty prompt, unknown task).
pub fn prepare(
    conn: &Connection,
    req: &AiRequest,
    choice: &Choice,
) -> AppResult<Result<Payload, AiError>> {
    let Some(task_classes) = task_classes(&req.task) else {
        return Ok(Err(AiError::BadRequest(format!(
            "Unknown AI task: {}",
            req.task
        ))));
    };
    let prompt = req.prompt.trim();
    if prompt.is_empty() {
        return Ok(Err(AiError::BadRequest(
            "Type what you would like help with.".into(),
        )));
    }
    if prompt.chars().count() > MAX_PROMPT_CHARS {
        return Ok(Err(AiError::BadRequest(
            "That message is too long (at most 20,000 characters).".into(),
        )));
    }
    if choice.model.is_empty() {
        return Ok(Err(AiError::BadRequest(format!(
            "Choose a model for {} in Settings → AI providers.",
            choice.profile.name
        ))));
    }
    if let Some(t) = &req.target {
        let ok = match t.kind.as_str() {
            "lesson_objectives" => true,
            "lesson_section" => t.part.as_deref().is_some_and(|p| {
                crate::models::SECTION_KINDS
                    .iter()
                    .any(|(k, _)| *k == p && p != "reflection")
            }),
            _ => false,
        };
        if !ok {
            return Ok(Err(AiError::BadRequest(
                "EduDesk cannot put a suggestion there.".into(),
            )));
        }
    }

    if req.target.is_some() && req.analysis.is_some() {
        return Ok(Err(AiError::BadRequest(
            "A request is either a suggestion or an analysis, not both.".into(),
        )));
    }

    let profile = &choice.profile;
    let locality = profile.locality();
    let mut refs = req.context.clone();
    if let Some(spec) = &req.analysis {
        if let Some(id) = &spec.lesson_id {
            refs.insert(
                0,
                ContextRef {
                    kind: "lesson".into(),
                    id: id.clone(),
                },
            );
        }
        if let Some(id) = &spec.course_id {
            refs.push(ContextRef {
                kind: "course".into(),
                id: id.clone(),
            });
        }
    }
    let mut fragments: Vec<Fragment> = context::build(conn, &refs)?;
    if let Some(spec) = &req.analysis {
        match analysis::fragments(conn, spec, &req.task)? {
            Ok(f) => fragments.extend(f),
            Err(e) => return Ok(Err(e)),
        }
    }
    fragments.push(Fragment {
        class: DataClass::UserPrompt,
        label: "Your message".into(),
        source: "prompt".into(),
        text: prompt.to_string(),
    });
    let gated = policy::gate(
        fragments,
        task_classes,
        &profile.allowed_classes,
        locality,
        req.allow_student_data,
    );

    // The teacher's private list and every student's name, number and e-mail.
    let mut terms = store::private_terms(conn)?;
    terms.extend(crate::students::private_terms(conn)?);
    let redactor = Redactor::new(&terms);
    let mut st = RedactState::default();
    let mut messages: Vec<(Role, String)> = Vec::new();
    let skip = req.history.len().saturating_sub(MAX_HISTORY_TURNS);
    for t in req.history.iter().skip(skip) {
        if t.text.trim().is_empty() {
            continue;
        }
        let text = redactor.redact(
            &super::providers::truncate(t.text.trim(), MAX_PROMPT_CHARS),
            &mut st,
        );
        // Providers want alternating turns, starting with the teacher.
        match messages.last_mut() {
            Some((role, prev)) if *role == t.role => {
                prev.push_str("\n\n");
                prev.push_str(&text);
            }
            None if t.role == Role::Assistant => {}
            _ => messages.push((t.role, text)),
        }
    }
    let mut user = String::new();
    let context: Vec<&Fragment> = gated
        .kept
        .iter()
        .filter(|f| f.class != DataClass::UserPrompt)
        .collect();
    if !context.is_empty() {
        user.push_str("Context from EduDesk:\n");
        for f in &context {
            user.push_str(&format!(
                "<context label=\"{}\">\n{}\n</context>\n",
                f.label.replace('"', "'"),
                f.text.trim()
            ));
        }
        user.push('\n');
    }
    user.push_str(prompt);
    let user = redactor.redact(&user, &mut st);
    match messages.last_mut() {
        Some((Role::User, prev)) => {
            prev.push_str("\n\n");
            prev.push_str(&user);
        }
        _ => messages.push((Role::User, user)),
    }

    let request = ChatRequest {
        model: choice.model.clone(),
        system: system_prompt(&req.task, req.target.as_ref(), req.analysis.as_ref()),
        messages,
        max_tokens: 16_000,
    };
    let hash = hex(&Sha256::digest(serde_json::to_vec(&request)?));
    Ok(Ok(Payload {
        profile_id: profile.id.clone(),
        profile_name: profile.name.clone(),
        provider: profile.kind,
        locality,
        model: choice.model.clone(),
        request,
        included: gated
            .kept
            .iter()
            .map(|f| Included {
                label: f.label.clone(),
                class: f.class,
            })
            .collect(),
        dropped: gated.dropped,
        redactions: st.count,
        placeholders: st.map,
        hash,
    }))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// The payload of the first profile the router would use.
pub fn preview(conn: &Connection, req: &AiRequest) -> AppResult<Result<Payload, AiError>> {
    let choices = match router::candidates(
        conn,
        &req.task,
        req.profile_id.as_deref(),
        req.model.as_deref(),
    )? {
        Ok(c) => c,
        Err(e) => return Ok(Err(e)),
    };
    prepare(conn, req, &choices[0])
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum AiEvent {
    Started {
        run_id: String,
        profile_id: String,
        profile_name: String,
        provider: ProviderKind,
        model: String,
        payload_hash: String,
        redactions: u64,
        dropped: Vec<Dropped>,
        placeholders: BTreeMap<String, String>,
    },
    Delta {
        text: String,
    },
    Fallback {
        from: String,
        to: String,
        reason: String,
    },
    Done {
        input_tokens: u64,
        output_tokens: u64,
        est_cost: Option<f64>,
        finish: Finish,
        proposal_id: Option<String>,
        analysis_id: Option<String>,
        budget_warning: Option<String>,
    },
    Error {
        code: String,
        message: String,
    },
}

/// Database access for a run: the app state in the app, a plain connection in tests.
pub trait DbAccess: Send + Sync {
    fn conn<T>(&self, f: impl FnOnce(&mut Connection) -> AppResult<T>) -> AppResult<T>;
}

impl DbAccess for crate::state::AppState {
    fn conn<T>(&self, f: impl FnOnce(&mut Connection) -> AppResult<T>) -> AppResult<T> {
        self.with_conn(f)
    }
}

impl DbAccess for Mutex<Connection> {
    fn conn<T>(&self, f: impl FnOnce(&mut Connection) -> AppResult<T>) -> AppResult<T> {
        f(&mut self.lock().unwrap_or_else(|p| p.into_inner()))
    }
}

/// What a running request has got to, for usage logging when it is stopped.
#[derive(Debug, Clone, Default)]
pub struct RunMeta {
    pub task: String,
    pub profile_id: Option<String>,
    pub provider: String,
    pub model: String,
    pub payload_hash: String,
    pub redactions: u64,
    pub started: Option<Instant>,
    pub finished: bool,
}

pub fn usage_row(
    meta: &RunMeta,
    status: &str,
    error_code: Option<&str>,
    tokens: (u64, u64),
    cost: Option<f64>,
) -> UsageRow {
    UsageRow {
        id: super::new_id("use"),
        task: meta.task.clone(),
        profile_id: meta.profile_id.clone(),
        provider: meta.provider.clone(),
        model: meta.model.clone(),
        input_tokens: tokens.0,
        output_tokens: tokens.1,
        est_cost: cost,
        latency_ms: meta.started.map_or(0, |s| s.elapsed().as_millis() as u64),
        status: status.into(),
        error_code: error_code.map(String::from),
        payload_hash: meta.payload_hash.clone(),
        redactions: meta.redactions,
        created_at: now(),
    }
}

fn log_usage<D: DbAccess>(db: &D, row: &UsageRow) {
    if let Err(e) = db.conn(|c| store::record_usage(c, row)) {
        log::warn!("could not record AI usage: {e}");
    }
}

/// Run a request to the end, sending events as it goes.
pub async fn execute<D: DbAccess>(
    db: &D,
    run_id: &str,
    req: AiRequest,
    emit: &(dyn Fn(AiEvent) + Send + Sync),
    meta: &Mutex<RunMeta>,
) {
    let fail = |e: AiError| {
        emit(AiEvent::Error {
            code: e.code().into(),
            message: e.to_string(),
        })
    };
    let choices = match db.conn(|c| {
        router::candidates(
            c,
            &req.task,
            req.profile_id.as_deref(),
            req.model.as_deref(),
        )
    }) {
        Ok(Ok(c)) => c,
        Ok(Err(e)) => return fail(e),
        Err(e) => return fail(AiError::from(e)),
    };
    let set_meta =
        |f: &dyn Fn(&mut RunMeta)| f(&mut meta.lock().unwrap_or_else(|p| p.into_inner()));
    set_meta(&|m| m.task = req.task.clone());

    let mut last_error: Option<AiError> = None;
    for (i, choice) in choices.iter().enumerate() {
        let payload = match db.conn(|c| prepare(c, &req, choice)) {
            Ok(Ok(p)) => p,
            Ok(Err(e)) => return fail(e),
            Err(e) => return fail(AiError::from(e)),
        };
        if let Some(prev) = &last_error {
            emit(AiEvent::Fallback {
                from: choices[i - 1].profile.name.clone(),
                to: choice.profile.name.clone(),
                reason: prev.to_string(),
            });
        }
        set_meta(&|m| {
            m.profile_id = Some(choice.profile.id.clone());
            m.provider = choice.profile.kind.as_str().into();
            m.model = payload.model.clone();
            m.payload_hash = payload.hash.clone();
            m.redactions = payload.redactions;
            m.started = Some(Instant::now());
        });
        emit(AiEvent::Started {
            run_id: run_id.to_string(),
            profile_id: payload.profile_id.clone(),
            profile_name: payload.profile_name.clone(),
            provider: payload.provider,
            model: payload.model.clone(),
            payload_hash: payload.hash.clone(),
            redactions: payload.redactions,
            dropped: payload.dropped.clone(),
            placeholders: payload.placeholders.clone(),
        });

        let key = if choice.profile.kind == ProviderKind::Mock {
            None
        } else {
            keys::get(&choice.profile.id)
        };
        let mut produced = false;
        let mut sink = |t: &str| {
            produced = true;
            emit(AiEvent::Delta {
                text: t.to_string(),
            });
        };
        let result =
            providers::stream_chat(&choice.profile, key, &payload.request, &mut sink).await;
        let snapshot = meta.lock().unwrap_or_else(|p| p.into_inner()).clone();
        match result {
            Err(e) => {
                log_usage(
                    db,
                    &usage_row(&snapshot, "error", Some(e.code()), (0, 0), None),
                );
                if e.allows_fallback() && !produced && i + 1 < choices.len() {
                    last_error = Some(e);
                    continue;
                }
                set_meta(&|m| m.finished = true);
                return fail(e);
            }
            Ok(done) => {
                let settings = db.conn(|c| store::settings(c)).unwrap_or_default();
                let cost = store::estimate_cost(
                    &settings.prices,
                    &done.model,
                    done.input_tokens,
                    done.output_tokens,
                )
                .or_else(|| {
                    store::estimate_cost(
                        &settings.prices,
                        &payload.model,
                        done.input_tokens,
                        done.output_tokens,
                    )
                });
                let refused = done.finish == Finish::Refused && done.text.trim().is_empty();
                let mut row = usage_row(
                    &snapshot,
                    if refused { "refused" } else { "ok" },
                    None,
                    (done.input_tokens, done.output_tokens),
                    cost,
                );
                row.model = done.model.clone();
                log_usage(db, &row);
                set_meta(&|m| m.finished = true);
                if refused {
                    return fail(AiError::Refused(format!(
                        "{} declined this request. Try rephrasing it, or use another provider.",
                        choice.profile.name
                    )));
                }
                let proposal_id = match (&req.target, done.text.trim().is_empty()) {
                    (Some(target), false) => {
                        // The proposal is stored here, with the real names back in place.
                        let content = rehydrate(done.text.trim(), &payload.placeholders);
                        db.conn(|c| store::create_proposal(c, run_id, &req.task, target, &content))
                            .ok()
                    }
                    _ => None,
                };
                let analysis_id = match &req.analysis {
                    Some(spec) => {
                        match db.conn(|c| {
                            analysis::finish(c, run_id, spec, &done.text, &payload.placeholders)
                        }) {
                            Ok(Ok(id)) => Some(id),
                            Ok(Err(e)) => return fail(e),
                            Err(e) => return fail(AiError::from(e)),
                        }
                    }
                    None => None,
                };
                let budget_warning = settings.monthly_budget.filter(|b| *b > 0.0).and_then(|budget| {
                    let spent = db.conn(|c| store::month_spend(c)).unwrap_or(0.0);
                    (spent >= budget * 0.8).then(|| {
                        format!(
                            "About ${spent:.2} of your ${budget:.2} monthly AI budget is used ({:.0} %).",
                            spent / budget * 100.0
                        )
                    })
                });
                emit(AiEvent::Done {
                    input_tokens: done.input_tokens,
                    output_tokens: done.output_tokens,
                    est_cost: cost,
                    finish: done.finish,
                    proposal_id,
                    analysis_id,
                    budget_warning,
                });
                return;
            }
        }
    }
    if let Some(e) = last_error {
        fail(e);
    }
}
