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
    } else if let Some(kind) = analysis_kind(&req.system) {
        analysis_reply(kind, last)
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
    } else if analysis_kind(&req.system).is_some() {
        Duration::from_millis(2)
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

fn analysis_kind(system: &str) -> Option<&'static str> {
    [
        "paper",
        "textbook",
        "review",
        "questions",
        "rubric",
        "differentiate",
    ]
    .into_iter()
    .find(|k| system.contains(&format!("Output format: EduDesk analysis ({k})")))
}

/// `[Page 817]` blocks of the source in a request: (label number, text).
fn source_pages(text: &str) -> Vec<(u32, String)> {
    let mut out: Vec<(u32, String)> = Vec::new();
    for line in text.lines() {
        let t = line.trim();
        let marker = t
            .strip_prefix("[Page ")
            .or_else(|| t.strip_prefix("[Part "))
            .and_then(|r| r.strip_suffix(']'))
            .and_then(|n| n.parse::<u32>().ok());
        match marker {
            Some(n) => out.push((n, String::new())),
            None => {
                if let Some((_, buf)) = out.last_mut() {
                    if t.starts_with("</context>") {
                        continue;
                    }
                    buf.push_str(line);
                    buf.push('\n');
                }
            }
        }
    }
    out
}

/// The first sentence of a page with at least eight words, cut to `words` words.
fn sentence(text: &str, words: usize) -> Option<String> {
    text.replace('\n', " ")
        .split(['.', '?', '!'])
        .map(str::trim)
        .find(|s| s.split_whitespace().count() >= 8)
        .map(|s| {
            s.split_whitespace()
                .take(words)
                .collect::<Vec<_>>()
                .join(" ")
        })
}

fn frequent_words(text: &str, n: usize) -> Vec<String> {
    let mut counts: std::collections::BTreeMap<String, usize> = Default::default();
    for w in text.split(|c: char| !c.is_alphabetic()) {
        if w.chars().count() >= 8 {
            *counts.entry(w.to_lowercase()).or_default() += 1;
        }
    }
    let mut v: Vec<(String, usize)> = counts.into_iter().collect();
    v.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    v.into_iter().take(n).map(|(w, _)| w).collect()
}

/// A reply in the analysis format, built from the pages it was sent. It always includes one
/// quotation with the wrong page and one invented quotation, so the checks have something to find.
fn analysis_reply(kind: &str, request: &str) -> String {
    use serde_json::json;
    let pages = source_pages(request);
    let v = match kind {
        "paper" => {
            let kinds = ["question", "methods", "results", "conclusion"];
            let mut findings: Vec<serde_json::Value> = pages
                .iter()
                .filter_map(|(p, t)| sentence(t, 14).map(|s| (*p, s)))
                .take(4)
                .enumerate()
                .map(|(i, (p, s))| {
                    json!({"kind": kinds[i % 4], "text": format!("Test provider: the paper says this on page {p}."), "quote": s, "page": p.to_string()})
                })
                .collect();
            if pages.len() >= 2
                && let Some(s) = sentence(&pages[1].1, 12)
            {
                findings.push(json!({"kind": "results", "text": "Test provider: a correct quotation with the wrong page.", "quote": s, "page": pages[0].0.to_string()}));
            }
            findings.push(json!({"kind": "results", "text": "Test provider: an invented quotation (it should be flagged).", "quote": "every participant improved by exactly forty-seven percent after a single session", "page": pages.first().map_or(1, |p| p.0).to_string()}));
            json!({
                "title": "Test lesson from a paper",
                "summary": "Test provider: no AI was used. This summary stands in for the paper's overview.",
                "findings": findings,
                "explanation": "Test provider: this is where the AI's own explanation for students goes, kept apart from the authors' findings.",
                "objectives": ["Describe the research question of the paper", "Explain how the authors collected their data", "Evaluate whether the conclusions follow from the results"],
                "sections": {"introduction": "Open with the question the paper asks.", "content": "Walk through methods and results.", "activities": "Small groups each explain one figure.", "assessment": "Exit ticket: one finding and its evidence."},
                "discussionQuestions": ["What would you change in the study design?", "Which result surprised you, and why?", "What is the main limitation?"]
            })
        }
        "textbook" => {
            let outline = crate::ai::sources::detect_outline(&pages);
            let first = pages.first().map_or(1, |p| p.0);
            let last = pages.last().map_or(1, |p| p.0);
            let mut spans: Vec<(String, u32, u32)> = Vec::new();
            for (i, e) in outline.iter().enumerate() {
                let end = outline
                    .get(i + 1)
                    .map_or(last, |n| n.page.saturating_sub(1).max(e.page));
                spans.push((e.title.clone(), e.page, end));
            }
            if spans.is_empty() {
                spans.push((format!("Pages {first}–{last}"), first, last));
            }
            let units: Vec<serde_json::Value> = spans
                .iter()
                .map(|(title, a, b)| {
                    let text: String = pages.iter().filter(|(p, _)| p >= a && p <= b).map(|(_, t)| t.as_str()).collect::<Vec<_>>().join(" ");
                    let mut concepts = frequent_words(&text, 3);
                    concepts.push("quantum entanglement".into());
                    let mid = a + (b - a) / 2;
                    let mut lessons = vec![json!({"title": format!("{title} — part 1"), "pages": format!("{a}-{mid}"), "objectives": ["Describe the main ideas of these pages", "Apply them to a short example"]})];
                    if b > a {
                        lessons.push(json!({"title": format!("{title} — part 2"), "pages": format!("{}-{b}", mid + 1), "objectives": ["Explain the key concepts in your own words", "Compare two examples from the chapter"]}));
                    }
                    json!({"title": title, "pages": format!("{a}-{b}"), "summary": "Test provider: no AI was used.", "concepts": concepts, "lessons": lessons})
                })
                .collect();
            json!({"units": units})
        }
        // Four good questions, one with two "correct" options for a single answer and, from
        // library pages, one with an invented quotation: the checks must catch both.
        "questions" => {
            let topic = request
                .lines()
                .find_map(|l| l.strip_prefix("Lesson: "))
                .map(str::trim)
                .unwrap_or("this topic")
                .to_string();
            let quote = |i: usize| {
                pages
                    .get(i.min(pages.len().saturating_sub(1)))
                    .and_then(|(p, t)| sentence(t, 12).map(|s| (s, p.to_string())))
                    .unwrap_or_default()
            };
            let (q0, p0) = quote(0);
            let (q1, p1) = quote(1);
            let mut qs = vec![
                json!({"kind": "single", "stem": format!("Test provider: which statement about {topic} is correct?"), "options": [{"text": "The correct statement", "correct": true}, {"text": "A plausible mistake", "correct": false}, {"text": "Another mistake", "correct": false}, {"text": "A third mistake", "correct": false}], "explanation": "Test provider: no AI was used.", "difficulty": "easy", "bloom": "remember", "quote": q0, "page": p0}),
                json!({"kind": "multiple_choice", "stem": "Test provider: a single-answer question with two answers marked correct (it should be flagged).", "options": [{"text": "First", "correct": true}, {"text": "Second", "correct": "true"}, {"text": "Third", "correct": false}], "difficulty": "medium", "bloom": "understand", "quote": q1.clone(), "page": p1.clone()}),
                json!({"kind": "true/false", "stem": format!("Test provider: {topic} is covered in this lesson."), "answer": "true", "difficulty": "easy", "bloom": "remember", "quote": q1, "page": p1}),
                json!({"kind": "short_answer", "stem": "Test provider: name the key term of the lesson.", "answers": ["key term", "the key term"], "difficulty": "medium", "bloom": "remember", "quote": q0.clone(), "page": p0.clone()}),
                json!({"kind": "essay", "stem": format!("Test provider: explain {topic} in your own words."), "guidance": "Defines the idea, gives an example, links it to the lesson's objectives.", "difficulty": "hard", "bloom": "evaluate", "quote": q0, "page": p0}),
            ];
            if !pages.is_empty() {
                qs.push(json!({"kind": "numeric", "stem": "Test provider: a question backed by an invented quotation (it should be flagged).", "value": "42", "tolerance": 0, "difficulty": "hard", "bloom": "apply", "quote": "every participant improved by exactly forty-seven percent after a single session", "page": pages[0].0.to_string()}));
            }
            json!({"questions": qs})
        }
        // An adapted lesson that keeps every objective but the last, adds one that claims to adapt
        // an objective the lesson does not have, and runs ten minutes long: all three are flagged.
        "differentiate" => {
            let objectives: Vec<&str> = request
                .lines()
                .skip_while(|l| !l.starts_with("Objectives:"))
                .skip(1)
                .take_while(|l| l.starts_with("- "))
                .map(|l| l.trim_start_matches("- ").trim())
                .collect();
            let minutes = request
                .lines()
                .find_map(|l| l.strip_prefix("Length: "))
                .and_then(|l| l.split_whitespace().next())
                .and_then(|n| n.parse::<u32>().ok())
                .unwrap_or(50)
                .max(30);
            let keep = objectives
                .len()
                .saturating_sub(1)
                .max(1)
                .min(objectives.len());
            let mut adapted: Vec<serde_json::Value> = objectives
                .iter()
                .take(keep)
                .map(|o| json!({"text": format!("In smaller steps: {o}"), "bloom": "Understand", "basedOn": o}))
                .collect();
            adapted.push(json!({"text": "Test provider: an objective that claims a source the lesson does not have (it should be flagged).", "bloom": "apply", "basedOn": "Recite the periodic table"}));
            json!({
                "title": "Test provider version",
                "summary": "Test provider: no AI was used. A real draft would say what changes here.",
                "objectives": adapted,
                "timeline": [
                    {"kind": "intro", "title": "Key words with pictures", "minutes": 10},
                    {"kind": "other", "title": "Guided practice in pairs", "minutes": minutes - 10},
                    {"kind": "assessment", "title": "Exit ticket with sentence starters", "minutes": "10"}
                ],
                "sections": {
                    "introduction": "Test provider: start with the key words and a picture for each.",
                    "activities": "Test provider: pairs work through a worked example, then try one alone.",
                    "reflection": "Test provider: this section is not part of an adaptation (it should be dropped)."
                },
                "strategies": ["Word bank with pictures", "Sentence starters", "word bank with pictures", "Worked example first"]
            })
        }
        "rubric" => json!({
            "title": "Test rubric",
            "description": "Test provider: no AI was used.",
            "levels": [{"label": "Beginning", "points": 1}, {"label": "Excellent", "points": "4"}, {"label": "Developing", "points": 2}, {"label": "Proficient", "points": 3}],
            "criteria": [
                {"title": "Content", "description": "Accuracy and depth", "outcome": "", "descriptors": ["Mostly inaccurate", "Accurate and thorough", "Partly accurate", "Accurate"]},
                {"title": "Organisation", "description": "", "outcome": "", "descriptors": ["Hard to follow", "Logical throughout", "Some order", "Mostly logical"]},
                {"title": "Evidence", "description": "Test provider: one cell is missing (it should be flagged).", "outcome": "", "descriptors": ["None", "Strong, relevant evidence", "Some evidence"]}
            ]
        }),
        _ => {
            let objectives: Vec<serde_json::Value> = request
                .lines()
                .skip_while(|l| !l.starts_with("Objectives:"))
                .skip(1)
                .take_while(|l| l.starts_with("- "))
                .map(|l| {
                    let text = l.trim_start_matches("- ").trim();
                    let vague = ["understand", "know", "learn", "appreciate"]
                        .iter()
                        .any(|v| text.to_lowercase().starts_with(v));
                    json!({"text": text, "measurable": !vague, "bloom": if vague { "understand" } else { "apply" }, "rewrite": if vague { format!("Explain {}", text.split_once(' ').map_or("", |x| x.1)) } else { String::new() }})
                })
                .collect();
            json!({
                "summary": "Test provider: no AI was used. A real review would sum up the lesson here.",
                "strengths": ["Clear structure", "Objectives are listed"],
                "checks": [
                    {"area": "objectives", "rating": "improve", "comment": "Test provider comment.", "suggestion": "Start each objective with a measurable verb."},
                    {"area": "alignment", "rating": "good", "comment": "Test provider comment.", "suggestion": ""},
                    {"area": "timing", "rating": "improve", "comment": "Test provider comment.", "suggestion": "Leave five minutes for the wrap-up."},
                    {"area": "engagement", "rating": "good", "comment": "Test provider comment.", "suggestion": ""},
                    {"area": "assessment", "rating": "missing", "comment": "Test provider comment.", "suggestion": "Add an exit ticket."},
                    {"area": "differentiation", "rating": "improve", "comment": "Test provider comment.", "suggestion": "Offer a scaffolded version of the main task."}
                ],
                "objectives": objectives
            })
        }
    };
    serde_json::to_string_pretty(&v).unwrap_or_default()
}
