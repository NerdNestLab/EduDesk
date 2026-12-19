//! Claude through Anthropic's official Rust SDK (`anthropic` crate): streamed Messages API.
//! On the models that support it, a refusal is retried server-side on a fallback model
//! (`fallbacks: "default"`), so a safety false positive does not end the request.

use std::time::Duration;

use anthropic::types::beta::messages::{
    BetaFallbacksParam, BetaMessageParam, BetaStopReason, MessageCreateParams,
};
use anthropic::types::models::ModelListParams;
use anthropic::{ApiErrorKind, CallError, Client, StreamError};

use super::{Sink, require_key};
use crate::ai::store::Profile;
use crate::ai::{AiError, ChatRequest, Completion, Finish, Locality, ModelInfo, Role};

/// Models that accept the server-side refusal fallback (Claude API only).
const FALLBACK_MODELS: [&str; 5] = [
    "claude-fable-5-2",
    "claude-fable-5-1",
    "claude-opus-5-5",
    "claude-opus-5",
    "claude-sonnet-5-5",
];

fn custom_base(profile: &Profile) -> Option<String> {
    profile
        .base_url
        .as_deref()
        .map(str::trim)
        .filter(|u| !u.is_empty())
        .map(|u| u.trim_end_matches('/').to_string())
}

fn client(profile: &Profile, key: Option<String>) -> Result<Client, AiError> {
    let key = require_key(profile, key)?;
    let mut b = Client::builder()
        .api_key(key)
        .connect_timeout(Duration::from_secs(15))
        .max_retries(2);
    if let Some(base) = custom_base(profile) {
        b = b.base_url(base);
    }
    b.build().map_err(|e| {
        AiError::BadRequest(format!(
            "{}: the key or address is not valid ({e}).",
            profile.name
        ))
    })
}

fn kind_error(
    profile: &Profile,
    kind: ApiErrorKind,
    message: Option<&str>,
    retry: Option<Duration>,
) -> AiError {
    let detail = message.map(|m| super::truncate(m, 300)).unwrap_or_default();
    match kind {
        ApiErrorKind::Authentication | ApiErrorKind::PermissionDenied => AiError::Auth(format!(
            "{} did not accept the key{}. Check it in Settings → AI providers.",
            profile.name,
            if detail.is_empty() {
                String::new()
            } else {
                format!(" ({detail})")
            }
        )),
        ApiErrorKind::RateLimit => AiError::RateLimited(retry.map(|d| d.as_secs())),
        ApiErrorKind::BadRequest
        | ApiErrorKind::NotFound
        | ApiErrorKind::UnprocessableEntity
        | ApiErrorKind::ContentTooLarge => AiError::BadRequest(format!(
            "{}: {}",
            profile.name,
            if detail.is_empty() {
                "the request was refused".into()
            } else {
                detail
            }
        )),
        ApiErrorKind::PaymentRequired => AiError::Auth(format!(
            "{}: the account has no credit left for API use{}.",
            profile.name,
            if detail.is_empty() {
                String::new()
            } else {
                format!(" ({detail})")
            }
        )),
        _ => AiError::Provider(format!(
            "{} had a problem: {}",
            profile.name,
            if detail.is_empty() {
                "server error".into()
            } else {
                detail
            }
        )),
    }
}

fn offline(profile: &Profile) -> AiError {
    if profile.locality() == Locality::Local {
        AiError::Offline(format!("Could not reach {}. Is it running?", profile.name))
    } else {
        AiError::Offline(format!(
            "Could not reach {}. Check the internet connection.",
            profile.name
        ))
    }
}

fn call_error(profile: &Profile, e: CallError) -> AiError {
    match e {
        CallError::Api(e) => kind_error(profile, e.kind(), e.message(), e.retry_after()),
        CallError::Connection(_) => offline(profile),
        CallError::Timeout(_) => {
            AiError::Provider(format!("{} took too long to answer.", profile.name))
        }
        other => AiError::Provider(format!("{}: {other}", profile.name)),
    }
}

fn stream_error(profile: &Profile, e: StreamError) -> AiError {
    match e {
        StreamError::Event(e) => kind_error(profile, e.kind(), e.message(), e.retry_after()),
        StreamError::Connection(_) => {
            AiError::Provider(format!("The connection to {} was lost.", profile.name))
        }
        StreamError::Timeout(_) => {
            AiError::Provider(format!("{} stopped answering.", profile.name))
        }
        other => AiError::Provider(format!("{}: {other}", profile.name)),
    }
}

pub async fn stream(
    profile: &Profile,
    key: Option<String>,
    req: &ChatRequest,
    sink: Sink<'_>,
) -> Result<Completion, AiError> {
    let client = client(profile, key)?;
    let messages: Vec<BetaMessageParam> = req
        .messages
        .iter()
        .map(|(role, text)| match role {
            Role::User => BetaMessageParam::user(text.as_str()),
            Role::Assistant => BetaMessageParam::assistant(text.as_str()),
        })
        .collect();
    let mut params =
        MessageCreateParams::new(req.model.as_str(), messages, i64::from(req.max_tokens))
            .system(req.system.as_str());
    if custom_base(profile).is_none() && FALLBACK_MODELS.contains(&req.model.as_str()) {
        params = params
            .add_beta("server-side-fallback-2026-07-01")
            .fallbacks(BetaFallbacksParam::Default);
    }
    let mut stream = client
        .beta()
        .messages()
        .create_stream(params)
        .accumulate()
        .await
        .map_err(|e| call_error(profile, e))?;
    let mut text = String::new();
    while let Some(event) = stream
        .try_next()
        .await
        .map_err(|e| stream_error(profile, e))?
    {
        if let Some(t) = event.text_delta() {
            text.push_str(t);
            sink(t);
        }
    }
    let message = stream
        .final_message()
        .await
        .map_err(|e| stream_error(profile, e))?;
    let finish = match message.stop_reason {
        Some(BetaStopReason::EndTurn) | Some(BetaStopReason::StopSequence) => Finish::Stop,
        Some(BetaStopReason::MaxTokens) => Finish::Length,
        Some(BetaStopReason::Refusal) => Finish::Refused,
        _ => Finish::Other,
    };
    Ok(Completion {
        text,
        input_tokens: message.usage.input_tokens.max(0) as u64,
        output_tokens: message.usage.output_tokens.max(0) as u64,
        finish,
        model: message.model.to_string(),
    })
}

pub async fn models(profile: &Profile, key: Option<String>) -> Result<Vec<ModelInfo>, AiError> {
    let client = client(profile, key)?;
    let page = client
        .models()
        .list(ModelListParams::new().limit(100))
        .await
        .map_err(|e| call_error(profile, e))?;
    Ok(page
        .iter()
        .map(|m| ModelInfo {
            id: m.id.clone(),
            name: m.display_name.clone(),
        })
        .collect())
}
