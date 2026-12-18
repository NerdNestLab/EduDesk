# ADR 0005: The AI gateway (Milestone 5)

Status: accepted, 2026-12-18

## 1. Every AI request goes through Rust

**Context.** docs/06 asks for an optional, provider-independent assistant that never sends student data automatically and never stores keys in plain files. If the window built requests, any bug or injected script in the webview could send anything anywhere, and keys would have to be readable by JavaScript.

**Decision.** The webview only says *what* it wants: a task, the teacher's prompt, earlier turns, and references to context (`{kind: "lesson", id}`), plus an optional target for a suggestion. Rust (`src-tauri/src/ai/`) does the rest: reads the context from the database (`context.rs`), drops what the task or the provider may not receive (`policy.rs`), replaces private details (`redact.rs`), picks the provider (`router.rs`), streams the reply back over a Tauri `Channel`, logs usage and stores suggestions (`run.rs`). The CSP still allows no remote origins for the webview.

**Consequences.** One place to test for leaks. The window cannot mislabel what it sends; "What will be sent" is the exact payload Rust built (`ai_preview`), not a reconstruction.

## 2. Keys: OS keychain, write-only, session fallback

**Decision.** Keys are stored with the `keyring` crate (Windows Credential Manager, macOS Keychain, Secret Service on Linux), service `org.edudesk.desktop`, account `ai:<profile id>`. The window can set or clear a key, never read it: it sees `hasKey` and the last four characters (kept in `ai_profiles.key_hint` so the list does not touch the keychain). If no keychain is available (some Linux setups), the key is kept in memory for the session and the interface says so; it is never written to disk. Tests and `EDUDESK_KEYCHAIN=off` never touch the real keychain.

## 3. Data classes and the policy gate

**Decision.** Every piece of context carries a class (`user_prompt`, `course_meta`, `lesson_content`, `outcomes`, `resource_text`, `citations`, `assessment_meta`, `student_aggregate`, `student_identifiable`). A fragment is sent only if the task uses its class *and* the provider profile allows it. `student_identifiable` never goes to a provider on the internet, whatever the settings say; to a local model only with per-request consent and the profile's permission. Dropped fragments are listed with the reason. The lesson's after-class reflection is never sent (it is the teacher's notes and may be about students), as in exports.

**Consequences.** Until the Students module exists no context is classed as student records, but the rule is enforced and tested now (`policy.rs`, `ai::tests`).

## 4. Redaction of private details

**Decision.** Before anything leaves the computer, Rust replaces, in the prompt, earlier turns and context: names on the teacher's private list (whole names and each part of three letters or more, case- and accent-insensitive, on word boundaries, also with "'s") with `[NAME_n]`; e-mail addresses with `[EMAIL_n]`; phone numbers with `[PHONE_n]`; ID-like numbers (7–10 digits, or a prefix of up to three letters and 5–10 digits) with `[ID_n]`. Dates, DOIs, ISBNs and years survive. The placeholder map stays on the computer: replies and suggestions are shown and stored with the real names. The system prompt tells the model to keep placeholders as written.

**Tests.** The M5 exit criterion "a PII leak test with student fixtures passes": a twelve-student class list with accents, hyphens, apostrophes and particles, their e-mails, IDs and a phone number spread through a lesson, the prompt and the chat history; the built payload must contain none of them (`no_student_detail_reaches_a_remote_payload`). A property-style test redacts 3,000 generated sentences mixing names (full, partial, possessive, upper, lower, accent-stripped), addresses, IDs and phone numbers and checks for leaks. The whole pipeline runs through the test provider and checks what it actually received.

**Consequences.** A placeholder maps to the full name on the list, so a reply mentioning "[NAME_2]" shows "Tom Chen" even if the teacher wrote "Tom". Names not on the list are not caught; the Students module will feed its class lists in.

## 5. Providers: official SDK for Claude, plain HTTPS for the rest

**Decision.** Claude goes through Anthropic's official Rust SDK (`anthropic` 0.2, streaming). On the models that support it (Fable 5.2/5.1, Opus 5.5/5, Sonnet 5.5) requests opt into the server-side refusal fallback (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`), so a safety false positive does not end the request; not when a custom base URL is set. OpenAI and compatible endpoints (Chat Completions SSE), Gemini (`streamGenerateContent` SSE, key in the `x-goog-api-key` header, never in the URL) and Ollama (NDJSON) use `reqwest` with rustls. Model ids are never hard-coded in logic: they come from the provider's model list or the teacher; Claude's suggested default is `claude-opus-5-5`. `http://` is accepted only for this computer; anything on the internet must be `https://`. A test provider (canned replies, `#mock-slow`, `#mock-error:auth|rate|offline|refuse`) exists in development builds and tests only.

**Tests.** Each adapter is tested against a local mock server (`wiremock`) replaying its wire format: streamed text, token counts, finish reason, malformed chunks skipped, 401 with the provider's message, 429 with Retry-After, missing Ollama model, nothing listening. A live smoke test (`cargo test --features live-ai -- live`) uses keys from the environment and is never run in CI.

## 6. Routing and fallback

**Decision.** Per task (`ai_routes`): a provider (else the default profile, else the first enabled one), an optional model, a fallback (else the first local profile), and "local only". A fallback is tried only when the first provider fails *before any text arrived* (no key, offline, rate-limited, key rejected, server error); once text has streamed, an error ends the request so the teacher never gets two half-answers spliced together.

## 7. Suggestions are proposals

**Decision.** A request with a target (a lesson section or the objectives) stores its result in `ai_proposals` instead of the lesson. The lesson shows it as a card: *Insert* (below existing text, or as new objectives with a Bloom level guessed from the verb), *Replace* (after a confirmation when there is text to lose) or *Discard*. Accepted text goes through the normal lesson save, so Ctrl+Z works. Origins are stored: `ai` for accepted text, `ai_edited` once the teacher edits it or when AI text was added to the teacher's own; the editor labels them.

## 8. Usage log without content

**Decision.** `ai_usage` keeps task, provider, model, token counts, estimated cost, latency, status (ok, error, stopped, declined), error code, the number of redactions and a SHA-256 fingerprint of the payload; never the prompt or the reply. Costs come from an editable price table (USD per million tokens, matched by model id prefix, Claude prices filled in). A monthly budget warns when passed but does not block.

## 9. Preview before the first request of each kind

**Decision.** "What will be sent" appears before the first request of each task (or every request, if the teacher turns that on) and from the assistant at any time. It shows the provider, model and whether the text leaves the computer, what is included and left out with reasons, the placeholder table (marked as staying local), and the exact text.
