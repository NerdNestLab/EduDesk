//! Google Gemini: `streamGenerateContent?alt=sse`, roles user/model, `systemInstruction`. The key
//! goes in the `x-goog-api-key` header, not in the address.

use serde_json::{Value, json};

use super::{Lines, Sink, endpoint, http, require_key, status_error, transport_error};
use crate::ai::store::Profile;
use crate::ai::{AiError, ChatRequest, Completion, Finish, ModelInfo, Role};

fn model_path(model: &str) -> String {
    let m = model.trim();
    if m.starts_with("models/") {
        m.to_string()
    } else {
        format!("models/{m}")
    }
}

pub async fn stream(
    profile: &Profile,
    key: Option<String>,
    req: &ChatRequest,
    sink: Sink<'_>,
) -> Result<Completion, AiError> {
    let key = require_key(profile, key)?;
    let contents: Vec<Value> = req
        .messages
        .iter()
        .map(|(role, text)| {
            let role = match role {
                Role::User => "user",
                Role::Assistant => "model",
            };
            json!({"role": role, "parts": [{"text": text}]})
        })
        .collect();
    let body = json!({
        "systemInstruction": {"parts": [{"text": req.system}]},
        "contents": contents,
        "generationConfig": {"maxOutputTokens": req.max_tokens},
    });
    let url = format!(
        "{}/{}:streamGenerateContent?alt=sse",
        endpoint(profile)?,
        model_path(&req.model)
    );
    let resp = http()
        .post(url)
        .header("x-goog-api-key", key)
        .json(&body)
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
        if v.pointer("/promptFeedback/blockReason").is_some() {
            out.finish = Finish::Refused;
        }
        if let Some(parts) = v
            .pointer("/candidates/0/content/parts")
            .and_then(Value::as_array)
        {
            for t in parts
                .iter()
                .filter_map(|p| p.get("text").and_then(Value::as_str))
            {
                out.text.push_str(t);
                sink(t);
            }
        }
        if let Some(reason) = v
            .pointer("/candidates/0/finishReason")
            .and_then(Value::as_str)
        {
            out.finish = match reason {
                "STOP" => Finish::Stop,
                "MAX_TOKENS" => Finish::Length,
                "SAFETY" | "RECITATION" | "BLOCKLIST" | "PROHIBITED_CONTENT" | "SPII" => {
                    Finish::Refused
                }
                _ => Finish::Other,
            };
        }
        if let Some(u) = v.get("usageMetadata") {
            out.input_tokens = u
                .get("promptTokenCount")
                .and_then(Value::as_u64)
                .unwrap_or(out.input_tokens);
            out.output_tokens = u
                .get("candidatesTokenCount")
                .and_then(Value::as_u64)
                .unwrap_or(out.output_tokens);
        }
        if let Some(m) = v.get("modelVersion").and_then(Value::as_str) {
            out.model = m.to_string();
        }
    }
    Ok(out)
}

pub async fn models(profile: &Profile, key: Option<String>) -> Result<Vec<ModelInfo>, AiError> {
    let key = require_key(profile, key)?;
    let resp = http()
        .get(format!("{}/models?pageSize=1000", endpoint(profile)?))
        .header("x-goog-api-key", key)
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
    Ok(v.get("models")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|m| {
            m.get("supportedGenerationMethods")
                .and_then(Value::as_array)
                .is_some_and(|a| a.iter().any(|x| x == "generateContent"))
        })
        .filter_map(|m| {
            let id = m
                .get("name")?
                .as_str()?
                .trim_start_matches("models/")
                .to_string();
            let name = m
                .get("displayName")
                .and_then(Value::as_str)
                .unwrap_or(&id)
                .to_string();
            Some(ModelInfo { id, name })
        })
        .collect())
}
