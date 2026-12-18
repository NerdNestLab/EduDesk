//! Gateway tests: the PII leak test with student fixtures (docs/08, M5 exit criterion), the full
//! pipeline through the test provider, and each adapter against recorded wire formats served by a
//! local mock server (wiremock).

use std::collections::BTreeMap;
use std::sync::Mutex;

use rusqlite::{Connection, params};
use wiremock::matchers::{header, method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

use super::redact::{RedactState, Redactor, fold};
use super::run::{AiEvent, AiRequest, RunMeta, Turn, execute, prepare};
use super::store::{self, Profile, Target};
use super::{
    AiError, ChatRequest, DataClass, Finish, ProviderKind, Role, providers, router, test_db,
};
use crate::ai::context::ContextRef;

// ── Fixtures ─────────────────────────────────────────────────────────

/// A class list like the Students module will provide: accents, hyphens, apostrophes, particles.
const STUDENTS: &[&str] = &[
    "María José López",
    "Tom Chen",
    "Aisha Al-Farsi",
    "Seán Ó Briain",
    "Zoë Müller",
    "Liam O'Connor",
    "Nguyễn Thị Hoa",
    "Priya Raman",
    "Jakub Dvořák",
    "Chloé Lefèvre",
    "Mateo Hernández",
    "Freya Nilsen",
];
const EMAILS: &[&str] = &[
    "maria.lopez@school.edu",
    "tchen22@students.example.org",
    "freya.n@mail.example.com",
];
const IDS: &[&str] = &["S2023118", "20231234", "A00987654"];
const PHONE: &str = "+44 20 7946 0958";

fn leaks(payload: &str) -> Vec<String> {
    let hay = fold(payload).to_lowercase();
    let mut found = Vec::new();
    for name in STUDENTS {
        for part in name.split_whitespace() {
            let part = fold(part.trim_matches(|c: char| !c.is_alphanumeric())).to_lowercase();
            if part.chars().count() >= 3 && contains_word(&hay, &part) {
                found.push(format!("{name} ({part})"));
            }
        }
    }
    for e in EMAILS.iter().chain(IDS).chain([&PHONE]) {
        if hay.contains(&e.to_lowercase()) {
            found.push((*e).to_string());
        }
    }
    found
}

fn contains_word(hay: &str, word: &str) -> bool {
    hay.match_indices(word).any(|(i, _)| {
        let before = hay[..i].chars().next_back();
        let after = hay[i + word.len()..].chars().next();
        !before.is_some_and(char::is_alphanumeric) && !after.is_some_and(char::is_alphanumeric)
    })
}

fn seed(conn: &mut Connection) {
    store::save_private_terms(
        conn,
        &STUDENTS.iter().map(|s| s.to_string()).collect::<Vec<_>>(),
    )
    .unwrap();
    conn.execute_batch(
        "INSERT INTO courses (id, code, name, level, description) VALUES
           ('c1', 'BIO 201', 'Cell Biology', 'undergraduate', 'Lab group of Tom Chen meets Fridays.');
         INSERT INTO outcomes (id, course_id, code, text) VALUES ('o1', 'c1', 'LO1', 'Explain membrane transport');
         INSERT INTO curriculum_nodes (id, course_id, kind, title) VALUES ('u1', 'c1', 'unit', 'Membranes');
         INSERT INTO curriculum_nodes (id, course_id, parent_id, kind, title) VALUES ('l1', 'c1', 'u1', 'lesson', 'Osmosis lab');
         INSERT INTO lessons (id, planned_minutes) VALUES ('l1', 50);",
    )
    .unwrap();
    let sections = [
        (
            "preparation",
            "Preparation",
            format!(
                "Ask MARÍA JOSÉ LÓPEZ and maria jose lopez's partner Zoe Muller to set up. Email {} if late. Call {PHONE}.",
                EMAILS[0]
            ),
        ),
        (
            "activities",
            "Activities",
            format!(
                "Groups: Aisha Al-Farsi with Seán Ó Briain; Liam O'Connor, Nguyễn Thị Hoa. Student ids {} and {}; contact {}.",
                IDS[0], IDS[1], EMAILS[1]
            ),
        ),
        (
            "assessment",
            "Assessment",
            "Priya's and Jakub Dvořák's reports; Chloé helps Mateo. Freya presents.".to_string(),
        ),
        (
            "reflection",
            "Reflection",
            format!("Struggled: Freya Nilsen, {}, {}", EMAILS[2], IDS[2]),
        ),
    ];
    for (i, (kind, title, text)) in sections.iter().enumerate() {
        conn.execute(
            "INSERT INTO lesson_sections (id, lesson_id, kind, title, content_text, position) VALUES (?1, 'l1', ?2, ?3, ?4, ?5)",
            params![format!("l1:{kind}"), kind, title, text, i as i64],
        )
        .unwrap();
    }
    conn.execute(
        "INSERT INTO lesson_objectives (id, lesson_id, text, position) VALUES ('ob1', 'l1', 'Explain osmosis (with Tom Chen''s data)', 0)",
        [],
    )
    .unwrap();
}

fn profile(id: &str, kind: ProviderKind, base: Option<&str>, model: &str) -> Profile {
    Profile {
        id: id.into(),
        name: format!("{kind:?}"),
        kind,
        base_url: base.map(String::from),
        default_model: model.into(),
        enabled: true,
        allowed_classes: store::default_classes(),
        key_hint: None,
        position: 0,
    }
}

fn request(prompt: &str) -> AiRequest {
    AiRequest {
        task: "chat.general".into(),
        prompt: prompt.into(),
        history: vec![
            Turn {
                role: Role::User,
                text: "How is Tom doing? His email is tchen22@students.example.org".into(),
            },
            Turn {
                role: Role::Assistant,
                text: "Tom Chen could pair with Priya Raman.".into(),
            },
        ],
        context: vec![ContextRef {
            kind: "lesson".into(),
            id: "l1".into(),
        }],
        target: None,
        profile_id: None,
        model: None,
        allow_student_data: false,
        analysis: None,
    }
}

// ── PII leak test ────────────────────────────────────────────────────

#[test]
fn no_student_detail_reaches_a_remote_payload() {
    let mut conn = test_db();
    seed(&mut conn);
    // A remote provider: the payload is built exactly as it would be sent.
    let p = profile("claude", ProviderKind::Anthropic, None, "claude-opus-5-5");
    store::save_profile(&conn, &p).unwrap();
    let choice = router::candidates(&conn, "chat.general", None, None)
        .unwrap()
        .unwrap()
        .remove(0);
    let payload = prepare(
        &conn,
        &request("Plan groups so María José and Liam O'Connor (S2023118, +44 20 7946 0958) work with Hoa."),
        &choice,
    )
    .unwrap()
    .unwrap();

    let sent = serde_json::to_string(&payload.request).unwrap();
    assert_eq!(leaks(&sent), Vec::<String>::new(), "payload: {sent}");
    // The lesson content itself was sent (only the names are gone)…
    assert!(
        sent.contains("Osmosis lab") && sent.contains("Explain osmosis"),
        "{sent}"
    );
    assert!(
        sent.contains("[NAME_1]")
            && sent.contains("[EMAIL_1]")
            && sent.contains("[ID_1]")
            && sent.contains("[PHONE_1]")
    );
    // …the after-class reflection was not, and the map to show replies stays here.
    assert!(!sent.contains("Struggled"));
    assert_eq!(
        payload.placeholders.get("[NAME_2]").map(String::as_str),
        Some("Tom Chen")
    );
    assert!(payload.redactions >= 20, "{}", payload.redactions);
}

/// Property-style check: random sentences built from the fixtures, in many spellings, never keep a
/// name, address or number (deterministic pseudo-random, so failures can be reproduced).
#[test]
fn redaction_holds_for_generated_text() {
    let redactor = Redactor::new(&STUDENTS.iter().map(|s| s.to_string()).collect::<Vec<_>>());
    let mut seed: u64 = 0x5EED_ED0C;
    let mut next = |n: usize| {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        (seed % n as u64) as usize
    };
    let fillers = [
        "Ask",
        "then",
        "and",
        "with",
        "report by",
        "(see",
        "—",
        "groups:",
        "e.g.",
        "re:",
    ];
    for _ in 0..3000 {
        let mut s = String::new();
        for _ in 0..8 {
            let item = match next(6) {
                0 | 1 => {
                    let name = STUDENTS[next(STUDENTS.len())];
                    let parts: Vec<&str> = name.split_whitespace().collect();
                    let pick = match next(3) {
                        0 => name.to_string(),
                        1 => parts[next(parts.len())].to_string(),
                        _ => format!("{}'s", parts[0]),
                    };
                    match next(4) {
                        0 => pick.to_uppercase(),
                        1 => pick.to_lowercase(),
                        2 => fold(&pick),
                        _ => pick,
                    }
                }
                2 => EMAILS[next(EMAILS.len())].to_string(),
                3 => IDS[next(IDS.len())].to_string(),
                4 => PHONE.to_string(),
                _ => fillers[next(fillers.len())].to_string(),
            };
            s.push_str(&item);
            s.push_str(if next(3) == 0 { ", " } else { " " });
        }
        let mut st = RedactState::default();
        let out = redactor.redact(&s, &mut st);
        assert_eq!(
            leaks(&out),
            Vec::<String>::new(),
            "input: {s}\noutput: {out}"
        );
    }
}

#[test]
fn student_records_are_dropped_for_remote_profiles() {
    // Until the Students module exists no context is classed as student records, but the gate is
    // tested directly in policy.rs; here: the payload view lists nothing dropped for plain context.
    let mut conn = test_db();
    seed(&mut conn);
    let mut p = profile("gpt", ProviderKind::Openai, None, "m");
    p.allowed_classes = vec![DataClass::UserPrompt, DataClass::CourseMeta];
    store::save_profile(&conn, &p).unwrap();
    let choice = router::candidates(&conn, "chat.general", None, None)
        .unwrap()
        .unwrap()
        .remove(0);
    let payload = prepare(&conn, &request("Summarise"), &choice)
        .unwrap()
        .unwrap();
    // Lesson content is not allowed for this profile: dropped, and listed with the reason.
    assert!(
        payload
            .dropped
            .iter()
            .any(|d| d.class == DataClass::LessonContent && d.reason.contains("not allowed"))
    );
    let sent = serde_json::to_string(&payload.request).unwrap();
    assert!(!sent.contains("Osmosis lab"));
    assert!(sent.contains("Cell Biology"));
}

// ── Whole pipeline through the test provider ─────────────────────────

fn run_with_mock(conn: Connection, req: AiRequest) -> (Vec<AiEvent>, Mutex<Connection>) {
    let db = Mutex::new(conn);
    let events = Mutex::new(Vec::new());
    let emit = |e: AiEvent| events.lock().unwrap().push(e);
    let meta = Mutex::new(RunMeta::default());
    tokio::runtime::Builder::new_current_thread()
        .enable_time()
        .build()
        .unwrap()
        .block_on(execute(&db, "run_test", req, &emit, &meta));
    (events.into_inner().unwrap(), db)
}

#[test]
fn mock_run_streams_logs_usage_and_makes_a_proposal() {
    let mut conn = test_db();
    seed(&mut conn);
    store::save_profile(
        &conn,
        &profile("mock", ProviderKind::Mock, None, "mock-fast"),
    )
    .unwrap();
    let mut req = request("Suggest objectives for Tom Chen's group");
    req.target = Some(Target {
        kind: "lesson_objectives".into(),
        lesson_id: "l1".into(),
        part: None,
    });
    let (events, db) = run_with_mock(conn, req);

    let sent = providers::mock::last_request().expect("the test provider was called");
    assert_eq!(
        leaks(&serde_json::to_string(&sent).unwrap()),
        Vec::<String>::new()
    );

    assert!(matches!(events.first(), Some(AiEvent::Started { model, .. }) if model == "mock-fast"));
    let text: String = events
        .iter()
        .filter_map(|e| match e {
            AiEvent::Delta { text } => Some(text.as_str()),
            _ => None,
        })
        .collect();
    assert!(text.contains("Describe the structure"));
    let Some(AiEvent::Done {
        proposal_id: Some(pid),
        finish: Finish::Stop,
        output_tokens,
        ..
    }) = events.last()
    else {
        panic!("no Done event: {events:?}");
    };
    assert!(*output_tokens > 0);
    let conn = db.into_inner().unwrap();
    let proposals = store::pending_proposals(&conn, "l1").unwrap();
    assert_eq!(proposals.len(), 1);
    assert_eq!(&proposals[0].id, pid);
    assert_eq!(proposals[0].content, text.trim());
    let usage = store::usage_since(&conn, "2000-01-01").unwrap();
    assert_eq!(usage.len(), 1);
    assert_eq!(usage[0].status, "ok");
    assert_eq!(usage[0].provider, "mock");
    assert_eq!(usage[0].payload_hash.len(), 64);
    store::decide_proposal(&conn, pid, "insert").unwrap();
    assert!(
        store::decide_proposal(&conn, pid, "reject").is_err(),
        "a proposal is decided once"
    );
}

#[test]
fn failures_fall_back_to_the_next_profile_only_before_any_output() {
    let mut conn = test_db();
    seed(&mut conn);
    // A remote profile without a key fails first; the local test provider takes over.
    store::save_profile(&conn, &profile("gpt", ProviderKind::Openai, None, "m")).unwrap();
    store::save_profile(
        &conn,
        &profile("mock", ProviderKind::Mock, None, "mock-fast"),
    )
    .unwrap();
    let (events, db) = run_with_mock(conn, request("Hello"));
    assert!(
        events
            .iter()
            .any(|e| matches!(e, AiEvent::Fallback { to, .. } if to == "Mock")),
        "{events:?}"
    );
    assert!(matches!(events.last(), Some(AiEvent::Done { .. })));
    let usage = store::usage_since(&db.into_inner().unwrap(), "2000-01-01").unwrap();
    let statuses: Vec<&str> = usage.iter().map(|u| u.status.as_str()).collect();
    assert!(statuses.contains(&"error") && statuses.contains(&"ok"));
}

#[test]
fn ai_off_means_a_clear_no_provider_error() {
    let mut conn = test_db();
    seed(&mut conn);
    let (events, _) = run_with_mock(conn, request("Hello"));
    assert!(
        matches!(&events[..], [AiEvent::Error { code, .. }] if code == "ai_no_provider"),
        "{events:?}"
    );
}

// ── Adapters against recorded wire formats ───────────────────────────

fn chat() -> ChatRequest {
    ChatRequest {
        model: "model-x".into(),
        system: "Be brief.".into(),
        messages: vec![(Role::User, "Hi".into())],
        max_tokens: 100,
    }
}

async fn collect(p: &Profile, key: Option<&str>) -> (Result<super::Completion, AiError>, String) {
    let mut streamed = String::new();
    let mut sink = |t: &str| streamed.push_str(t);
    let r = providers::stream_chat(p, key.map(String::from), &chat(), &mut sink).await;
    (r, streamed)
}

#[tokio::test]
async fn openai_stream_usage_and_errors() {
    let server = MockServer::start().await;
    let sse = "data: {\"model\":\"model-x-2026\",\"choices\":[{\"delta\":{\"role\":\"assistant\"}}]}\n\n\
               data: {\"choices\":[{\"delta\":{\"content\":\"Hel\"}}]}\n\n\
               data: not json at all\n\n\
               data: {\"choices\":[{\"delta\":{\"content\":\"lo\"},\"finish_reason\":\"stop\"}]}\n\n\
               data: {\"choices\":[],\"usage\":{\"prompt_tokens\":12,\"completion_tokens\":2}}\n\n\
               data: [DONE]\n\n";
    Mock::given(method("POST"))
        .and(path("/v1/chat/completions"))
        .and(header("authorization", "Bearer sk-good"))
        .respond_with(
            ResponseTemplate::new(200)
                .insert_header("content-type", "text/event-stream")
                .set_body_raw(sse, "text/event-stream"),
        )
        .mount(&server)
        .await;
    Mock::given(method("POST"))
        .and(path("/v1/chat/completions"))
        .and(header("authorization", "Bearer sk-bad"))
        .respond_with(
            ResponseTemplate::new(401)
                .set_body_json(serde_json::json!({"error": {"message": "Incorrect API key"}})),
        )
        .mount(&server)
        .await;
    Mock::given(method("POST"))
        .and(path("/v1/chat/completions"))
        .and(header("authorization", "Bearer sk-busy"))
        .respond_with(ResponseTemplate::new(429).insert_header("retry-after", "7"))
        .mount(&server)
        .await;
    let base = format!("{}/v1", server.uri());
    let p = profile("o", ProviderKind::OpenaiCompatible, Some(&base), "model-x");

    let (r, streamed) = collect(&p, Some("sk-good")).await;
    let c = r.unwrap();
    assert_eq!((streamed.as_str(), c.text.as_str()), ("Hello", "Hello"));
    assert_eq!(
        (c.input_tokens, c.output_tokens, c.finish),
        (12, 2, Finish::Stop)
    );
    assert_eq!(c.model, "model-x-2026");

    let (r, _) = collect(&p, Some("sk-bad")).await;
    assert!(matches!(r, Err(AiError::Auth(m)) if m.contains("Incorrect API key")));
    let (r, _) = collect(&p, Some("sk-busy")).await;
    assert_eq!(r.unwrap_err(), AiError::RateLimited(Some(7)));

    // OpenAI proper needs a key; a compatible endpoint may not.
    let openai = profile("o2", ProviderKind::Openai, Some(&base), "model-x");
    assert!(matches!(
        collect(&openai, None).await.0,
        Err(AiError::NoKey(_))
    ));
}

#[tokio::test]
async fn gemini_stream_sends_key_in_header() {
    let server = MockServer::start().await;
    let sse = "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"Bon\"}],\"role\":\"model\"}}]}\r\n\r\n\
               data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"jour\"}],\"role\":\"model\"},\"finishReason\":\"STOP\"}],\
               \"usageMetadata\":{\"promptTokenCount\":9,\"candidatesTokenCount\":3},\"modelVersion\":\"model-x-001\"}\r\n\r\n";
    Mock::given(method("POST"))
        .and(path("/v1beta/models/model-x:streamGenerateContent"))
        .and(header("x-goog-api-key", "g-key"))
        .respond_with(ResponseTemplate::new(200).set_body_raw(sse, "text/event-stream"))
        .mount(&server)
        .await;
    let p = profile(
        "g",
        ProviderKind::Gemini,
        Some(&format!("{}/v1beta", server.uri())),
        "model-x",
    );
    let (r, streamed) = collect(&p, Some("g-key")).await;
    let c = r.unwrap();
    assert_eq!(streamed, "Bonjour");
    assert_eq!(
        (c.input_tokens, c.output_tokens, c.finish, c.model.as_str()),
        (9, 3, Finish::Stop, "model-x-001")
    );
}

#[tokio::test]
async fn ollama_ndjson_and_missing_model() {
    let server = MockServer::start().await;
    let nd = "{\"message\":{\"role\":\"assistant\",\"content\":\"Hi \"},\"done\":false}\n\
              {\"message\":{\"role\":\"assistant\",\"content\":\"there\"},\"done\":false}\n\
              {\"message\":{\"role\":\"assistant\",\"content\":\"\"},\"done\":true,\"done_reason\":\"stop\",\"prompt_eval_count\":20,\"eval_count\":4}\n";
    Mock::given(method("POST"))
        .and(path("/api/chat"))
        .respond_with(ResponseTemplate::new(200).set_body_raw(nd, "application/x-ndjson"))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/api/tags"))
        .respond_with(ResponseTemplate::new(200).set_body_json(
            serde_json::json!({"models": [{"name": "llama3.2:3b"}, {"name": "phi4"}]}),
        ))
        .mount(&server)
        .await;
    let p = profile(
        "l",
        ProviderKind::Ollama,
        Some(&server.uri()),
        "llama3.2:3b",
    );
    assert_eq!(p.locality(), super::Locality::Local);
    let (r, streamed) = collect(&p, None).await;
    let c = r.unwrap();
    assert_eq!(streamed, "Hi there");
    assert_eq!((c.input_tokens, c.output_tokens), (20, 4));
    let models = providers::list_models(&p, None).await.unwrap();
    assert_eq!(
        models.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(),
        ["llama3.2:3b", "phi4"]
    );

    let server404 = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/api/chat"))
        .respond_with(
            ResponseTemplate::new(404)
                .set_body_json(serde_json::json!({"error": "model not found"})),
        )
        .mount(&server404)
        .await;
    let p = profile("l", ProviderKind::Ollama, Some(&server404.uri()), "llama9");
    let r = collect(&p, None).await.0;
    assert!(
        matches!(r, Err(AiError::BadRequest(ref m)) if m.contains("ollama pull model-x")),
        "{r:?}"
    );

    // Nothing listening: a clear "is it running?" message.
    let p = profile("l", ProviderKind::Ollama, Some("http://127.0.0.1:9"), "x");
    assert!(
        matches!(collect(&p, None).await.0, Err(AiError::Offline(m)) if m.contains("Is it running"))
    );
}

#[tokio::test]
async fn anthropic_through_the_official_sdk() {
    let server = MockServer::start().await;
    let sse = concat!(
        "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"id\":\"msg_1\",\"type\":\"message\",\"role\":\"assistant\",\"model\":\"claude-opus-5-5\",\"content\":[],\"stop_reason\":null,\"stop_sequence\":null,\"usage\":{\"input_tokens\":25,\"output_tokens\":1}}}\n\n",
        "event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"text\",\"text\":\"\"}}\n\n",
        "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"Good \"}}\n\n",
        "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"plan.\"}}\n\n",
        "event: content_block_stop\ndata: {\"type\":\"content_block_stop\",\"index\":0}\n\n",
        "event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\",\"stop_sequence\":null},\"usage\":{\"output_tokens\":6}}\n\n",
        "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n",
    );
    Mock::given(method("POST"))
        .and(path("/v1/messages"))
        .and(header("authorization", "Bearer sk-ant-test"))
        .respond_with(ResponseTemplate::new(200).set_body_raw(sse, "text/event-stream"))
        .mount(&server)
        .await;
    Mock::given(method("POST"))
        .and(path("/v1/messages"))
        .and(header("authorization", "Bearer sk-ant-wrong"))
        .respond_with(ResponseTemplate::new(401).set_body_json(serde_json::json!({
            "type": "error", "error": {"type": "authentication_error", "message": "invalid x-api-key"}
        })))
        .mount(&server)
        .await;
    let p = profile(
        "a",
        ProviderKind::Anthropic,
        Some(&server.uri()),
        "claude-opus-5-5",
    );
    let (r, streamed) = collect(&p, Some("sk-ant-test")).await;
    let c = match r {
        Ok(c) => c,
        Err(e) => {
            let reqs = server.received_requests().await.unwrap_or_default();
            let seen: Vec<String> = reqs
                .iter()
                .map(|r| format!("{} {} {:?}", r.method, r.url, r.headers))
                .collect();
            panic!("{e:?}\n{seen:#?}")
        }
    };
    assert_eq!(streamed, "Good plan.");
    assert_eq!(
        (c.input_tokens, c.output_tokens, c.finish),
        (25, 6, Finish::Stop)
    );
    assert_eq!(c.model, "claude-opus-5-5");
    let (r, _) = collect(&p, Some("sk-ant-wrong")).await;
    assert!(
        matches!(r, Err(AiError::Auth(ref m)) if m.contains("invalid x-api-key")),
        "{r:?}"
    );
}

#[test]
fn prices_and_routes_round_trip() {
    let mut conn = test_db();
    let s = store::settings(&conn).unwrap();
    assert_eq!(
        store::estimate_cost(&s.prices, "claude-opus-5-5", 1_000_000, 100_000),
        Some(6.0)
    );
    assert_eq!(
        store::estimate_cost(&s.prices, "unknown-model", 10, 10),
        None
    );
    let mut prices = BTreeMap::new();
    prices.insert("my-model".to_string(), [1.0, 2.0]);
    store::save_settings(
        &conn,
        &store::AiSettings {
            prices,
            ..Default::default()
        },
    )
    .unwrap();
    let s = store::settings(&conn).unwrap();
    assert_eq!(
        store::estimate_cost(&s.prices, "my-model-v2", 1_000_000, 1_000_000),
        Some(3.0)
    );
    // http:// is only accepted for this computer.
    let mut p = profile(
        "x",
        ProviderKind::OpenaiCompatible,
        Some("http://gateway.example.org/v1"),
        "m",
    );
    assert!(store::save_profile(&conn, &p).is_err());
    p.base_url = Some("http://localhost:1234/v1".into());
    store::save_profile(&conn, &p).unwrap();
    store::save_private_terms(
        &mut conn,
        &["Ann Lee".into(), "ann lee".into(), "Bo".into()],
    )
    .unwrap();
    assert_eq!(store::private_terms(&conn).unwrap(), ["Ann Lee", "Bo"]);
}

/// Live smoke test against real providers: `cargo test --features live-ai -- live`, with
/// ANTHROPIC_API_KEY / OPENAI_API_KEY / GEMINI_API_KEY set (each is skipped without its key) and
/// Ollama tried at localhost. Never run in CI.
#[cfg(feature = "live-ai")]
#[tokio::test]
async fn live_smoke() {
    let cases = [
        (
            ProviderKind::Anthropic,
            "ANTHROPIC_API_KEY",
            "LIVE_ANTHROPIC_MODEL",
            "claude-haiku-5-5",
        ),
        (
            ProviderKind::Openai,
            "OPENAI_API_KEY",
            "LIVE_OPENAI_MODEL",
            "",
        ),
        (
            ProviderKind::Gemini,
            "GEMINI_API_KEY",
            "LIVE_GEMINI_MODEL",
            "",
        ),
        (ProviderKind::Ollama, "", "LIVE_OLLAMA_MODEL", ""),
    ];
    let mut ran = 0;
    for (kind, key_var, model_var, default_model) in cases {
        let key = (!key_var.is_empty())
            .then(|| std::env::var(key_var).ok())
            .flatten();
        if !key_var.is_empty() && key.is_none() {
            eprintln!("{kind:?}: skipped ({key_var} not set)");
            continue;
        }
        let mut p = profile("live", kind, None, "");
        let models = match providers::list_models(&p, key.clone()).await {
            Ok(m) => m,
            Err(e) => {
                eprintln!("{kind:?}: model list failed: {e}");
                if kind == ProviderKind::Ollama {
                    continue;
                } else {
                    panic!("{e}")
                }
            }
        };
        p.default_model = std::env::var(model_var)
            .ok()
            .filter(|m| !m.is_empty())
            .unwrap_or_else(|| {
                if default_model.is_empty() {
                    models[0].id.clone()
                } else {
                    default_model.to_string()
                }
            });
        let mut req = chat();
        req.model = p.default_model.clone();
        req.messages = vec![(Role::User, "Reply with the single word: ready".into())];
        let mut streamed = String::new();
        let mut sink = |t: &str| streamed.push_str(t);
        let c = providers::stream_chat(&p, key, &req, &mut sink)
            .await
            .unwrap();
        eprintln!(
            "{kind:?} {}: {:?} ({} in / {} out)",
            c.model,
            c.text.trim(),
            c.input_tokens,
            c.output_tokens
        );
        assert!(!c.text.trim().is_empty() && streamed == c.text);
        ran += 1;
    }
    assert!(ran > 0, "no provider was available for the live smoke test");
}
