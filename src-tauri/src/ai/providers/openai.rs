//! OpenAI Chat Completions, also used for compatible endpoints (LM Studio, vLLM, OpenRouter,
//! institutional gateways): SSE `choices[].delta.content`, usage from `stream_options`.

use serde_json::{Value, json};

use super::{Lines, Sink, endpoint, http, require_key, status_error, transport_error};
use crate::ai::store::Profile;
use crate::ai::{AiError, ChatRequest, Completion, Finish, ModelInfo, ProviderKind, Role};

fn auth(profile: &Profile, key: Option<String>) -> Result<Option<String>, AiError> {
    if profile.kind == ProviderKind::Openai {
        require_key(profile, key).map(Some)
    } else {
        Ok(key.filter(|k| !k.trim().is_empty()))
    }
}

pub async fn stream(
    profile: &Profile,
    key: Option<String>,
    req: &ChatRequest,
    sink: Sink<'_>,
) -> Result<Completion, AiError> {
    let key = auth(profile, key)?;
    let mut messages = vec![json!({"role": "system", "content": req.system})];
    for (role, text) in &req.messages {
        let role = match role {
            Role::User => "user",
            Role::Assistant => "assistant",
        };
        messages.push(json!({"role": role, "content": text}));
    }
    let body = json!({
        "model": req.model,
        "messages": messages,
        "stream": true,
        "stream_options": {"include_usage": true},
    });
    let mut call = http()
        .post(format!("{}/chat/completions", endpoint(profile)?))
        .json(&body);
    if let Some(k) = &key {
        call = call.bearer_auth(k);
    }
    let resp = call
        .send()
        .await
        .map_err(|e| transport_error(profile, &e))?;
    if !resp.status().is_success() {
        return Err(status_error(profile, resp).await);
    }
    let mut lines = Lines::new(resp);
    let mut out = Completion {
        text: String::new(),
        input_tokens: 0,
        output_tokens: 0,
        finish: Finish::Other,
        model: req.model.clone(),
    };
    while let Some(line) = lines.next(profile).await? {
        let Some(data) = line.strip_prefix("data:").map(str::trim) else {
            continue;
        };
        if data == "[DONE]" {
            break;
        }
        let Ok(v) = serde_json::from_str::<Value>(data) else {
            continue;
        };
        if let Some(msg) = v.pointer("/error/message").and_then(Value::as_str) {
            return Err(AiError::Provider(format!(
                "{}: {}",
                profile.name,
                super::truncate(msg, 300)
            )));
        }
        if let Some(m) = v.get("model").and_then(Value::as_str) {
            out.model = m.to_string();
        }
        if let Some(choice) = v.pointer("/choices/0") {
            if let Some(t) = choice.pointer("/delta/content").and_then(Value::as_str)
                && !t.is_empty()
            {
                out.text.push_str(t);
                sink(t);
            }
            if let Some(reason) = choice.get("finish_reason").and_then(Value::as_str) {
                out.finish = match reason {
                    "stop" => Finish::Stop,
                    "length" => Finish::Length,
                    "content_filter" => Finish::Refused,
                    _ => Finish::Other,
                };
            }
        }
        if let Some(u) = v.get("usage").filter(|u| u.is_object()) {
            out.input_tokens = u.get("prompt_tokens").and_then(Value::as_u64).unwrap_or(0);
            out.output_tokens = u
                .get("completion_tokens")
                .and_then(Value::as_u64)
                .unwrap_or(0);
        }
    }
    Ok(out)
}

pub async fn models(profile: &Profile, key: Option<String>) -> Result<Vec<ModelInfo>, AiError> {
    let key = auth(profile, key)?;
    let mut call = http().get(format!("{}/models", endpoint(profile)?));
    if let Some(k) = &key {
        call = call.bearer_auth(k);
    }
    let resp = call
        .send()
        .await
        .map_err(|e| transport_error(profile, &e))?;
    if !resp.status().is_success() {
        return Err(status_error(profile, resp).await);
    }
    let v: Value = resp.json().await.map_err(|_| {
        AiError::Provider(format!(
            "{} sent a model list EduDesk could not read.",
            profile.name
        ))
    })?;
    Ok(v.get("data")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|m| m.get("id").and_then(Value::as_str))
        .map(|id| ModelInfo {
            id: id.to_string(),
            name: id.to_string(),
        })
        .collect())
}
