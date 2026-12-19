# 01 Software Architecture

> Written before the code, in Milestone 0. File paths here are from the original design; the code's actual layout is in the README (Project layout) and docs/09 (Key files).

## 1.1 Architectural style

EduDesk is a **local-first modular monolith**. It is one desktop process (Tauri 2) with two halves:

| Half | Runs | Owns |
|---|---|---|
| **Webview (React 19 + TS)** | Presentation, UI state, module composition, optimistic UI, undo stack | No direct disk, network or DB access. It talks only through the `DataPort` interface. |
| **Rust core** | Domain rules, persistence (SQLite), files, backups, AI gateway, document processing, import/export, background jobs, secrets | The single source of truth. It enforces every invariant. |

Rule: **the webview never talks to SQLite, the filesystem or the internet directly.** All access goes through typed Tauri commands. This keeps the CSP strict, keeps API keys out of JavaScript, and makes the Rust core testable without a UI.

## 1.2 Layers

```
┌──────────────────────────────────────────────────────────────────────┐
│ PRESENTATION (src/)                                                  │
│  App shell · Design system · Module UIs (modules/<id>) · Router      │
├──────────────────────────────────────────────────────────────────────┤
│ APPLICATION LOGIC (src/core)                                         │
│  Module registry & resolver · Event bus · Command/shortcut registry  │
│  Undo manager · Query cache (TanStack Query) · UI stores (Zustand)   │
├──────────────────────────────────────────────────────────────────────┤
│ DATA ACCESS PORT (src/data)                                          │
│  DataPort interface ──► MemoryAdapter (M0 preview only)              │
│                    └──► TauriAdapter (invoke + generated bindings)   │
╞═════════════════════════ IPC (invoke / events / channels) ══════════╡
│ COMMAND LAYER (src-tauri/src/commands) – thin, validates, maps errs  │
├──────────────────────────────────────────────────────────────────────┤
│ DOMAIN SERVICES (crates/core/services)                               │
│  Course duplication · Copy-from-master · Curriculum moves · Search    │
│  indexing · Module state planning · Settings                         │
├───────────────┬───────────────┬───────────────┬──────────────────────┤
│ DATA/STORAGE  │ AI GATEWAY    │ DOC PROCESSING│ IMPORT/EXPORT        │
│ crates/core   │ crates/ai     │ crates/docs   │ crates/packages      │
│ repo/ db/     │ providers,    │ PDF text,     │ CSV/XLSX, .edupkg,   │
│ migrations    │ router,policy │ DOCX, Typst   │ ICS, CSL-JSON        │
├───────────────┴───────────────┴───────────────┴──────────────────────┤
│ BACKUP/RECOVERY (crates/core/backup) · JOBS (src-tauri/jobs) · LOG   │
├──────────────────────────────────────────────────────────────────────┤
│ PLATFORM: SQLite (WAL) · data dir · OS keychain · reqwest(rustls)    │
└──────────────────────────────────────────────────────────────────────┘
```

| Layer | Responsibility | Key tech |
|---|---|---|
| Presentation | Shell, screens, components, a11y | React 19, Tailwind v4, Radix primitives, lucide-react, cmdk, dnd-kit, TipTap, Recharts |
| App logic | Module registration and contribution points, events, undo, shortcuts | Zustand (UI state), TanStack Query (server state cache) |
| Module management | Catalog, dependency resolution, enable/disable planning (UI side and Rust side) | `catalog/modules.json` shared by TS and Rust |
| Data/storage | Repositories, migrations, FTS5 search, file store | `rusqlite` (bundled) + `r2d2_sqlite` + `rusqlite_migration` |
| AI | Provider trait, routing, policy/PII gate, streaming, usage | `reqwest`, `tokio`, `keyring` |
| Document processing | Text extraction with page numbers, DOCX/PDF generation, PPTX | `pdfium-render` or `lopdf` (decision P2), `docx-rs`, `typst` |
| Import/export | CSV/XLSX, course packages, ICS, citations | `csv`, `calamine`, `zip`, `rrule`, `serde_json` |
| Backup/recovery | Snapshots, rotation, restore, integrity checks, crash markers | `VACUUM INTO`, rusqlite backup API |

## 1.3 Database access decision: **rusqlite, not sqlx or tauri-plugin-sql**

| Criterion | rusqlite (bundled) | sqlx | tauri-plugin-sql |
|---|---|---|---|
| Data access lives in Rust | yes | yes | no; it exposes raw SQL to JS (rejected) |
| Online backup API | yes, `backup` feature | not exposed | no |
| FTS5, JSON1, STRICT tables | bundled SQLite, recent | depends on system lib or bundled | n/a |
| Build friction | none | compile-time checks need a DB or `sqlx prepare` offline cache | n/a |
| Async | sync; wrap in `spawn_blocking` | native async | n/a |
| Future encryption | `bundled-sqlcipher` feature swap | possible, more friction | n/a |

SQLite is single-file, single-user and local, so async gives no throughput gain. rusqlite gives direct control (pragmas, backup, hooks, custom functions) and an easy SQLCipher migration path. Concurrency model: **one writer connection behind a `Mutex` and an r2d2 pool of 4 readers**. WAL mode means readers never block the writer.

## 1.4 Process model and IPC

```
React component
  └─ useCourse(id)  (TanStack Query)
       └─ dataPort.courses.get(id)
            └─ TauriAdapter → commands.courseGet(id)   (tauri-specta generated)
                 └─ invoke("course_get") ─────────────► #[tauri::command] course_get
                                                          └─ spawn_blocking → CourseRepo::get(&reader)
                 ◄────────── Result<CourseDto, AppError> ┘
Rust emits "db:changed" {entity:"course", ids:[..], op:"update"} ─► adapter.onChange ─► queryClient.invalidateQueries
Long-running work (AI stream, backup, import): Tauri v2 `Channel<T>` passed as a command arg → typed progress events
```

| Mechanism | Use |
|---|---|
| `invoke` commands | All CRUD and queries. Returns `Result<T, AppError>`. |
| Global events (`app.emit`) | `db:changed`, `backup:completed`, `app:recovery-available`, `job:updated` |
| `tauri::ipc::Channel<T>` | Per-request streams: AI token deltas, import progress, backup progress |
| Generated bindings | `tauri-specta` exports `src/data/adapters/tauri/bindings.ts` (commands and DTO types) on debug startup. The file is committed and CI checks it is up to date. |

Command naming: `snake_case` `<domain>_<verb>` in Rust (`course_create`, `curriculum_move_node`). The bindings expose `camelCase` (`courseCreate`). DTOs use `#[serde(rename_all = "camelCase")]`.

## 1.5 Shared services

| Service | Frontend facade (`ctx.services.*`) | Rust backing |
|---|---|---|
| `data` | `DataPort` repos | repos + commands |
| `events` | Typed in-app event bus | `db:changed` and other emitted events |
| `notifications` | Toasts (sonner) + persistent notification center | `notifications` table (P2) |
| `files` | `pickFile`, `importFile`, `openFile`, `revealFile` | Content-addressed file store, dialog plugin |
| `export` | Register exporters per entity type (PDF/DOCX/MD/CSV) | `crates/docs` |
| `search` | Global search providers for Ctrl+K | FTS5 `search_index` |
| `settings` | Scoped settings per module | `settings` table |
| `ai` | `ai.run(task, input, {onDelta})`; available only to modules declaring `ai:invoke` | `crates/ai` gateway |
| `backup` | `backupNow`, `list`, `restore` | `crates/core/backup` |
| `undo` | `undo.push({label, undo, redo})` | n/a (frontend command stack) |
| `navigation` | `navigate`, `openInPanel`, `recent`, `favorites` | `recent_items`, `favorites` |
| `jobs` | Observe job progress | `src-tauri/src/jobs` |

## 1.6 Error handling

Rust:

```rust
#[derive(Debug, thiserror::Error, serde::Serialize, specta::Type)]
#[serde(tag = "code", content = "details", rename_all = "SCREAMING_SNAKE_CASE")]
pub enum AppError {
    #[error("not found: {entity} {id}")]          NotFound { entity: String, id: String },
    #[error("validation failed")]                 Validation { fields: Vec<FieldError> },
    #[error("conflict: record changed")]          Conflict { entity: String, id: String },
    #[error("module disabled: {module}")]         ModuleDisabled { module: String },
    #[error("database error")]                    Database { message: String },
    #[error("io error")]                          Io { message: String },
    #[error("ai provider error")]                 Ai { provider: String, kind: AiErrorKind, message: String },
    #[error("policy blocked: {reason}")]          PolicyBlocked { reason: String },
    #[error("not supported in this environment")] NotSupported,
    #[error("internal error")]                    Internal { message: String },
}
```

- Internal errors are logged with full context. The UI gets a sanitized message plus a correlation id.
- Frontend: `AppError` class (`code`, `details`). Validation errors map to form fields. Other errors produce a toast with "Copy details". There is a **React error boundary per module route and per dashboard widget**, so a crash in one module never takes the shell down.
- Optimistic concurrency: mutable aggregates carry `updatedAt`. Updates send `expectedUpdatedAt`, and a mismatch returns `Conflict`, after which the UI offers a reload or overwrite choice. This matters for crash-recovered drafts.

## 1.7 Background jobs

`JobManager` in Rust (`tokio` tasks, `CancellationToken` from `tokio-util`):

| Job | Trigger | Cancellable |
|---|---|---|
| Auto backup | Startup (if last backup is older than the interval), every N hours, on exit | no |
| Search reindex | After migration, on demand | yes |
| Trash purge | Daily (items deleted over 30 days ago, configurable) | no |
| Import/export (P2+) | User | yes |
| AI runs (P3) | User | yes |
| Text extraction and thumbnails (P2) | File import | yes |

Jobs report through `Channel`s or a `job:updated` event `{id, kind, progress 0..1, status, message}`. The status bar shows active jobs.

## 1.8 Security model

| Control | Configuration |
|---|---|
| CSP | `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' asset: http://asset.localhost data: blob:; font-src 'self' data:; connect-src ipc: http://ipc.localhost; object-src 'none'; frame-src 'none'`. There is **no external `connect-src`**: all network traffic goes through Rust. |
| Capabilities | `capabilities/main.json` for window `main` only: `core:default`, `dialog:allow-open`, `dialog:allow-save`, `log:default`, `opener:allow-open-url` (https only), plus app commands. **No `fs` plugin exposed to the webview.** |
| Asset protocol | Enabled only for previews, scoped to `$APPDATA/files/**` and `$APPDATA/cache/**` |
| Secrets | API keys live in the OS keychain (`keyring` v3: Windows Credential Manager, macOS Keychain, Secret Service on Linux). Keys are **write-only from the webview**. It can only read `{hasKey, last4}`. |
| Navigation | `on_navigation` blocks any non-app URL. External links open through the opener plugin after a confirmation tooltip. |
| Single instance | `tauri-plugin-single-instance` prevents two processes writing the same DB. |
| Release | Devtools off; `withGlobalTauri: false`; no auto-updater in 1.0 (ADR 0017 §1); installers built by `release.yml` into a draft release, not yet code-signed (macOS ad-hoc). |
| Student privacy | AI policy gate (doc 06); PII excluded from packages by default; optional app lock and SQLCipher (P4 decision). |
| Plugins (future) | Sandboxed iframe plus permission broker (doc 02 §2.10) |

## 1.9 Storage layout

Default root is `app_data_dir()` (Windows: `%APPDATA%\org.edudesk.desktop\`). It is user-relocatable: a pointer file `location.json` in `app_config_dir()` holds the chosen path. A relocation copies, verifies checksums, switches the pointer, and keeps the old copy until the user confirms.

```
<data-root>/
  edudesk.db (+ -wal, -shm)
  files/ab/cdef…            # content-addressed by sha256 (dedup), P2
  backups/2026-12-18T09-30-00Z_auto.db + .json sidecar
  exports/  cache/thumbs/  logs/  crash/  session.lock
```

## 1.10 Logging and crash recovery

- **Logging**: `tauri-plugin-log` with targets LogDir (rotating, 5 × 5 MB), Stdout (dev) and Webview (dev). Frontend `console.error` is forwarded. The level is configurable in Settings. **Student names and AI prompt bodies are never logged.**
- **Panic hook**: writes `crash/<ts>.txt` (version, OS, backtrace, last 200 log lines) and shows a dialog offering "Open crash folder". Nothing is sent anywhere automatically.
- **Unclean shutdown detection**: `session.lock` is written at startup and removed on clean exit. If it is present at startup, the app (1) runs `PRAGMA quick_check`, (2) emits `app:recovery-available` when `drafts` rows exist, and (3) if the integrity check fails, opens in read-only mode and offers a restore from the latest valid backup.
- **Drafts**: editors autosave to `drafts` (debounced 1.5 s) before committing. On recovery, the user sees "Restore unsaved changes to *Lesson 4: Photosynthesis*?" alongside a diff.
