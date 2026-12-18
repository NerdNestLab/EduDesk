//! Test provider (development builds and tests): no AI, no network. It streams a reply describing
//! what it received, keeps the last request for tests, and can fail on purpose: a request
//! containing `#mock-error:auth`, `#mock-error:rate`, `#mock-error:offline` or `#mock-error:refuse`
//! fails that way, and `#mock-slow` streams slowly (to try Stop).

use std::sync::Mutex;
use std::time::Duration;

use super::Sink;
use crate::ai::{AiError, ChatRequest, Completion, Finish, ModelInfo, Role};

static LAST: Mutex<Option<ChatRequest>> = Mutex::new(None);

/// The last request the test provider received, exactly as a real provider would have.
#[cfg(test)]
pub fn last_request() -> Option<ChatRequest> {
    LAST.lock().unwrap_or_else(|p| p.into_inner()).clone()
}

pub fn models() -> Vec<ModelInfo> {
    vec![
        ModelInfo {
            id: "mock-fast".into(),
            name: "Test model (fast)".into(),
        },
        ModelInfo {
            id: "mock-careful".into(),
            name: "Test model (careful)".into(),
        },
    ]
}

pub async fn stream(req: &ChatRequest, sink: Sink<'_>) -> Result<Completion, AiError> {
    *LAST.lock().unwrap_or_else(|p| p.into_inner()) = Some(req.clone());
    let all: String = req
        .messages
        .iter()
        .map(|(_, t)| t.as_str())
        .collect::<Vec<_>>()
        .join("\n");
    if all.contains("#mock-error:auth") {
        return Err(AiError::Auth(
            "The test provider rejected the key (on purpose).".into(),
        ));
    }
    if all.contains("#mock-error:rate") {
        return Err(AiError::RateLimited(Some(5)));
    }
    if all.contains("#mock-error:offline") {
        return Err(AiError::Offline(
            "The test provider pretends to be offline.".into(),
        ));
    }
    let last = req
        .messages
        .iter()
        .rev()
        .find(|(r, _)| *r == Role::User)
        .map(|(_, t)| t.as_str())
        .unwrap_or("");
    let placeholders: Vec<&str> = {
        let mut v: Vec<&str> = all
            .match_indices('[')
            .filter_map(|(i, _)| {
                let rest = &all[i..];
                let end = rest.find(']')?;
                let p = &rest[..=end];
                let inner = &p[1..p.len() - 1];
                let (kind, n) = inner.split_once('_')?;
                (["NAME", "EMAIL", "PHONE", "ID"].contains(&kind)
                    && n.chars().all(|c| c.is_ascii_digit()))
                .then_some(p)
            })
            .collect();
        v.sort();
        v.dedup();
        v
    };
    let text = if all.contains("#mock-error:refuse") {
        String::new()
    } else if req.system.contains("one per line") {
        "Describe the structure of the cell membrane using the fluid mosaic model\n\
         Explain how membrane proteins move within the lipid bilayer\n\
         Predict how temperature changes affect membrane fluidity"
            .to_string()
    } else {
        let mut s = format!(
            "This reply comes from the test provider: no AI was used and nothing left this computer.\n\n\
             It received {} characters in {} message(s), with {} characters of instructions.",
            all.chars().count(),
            req.messages.len(),
            req.system.chars().count()
        );
        if !placeholders.is_empty() {
            s.push_str(&format!(
                "\nPlaceholders it saw instead of private details: {}.",
                placeholders.join(", ")
            ));
            s.push_str(&format!(
                "\nFor example, {} stays a placeholder in what was sent.",
                placeholders[0]
            ));
        }
        let ask = last
            .lines()
            .rev()
            .find(|l| !l.trim().is_empty())
            .unwrap_or("")
            .trim();
        if !ask.is_empty() {
            s.push_str(&format!(
                "\n\nYour request was: \"{}\"",
                super::truncate(ask, 200)
            ));
        }
        s
    };
    let pause = if all.contains("#mock-slow") {
        Duration::from_millis(400)
    } else {
        Duration::from_millis(25)
    };
    let mut out = String::new();
    for word in text.split_inclusive(' ') {
        tokio::time::sleep(pause).await;
        out.push_str(word);
        sink(word);
    }
    let finish = if all.contains("#mock-error:refuse") {
        Finish::Refused
    } else {
        Finish::Stop
    };
    Ok(Completion {
        input_tokens: (all.chars().count() + req.system.chars().count()) as u64 / 4,
        output_tokens: out.chars().count() as u64 / 4,
        text: out,
        finish,
        model: req.model.clone(),
    })
}
