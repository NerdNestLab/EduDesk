# 06 AI Provider Architecture

## 6.1 Principles

All AI traffic flows **webview → Rust `ai_run` → policy gate → router → provider → stream back**. The webview never sees keys and never calls providers. AI is entirely optional: if no provider is configured, AI UI elements are hidden or show "Set up AI in Settings".

## 6.2 Core types and provider trait (`crates/ai`)

```rust
pub enum Role { System, User, Assistant }
pub enum ContentPart { Text(String), Document { name: String, pages: Vec<PageText> } /* page-tagged */ }
pub struct Message { pub role: Role, pub content: Vec<ContentPart> }

pub struct ChatRequest {
    pub model: String,
    pub system: Option<String>,
    pub messages: Vec<Message>,
    pub max_tokens: u32,
    pub temperature: Option<f32>,
    pub response_format: ResponseFormat,          // Text | JsonSchema(serde_json::Value)
    pub stop: Vec<String>,
}
pub struct ChatResponse { pub text: String, pub usage: Usage, pub finish: FinishReason, pub model: String }
pub struct Usage { pub input_tokens: u32, pub output_tokens: u32 }
pub enum StreamEvent { Delta(String), Usage(Usage), Done(FinishReason) }

#[async_trait::async_trait]
pub trait AiProvider: Send + Sync {
    fn kind(&self) -> ProviderKind;                 // Anthropic | OpenAi | Gemini | Ollama | OpenAiCompatible | Mock
    fn locality(&self) -> Locality;                 // Remote | Local (localhost endpoints)
    fn capabilities(&self) -> Capabilities;         // streaming, json_schema, vision, max_context
    async fn list_models(&self) -> Result<Vec<ModelInfo>, AiError>;
    async fn health(&self) -> Result<Health, AiError>;
    async fn complete(&self, req: ChatRequest, cancel: CancellationToken) -> Result<ChatResponse, AiError>;
    async fn stream(&self, req: ChatRequest, tx: mpsc::Sender<StreamEvent>, cancel: CancellationToken)
        -> Result<ChatResponse, AiError>;
}
```

| Adapter | Wire format normalized |
|---|---|
| `AnthropicProvider` | Messages API: `system` top-level, SSE `content_block_delta`, usage from `message_delta` |
| `OpenAiProvider` | Chat Completions; SSE `choices[].delta.content`; `stream_options.include_usage` |
| `OpenAiCompatibleProvider` | The same code with a custom `base_url` and optional key (LM Studio, vLLM, OpenRouter, institutional gateways) |
| `GeminiProvider` | `generateContent` / `streamGenerateContent?alt=sse`; roles user/model; `systemInstruction` |
| `OllamaProvider` | `/api/chat` NDJSON stream, `/api/tags` for models, `/api/version` health; default `http://localhost:11434`; no key |
| `MockProvider` | Scripted responses and chunk timing, error injection |

Model IDs are **never hardcoded in logic**. They come from `list_models()` (cached) or user entry. Suggested defaults ship in a data file that users can edit.

## 6.3 Provider profiles and routing

Profile = `{id, name, kind, base_url?, default_model, locality, enabled, data_policy}`. The key is stored in the keychain under service `org.edudesk.desktop`, account `ai:<profile_id>`.

**Task routing table** (`ai_routes`, editable in Settings → AI → Task routing):

| Task id | Example default | Fallback | Data classes allowed by default |
|---|---|---|---|
| `lesson.generate` | Claude profile | Ollama | course_meta, lesson_content |
| `lesson.review` | Claude | Ollama | course_meta, lesson_content, outcomes |
| `questions.generate` | OpenAI | Ollama | lesson_content, outcomes |
| `rubric.generate` | any remote | Ollama | outcomes, assessment_meta |
| `document.analyze` | Gemini (long context) | Ollama | resource_text |
| `research.summarize` | Claude | — | resource_text, citations |
| `textbook.extract` | Gemini | Ollama | resource_text |
| `differentiate` | Claude | Ollama | lesson_content, student_aggregate (opt-in) |
| `chat.general` | user choice | Ollama | user-typed text only |

Router logic:
1. Resolve the route for the task, or the global default.
2. If the app is offline (connectivity probe) or the route is marked "local only", pick the local fallback.
3. If that profile is unhealthy or has no key, try the fallback.
4. If nothing is available, return `AiError::NoProvider`, which the UI turns into a "Configure AI" action.

## 6.4 Streaming via Tauri channels

```rust
#[tauri::command] #[specta::specta]
async fn ai_run(state: State<'_, AppState>, req: AiTaskRequest, on_event: Channel<AiEvent>) -> Result<RunId, AppError>
#[tauri::command] async fn ai_cancel(state: State<'_, AppState>, run_id: RunId) -> Result<(), AppError>

#[serde(tag = "type")]
enum AiEvent { Started { run_id, provider, model, sent_preview_hash }, Delta { text }, Usage { input, output },
               Done { proposal_id }, Error { code, message } }
```

The output is stored as an **`ai_proposals`** row (`{id, run_id, target_type, target_id, kind: insert|replace|new_entity, content_json, status: pending|accepted|rejected}`). The UI shows a diff or preview with **Insert**, **Replace** (confirmation required) and **Discard**. Accepted content carries `origin='ai'`, which becomes `'ai_edited'` after a human edit, and shows a subtle "AI" badge. **Nothing is written to teaching material without acceptance.**

## 6.5 Data-sharing policy and PII redaction

```
ContextBuilder  →  [Fragment{class, source_ref, text}]  →  PolicyGate  →  Redactor  →  Payload Preview  →  Provider
```

- **Data classes**: `user_prompt`, `course_meta`, `lesson_content`, `outcomes`, `resource_text`, `citations`, `assessment_meta`, `student_aggregate`, `student_identifiable`.
- **PolicyGate**: each profile has allowed classes. **`student_identifiable` is never allowed for Remote providers.** For Local providers it requires per-request explicit consent and is off by default. Blocked fragments are dropped, and the UI lists exactly what was dropped and why.
- **Redactor** (always on, defense in depth):
  - Builds a dictionary from the `students` table (names, emails, student IDs) and replaces matches with stable placeholders (`[STUDENT_3]`).
  - Applies regexes for emails, phone numbers and ID-like patterns.
  - Optional local re-hydration on display.
- **Payload preview**: "Show what will be sent" is on by default for the first run per task and toggleable afterwards. A hash of the preview is logged in `ai_usage`.
- **References**:
  - System prompts forbid invented citations.
  - Grounded tasks may only cite provided `resource_id`/page tags (`[R:01H…, p.12]`), which are validated after generation.
  - Any free-form citation is checked against Crossref (DOI) and flagged **"Unverified — check source"** if it fails. Fabricated or invalid references are never silently inserted.

## 6.6 Usage tracking

Table `ai_usage(id, run_id, task, profile_id, provider, model, input_tokens, output_tokens, est_cost, latency_ms, status, created_at)`. Prompt and response bodies are **not stored** by default; an optional "keep AI history" setting has its own retention period. There is a user-editable price table, monthly budget warnings, and a Settings → AI → Usage chart (Recharts).

## 6.7 Local model support

- Ollama auto-detection probes `localhost:11434` and lists models. The UI suggests `ollama pull <model>` but never runs it automatically.
- Local profiles are marked "Offline-capable".
- Long-context documents are chunked by page, and retrieval uses FTS5 BM25 first. Embeddings (e.g. `sqlite-vec`) are a later open decision.

## 6.8 Testing

| Layer | Approach |
|---|---|
| Adapters | `wiremock` HTTP fixtures per provider: happy path, SSE stream, 401, 429 with retry-after, 5xx, malformed chunk |
| Router | Table-driven tests (offline, missing key, unhealthy, fallback) |
| Policy and redaction | Unit and property tests (`proptest`): a student name is never present in remote payloads |
| End-to-end | `MockProvider` selectable in dev builds. Playwright tests the streaming UI, cancel, and proposal accept/reject. |
| Live smoke | Opt-in `cargo test --features live-ai`, reading keys from the environment; never in CI by default |
