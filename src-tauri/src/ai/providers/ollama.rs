//! Ollama on this computer: `/api/chat` NDJSON stream, `/api/tags` for the installed models.
//! EduDesk never downloads a model itself; Settings suggests `ollama pull <model>`.

use serde_json::{Value, json};

use super::{Lines, Sink, endpoint, http, status_error, transport_error};
use crate::ai::store::Profile;
use crate::ai::{AiError, ChatRequest, Completion, Finish, ModelInfo, Role};

pub async fn stream(
    profile: &Profile,
    req: &ChatRequest,
    sink: Sink<'_>,
) -> Result<Completion, AiError> {
    let mut messages = vec![json!({"role": "system", "content": req.system})];
    for (role, text) in &req.messages {
        let role = match role {
            Role::User => "user",
            Role::Assistant => "assistant",
        };
        messages.push(json!({"role": role, "content": text}));
    }
    let body = json!({"model": req.model, "messages": messages, "stream": true});
    let resp = http()
        .post(format!("{}/api/chat", endpoint(profile)?))
        .json(&body)
        .send()
        .await
        .map_err(|e| transport_error(profile, &e))?;
    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        let err = status_error(profile, resp).await;
        return Err(if status == 404 {
            AiError::BadRequest(format!(
                "The model \"{}\" is not installed in Ollama. Install it with: ollama pull {}",
                req.model, req.model
            ))
        } else {
            err
        });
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
        if line.trim().is_empty() {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if let Some(e) = v.get("error").and_then(Value::as_str) {
            return Err(AiError::Provider(format!(
                "Ollama: {}",
                super::truncate(e, 300)
            )));
        }
        if let Some(t) = v.pointer("/message/content").and_then(Value::as_str)
            && !t.is_empty()
        {
            out.text.push_str(t);
            sink(t);
        }
        if v.get("done").and_then(Value::as_bool) == Some(true) {
            out.input_tokens = v
                .get("prompt_eval_count")
                .and_then(Value::as_u64)
                .unwrap_or(0);
            out.output_tokens = v.get("eval_count").and_then(Value::as_u64).unwrap_or(0);
            out.finish = match v.get("done_reason").and_then(Value::as_str) {
                Some("length") => Finish::Length,
                _ => Finish::Stop,
            };
            break;
        }
    }
    Ok(out)
}

pub async fn models(profile: &Profile) -> Result<Vec<ModelInfo>, AiError> {
    let resp = http()
        .get(format!("{}/api/tags", endpoint(profile)?))
        .send()
        .await
        .map_err(|e| transport_error(profile, &e))?;
    if !resp.status().is_success() {
        return Err(status_error(profile, resp).await);
    }
    let v: Value = resp.json().await.map_err(|_| {
        AiError::Provider("Ollama sent a model list EduDesk could not read.".into())
    })?;
    Ok(v.get("models")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|m| m.get("name").and_then(Value::as_str))
        .map(|id| ModelInfo {
            id: id.to_string(),
            name: id.to_string(),
        })
        .collect())
}
