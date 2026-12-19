//! AI gateway (docs/06). Every request goes webview → `ai_run` → context builder → policy gate →
//! redactor → router → provider, and streams back over a Tauri channel. The webview never sees
//! API keys and never talks to a provider. Nothing is written to teaching material: a reply meant
//! for a lesson becomes a proposal the teacher inserts, replaces with or discards.

pub mod analysis;
#[cfg(test)]
mod analysis_tests;
pub mod commands;
pub mod context;
pub mod differentiate;
pub mod drafts;
pub mod keys;
pub mod policy;
pub mod providers;
pub mod redact;
pub mod router;
pub mod run;
pub mod sources;
pub mod store;
#[cfg(test)]
mod tests;

use serde::{Deserialize, Serialize};

use crate::error::AppError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProviderKind {
    Anthropic,
    Openai,
    Gemini,
    Ollama,
    OpenaiCompatible,
    Mock,
}

impl ProviderKind {
    pub fn as_str(self) -> &'static str {
        match self {
            ProviderKind::Anthropic => "anthropic",
            ProviderKind::Openai => "openai",
            ProviderKind::Gemini => "gemini",
            ProviderKind::Ollama => "ollama",
            ProviderKind::OpenaiCompatible => "openai_compatible",
            ProviderKind::Mock => "mock",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "anthropic" => ProviderKind::Anthropic,
            "openai" => ProviderKind::Openai,
            "gemini" => ProviderKind::Gemini,
            "ollama" => ProviderKind::Ollama,
            "openai_compatible" => ProviderKind::OpenaiCompatible,
            "mock" => ProviderKind::Mock,
            _ => return None,
        })
    }

    pub fn default_base_url(self) -> Option<&'static str> {
        match self {
            ProviderKind::Anthropic => Some("https://api.anthropic.com"),
            ProviderKind::Openai => Some("https://api.openai.com/v1"),
            ProviderKind::Gemini => Some("https://generativelanguage.googleapis.com/v1beta"),
            ProviderKind::Ollama => Some("http://localhost:11434"),
            ProviderKind::OpenaiCompatible | ProviderKind::Mock => None,
        }
    }
}

/// Where a provider runs. Decided by EduDesk from the address, never taken from the window.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Locality {
    Remote,
    Local,
}

/// What a piece of context is, for the data-sharing policy (docs/06 §6.5).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DataClass {
    UserPrompt,
    CourseMeta,
    LessonContent,
    Outcomes,
    ResourceText,
    Citations,
    AssessmentMeta,
    StudentAggregate,
    StudentIdentifiable,
}

impl DataClass {
    pub const ALL: [DataClass; 9] = [
        DataClass::UserPrompt,
        DataClass::CourseMeta,
        DataClass::LessonContent,
        DataClass::Outcomes,
        DataClass::ResourceText,
        DataClass::Citations,
        DataClass::AssessmentMeta,
        DataClass::StudentAggregate,
        DataClass::StudentIdentifiable,
    ];

    pub fn label(self) -> &'static str {
        match self {
            DataClass::UserPrompt => "what you type",
            DataClass::CourseMeta => "course details",
            DataClass::LessonContent => "lesson content",
            DataClass::Outcomes => "learning outcomes",
            DataClass::ResourceText => "text of library files",
            DataClass::Citations => "references",
            DataClass::AssessmentMeta => "assessment details",
            DataClass::StudentAggregate => "class statistics (no names)",
            DataClass::StudentIdentifiable => "student names and records",
        }
    }
}

/// A piece of context, before the policy gate and the redactor.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Fragment {
    pub class: DataClass,
    /// Shown in "What will be sent", e.g. "Lesson: The Fluid Mosaic Model".
    pub label: String,
    /// `lesson:<id>`, `course:<id>` or `prompt`.
    pub source: String,
    pub text: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    User,
    Assistant,
}

/// A provider-neutral chat request (after policy and redaction).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatRequest {
    pub model: String,
    pub system: String,
    pub messages: Vec<(Role, String)>,
    pub max_tokens: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Finish {
    Stop,
    Length,
    Refused,
    Other,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Completion {
    pub text: String,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub finish: Finish,
    pub model: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelInfo {
    pub id: String,
    pub name: String,
}

/// Why an AI request did not work. Each has a code the window turns into an action.
#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum AiError {
    #[error("{0}")]
    NoProvider(String),
    #[error("{0}")]
    NoKey(String),
    #[error("{0}")]
    Auth(String),
    #[error("The provider is busy or a usage limit was reached. Try again{}.", retry_hint(*.0))]
    RateLimited(Option<u64>),
    #[error("{0}")]
    Offline(String),
    #[error("{0}")]
    Refused(String),
    #[error("{0}")]
    BadRequest(String),
    #[error("{0}")]
    Provider(String),
    #[error("Stopped.")]
    Cancelled,
}

fn retry_hint(seconds: Option<u64>) -> String {
    match seconds {
        Some(s) if s > 0 => format!(" in {s} seconds"),
        _ => " in a moment".into(),
    }
}

impl AiError {
    pub fn code(&self) -> &'static str {
        match self {
            AiError::NoProvider(_) => "ai_no_provider",
            AiError::NoKey(_) => "ai_no_key",
            AiError::Auth(_) => "ai_auth",
            AiError::RateLimited(_) => "ai_rate_limited",
            AiError::Offline(_) => "ai_offline",
            AiError::Refused(_) => "ai_refused",
            AiError::BadRequest(_) => "ai_bad_request",
            AiError::Provider(_) => "ai_provider",
            AiError::Cancelled => "ai_cancelled",
        }
    }

    /// Errors after which the router may try the fallback profile (nothing was produced).
    pub fn allows_fallback(&self) -> bool {
        matches!(
            self,
            AiError::NoKey(_)
                | AiError::Auth(_)
                | AiError::RateLimited(_)
                | AiError::Offline(_)
                | AiError::Provider(_)
        )
    }
}

impl From<AiError> for AppError {
    fn from(e: AiError) -> Self {
        AppError::Ai(e.code(), e.to_string())
    }
}

impl From<AppError> for AiError {
    fn from(e: AppError) -> Self {
        AiError::Provider(e.to_string())
    }
}

/// A short id for runs, usage rows and proposals.
pub fn new_id(prefix: &str) -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("{prefix}_{nanos:x}{n:x}")
}

/// Tasks the gateway knows, with the data classes each may use (docs/06 §6.3). A profile's own
/// list narrows this further.
pub const TASKS: &[(&str, &[DataClass])] = &[
    (
        "chat.general",
        &[
            DataClass::UserPrompt,
            DataClass::CourseMeta,
            DataClass::LessonContent,
            DataClass::Outcomes,
        ],
    ),
    (
        "lesson.generate",
        &[
            DataClass::UserPrompt,
            DataClass::CourseMeta,
            DataClass::LessonContent,
            DataClass::Outcomes,
        ],
    ),
    (
        "lesson.review",
        &[
            DataClass::UserPrompt,
            DataClass::CourseMeta,
            DataClass::LessonContent,
            DataClass::Outcomes,
        ],
    ),
    (
        "questions.generate",
        &[
            DataClass::UserPrompt,
            DataClass::CourseMeta,
            DataClass::LessonContent,
            DataClass::Outcomes,
            DataClass::ResourceText,
            DataClass::Citations,
        ],
    ),
    (
        "rubric.generate",
        &[
            DataClass::UserPrompt,
            DataClass::CourseMeta,
            DataClass::Outcomes,
            DataClass::AssessmentMeta,
        ],
    ),
    (
        "document.analyze",
        &[DataClass::UserPrompt, DataClass::ResourceText],
    ),
    (
        "research.summarize",
        &[
            DataClass::UserPrompt,
            DataClass::CourseMeta,
            DataClass::ResourceText,
            DataClass::Citations,
        ],
    ),
    (
        "textbook.extract",
        &[
            DataClass::UserPrompt,
            DataClass::CourseMeta,
            DataClass::ResourceText,
        ],
    ),
    (
        // Lesson adaptations (Milestone 12): the lesson only, never anything about students.
        "differentiate",
        &[
            DataClass::UserPrompt,
            DataClass::CourseMeta,
            DataClass::LessonContent,
        ],
    ),
];

pub fn task_classes(task: &str) -> Option<&'static [DataClass]> {
    TASKS.iter().find(|(t, _)| *t == task).map(|(_, c)| *c)
}

/// An empty, fully migrated database in memory.
#[cfg(test)]
pub fn test_db() -> rusqlite::Connection {
    crate::db::open(std::path::Path::new(":memory:"), |_, _| Ok(()))
        .unwrap()
        .0
}
