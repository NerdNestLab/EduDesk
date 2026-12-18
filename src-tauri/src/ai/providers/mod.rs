//! Provider adapters. Each turns a `ChatRequest` into its own wire format, streams text deltas to
//! the sink and returns the whole reply with token counts. Claude goes through Anthropic's official
//! Rust SDK; the others are plain HTTPS (docs/06 §6.2).

pub mod anthropic;
pub mod gemini;
pub mod mock;
pub mod ollama;
pub mod openai;

use std::time::Duration;

use futures_util::StreamExt;

use super::store::Profile;
use super::{AiError, ChatRequest, Completion, ModelInfo, ProviderKind};

pub type Sink<'a> = &'a mut (dyn FnMut(&str) + Send);

pub async fn stream_chat(
    profile: &Profile,
    key: Option<String>,
    req: &ChatRequest,
    sink: Sink<'_>,
) -> Result<Completion, AiError> {
    match profile.kind {
        ProviderKind::Anthropic => anthropic::stream(profile, key, req, sink).await,
        ProviderKind::Openai | ProviderKind::OpenaiCompatible => {
            openai::stream(profile, key, req, sink).await
        }
        ProviderKind::Gemini => gemini::stream(profile, key, req, sink).await,
        ProviderKind::Ollama => ollama::stream(profile, req, sink).await,
        ProviderKind::Mock => mock::stream(req, sink).await,
    }
}

pub async fn list_models(
    profile: &Profile,
    key: Option<String>,
) -> Result<Vec<ModelInfo>, AiError> {
    let mut models = match profile.kind {
        ProviderKind::Anthropic => anthropic::models(profile, key).await,
        ProviderKind::Openai | ProviderKind::OpenaiCompatible => openai::models(profile, key).await,
        ProviderKind::Gemini => gemini::models(profile, key).await,
        ProviderKind::Ollama => ollama::models(profile).await,
        ProviderKind::Mock => Ok(mock::models()),
    }?;
    models.sort_by(|a, b| a.id.cmp(&b.id));
    models.dedup_by(|a, b| a.id == b.id);
    Ok(models)
}

pub(crate) fn http() -> reqwest::Client {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(120))
        .user_agent(concat!("EduDesk/", env!("CARGO_PKG_VERSION")))
        .build()
        .unwrap_or_default()
}

pub(crate) fn endpoint(profile: &Profile) -> Result<String, AiError> {
    profile
        .endpoint()
        .ok_or_else(|| AiError::NoProvider(format!("{} has no address set.", profile.name)))
}

pub(crate) fn require_key(profile: &Profile, key: Option<String>) -> Result<String, AiError> {
    key.filter(|k| !k.trim().is_empty()).ok_or_else(|| {
        AiError::NoKey(format!(
            "{} has no API key. Add it in Settings → AI providers.",
            profile.name
        ))
    })
}

pub(crate) fn transport_error(profile: &Profile, e: &reqwest::Error) -> AiError {
    if e.is_timeout() {
        AiError::Provider(format!("{} took too long to answer.", profile.name))
    } else if e.is_connect() {
        if profile.locality() == super::Locality::Local {
            AiError::Offline(format!(
                "Could not reach {} at {}. Is it running?",
                profile.name,
                profile.endpoint().unwrap_or_default()
            ))
        } else {
            AiError::Offline(format!(
                "Could not reach {}. Check the internet connection.",
                profile.name
            ))
        }
    } else {
        AiError::Provider(format!("The connection to {} failed.", profile.name))
    }
}

/// Map an error status to an `AiError`, using the provider's own message where it has one.
pub(crate) async fn status_error(profile: &Profile, resp: reqwest::Response) -> AiError {
    let status = resp.status().as_u16();
    let retry = resp
        .headers()
        .get("retry-after")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.trim().parse::<u64>().ok());
    let body = resp.text().await.unwrap_or_default();
    let message = serde_json::from_str::<serde_json::Value>(&body)
        .ok()
        .and_then(|v| {
            v.pointer("/error/message")
                .or_else(|| v.pointer("/error"))
                .or_else(|| v.pointer("/message"))
                .and_then(|m| m.as_str().map(str::to_string))
        })
        .unwrap_or_default();
    let detail = |fallback: &str| {
        if message.is_empty() {
            fallback.to_string()
        } else {
            truncate(&message, 300)
        }
    };
    match status {
        401 | 403 => AiError::Auth(format!(
            "{} did not accept the key ({}). Check it in Settings → AI providers.",
            profile.name,
            detail("not authorised")
        )),
        429 => AiError::RateLimited(retry),
        400 | 404 | 409 | 413 | 422 => AiError::BadRequest(format!(
            "{}: {}",
            profile.name,
            detail("the request was refused")
        )),
        _ => AiError::Provider(format!(
            "{} had a problem ({status}): {}",
            profile.name,
            detail("server error")
        )),
    }
}

pub(crate) fn truncate(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        format!("{}…", s.chars().take(max).collect::<String>())
    }
}

/// Reads a streamed response line by line (SSE `data:` lines or NDJSON).
pub(crate) struct Lines {
    stream: futures_util::stream::BoxStream<'static, reqwest::Result<bytes::Bytes>>,
    buf: Vec<u8>,
    done: bool,
}

impl Lines {
    pub fn new(resp: reqwest::Response) -> Self {
        Self {
            stream: resp.bytes_stream().boxed(),
            buf: Vec::new(),
            done: false,
        }
    }

    pub async fn next(&mut self, profile: &Profile) -> Result<Option<String>, AiError> {
        loop {
            if let Some(i) = self.buf.iter().position(|b| *b == b'\n') {
                let line: Vec<u8> = self.buf.drain(..=i).collect();
                let line = String::from_utf8_lossy(&line)
                    .trim_end_matches(['\r', '\n'])
                    .to_string();
                return Ok(Some(line));
            }
            if self.done {
                if self.buf.is_empty() {
                    return Ok(None);
                }
                let line = String::from_utf8_lossy(&std::mem::take(&mut self.buf))
                    .trim_end()
                    .to_string();
                return Ok(Some(line));
            }
            match self.stream.next().await {
                Some(Ok(chunk)) => {
                    self.buf.extend_from_slice(&chunk);
                    if self.buf.len() > 8 * 1024 * 1024 {
                        return Err(AiError::Provider(format!(
                            "{} sent an unexpectedly large reply.",
                            profile.name
                        )));
                    }
                }
                Some(Err(e)) => return Err(transport_error(profile, &e)),
                None => self.done = true,
            }
        }
    }
}
