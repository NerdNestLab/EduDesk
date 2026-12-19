# 09 Initial Implementation Plan

## 9.1 Packages

**npm runtime**

| Package | Purpose |
|---|---|
| `react`, `react-dom` (19) | UI |
| `@tauri-apps/api` (2) | `invoke`, `isTauri`, events, channels |
| `@tauri-apps/plugin-dialog`, `@tauri-apps/plugin-log`, `@tauri-apps/plugin-opener` | File dialogs, logging, external links (M1) |
| `react-router` (7) | `createHashRouter` (safe under the custom protocol) |
| `zustand` | UI/workspace state |
| `@tanstack/react-query` | Async data cache plus invalidation from `db:changed` |
| `radix-ui` | Accessible primitives |
| `cmdk` | Command palette |
| `lucide-react` | Icon set |
| `clsx`, `tailwind-merge`, `class-variance-authority` | Styling utilities |
| `@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities` | Sidebar, tree, timeline, dashboard drag-and-drop |
| `react-resizable-panels` | Shell panels |
| `@tiptap/react`, `@tiptap/pm`, `@tiptap/starter-kit`, `@tiptap/extension-placeholder` | Lesson section editors |
| `recharts` | Dashboard and grade charts |
| `@tanstack/react-table`, `@tanstack/react-virtual` | Lessons table, grade grid preview |
| `zod` | Config schemas, form validation |
| `react-hook-form`, `@hookform/resolvers` | Forms |
| `date-fns` | Dates |
| `ulid` | IDs in the memory adapter |
| `sonner` | Toasts |
| `i18next`, `react-i18next` | i18n |
| `@fontsource-variable/inter`, `@fontsource-variable/jetbrains-mono` | Offline fonts |

**npm dev**: `vite`, `@vitejs/plugin-react`, `typescript`, `tailwindcss` (v4), `@tailwindcss/vite`, `@tauri-apps/cli`, `vitest`, `jsdom`, `@testing-library/react`, `@testing-library/user-event`, `@testing-library/jest-dom`, `@playwright/test`, `@axe-core/playwright`, `eslint`, `typescript-eslint`, `eslint-plugin-react-hooks`, `eslint-plugin-jsx-a11y`, `eslint-plugin-boundaries`, `prettier`, `prettier-plugin-tailwindcss`. Add `@wdio/cli`, `@wdio/local-runner` and `@wdio/mocha-framework` in M1, plus `cargo install tauri-driver`.

**Cargo** (M1 unless noted)

| Crate | Purpose |
|---|---|
| `tauri` 2, `tauri-build` | Shell (M0) |
| `tauri-plugin-log`, `tauri-plugin-dialog`, `tauri-plugin-opener`, `tauri-plugin-single-instance`, `tauri-plugin-window-state` | Platform features (log and window-state already in M0) |
| `serde`, `serde_json` | DTOs |
| `rusqlite` (`bundled`, `backup`, `serde_json`) | SQLite with FTS5/JSON1 |
| `r2d2`, `r2d2_sqlite` | Reader pool |
| `rusqlite_migration` | `user_version` migrations |
| `thiserror`, `anyhow` (internal) | Errors |
| `ulid`, `time` (or `chrono`) | IDs, timestamps |
| `specta`, `tauri-specta`, `specta-typescript` | Typed TS bindings |
| `tokio`, `tokio-util` | Jobs, cancellation |
| `sha2`, `hex` | Backup checksums |
| `once_cell` | Catalog static |
| `log` | Logging facade |
| dev: `tempfile`, `pretty_assertions` | Tests |
| P2/P3: `zip`, `csv`, `calamine`, `rrule`, `reqwest` (rustls, stream), `keyring`, `async-trait`, `eventsource-stream`, `wiremock`, `docx-rs`, `typst` | Later milestones |

## 9.2 Milestone 0: Brand and UI shell preview

The memory adapter used here is **temporary**. It exists only so the interface can be reviewed. It is loaded only when `isTauri()` is false **and** `import.meta.env.DEV` is true, or when `VITE_PREVIEW_DATA=1`. A persistent status-bar badge reads **"Preview data — not saved"**. Its data is seeded and in-memory, and resets on reload by design. Milestone 1 replaces it for all real use.

| # | Step | Key files | Verify |
|---|---|---|---|
| 0.1 | Scaffold: `npm create tauri-app@latest . -- --template react-ts --manager npm`. Set identifier **`org.edudesk.desktop`** (avoid a `.app` suffix, which macOS bundles object to), product name, window 1280×800 with minimum 1024×680. Run `git init`. Add MIT LICENSE, README, `.editorconfig`, Prettier, ESLint flat config, and TS strict (`strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`). Add `@/` alias. | `package.json`, `vite.config.ts`, `tsconfig.json`, `src-tauri/tauri.conf.json` | `npm run dev` serves in the browser; `npm run tauri dev` opens a window |
| 0.2 | Tailwind v4 (`@tailwindcss/vite`), fonts, `tokens.css` with the full dark/light token sets, `ThemeProvider` (dark default, System option, no flash), CSP in `tauri.conf.json` | `src/design-system/tokens.css`, `theme/*` | Toggle themes; check contrast with the axe Playwright spec |
| 0.3 | **Brand**: concept A/B/C SVGs, `Logo`/`LogoMark` components, dev-only `/__dev/brand` board (sizes 16–512, both themes). After the user chooses, run `npx tauri icon src-tauri/icons/app-icon.png` (1024 px export) and set the favicon. | `src/assets/brand/*`, `design-system/brand/*`, `app/dev/BrandBoard.tsx` | User picks a concept; the window, taskbar and favicon show it |
| 0.4 | Design-system primitives (Radix + cva) and the `/__dev/components` gallery | `design-system/components/*` | Gallery renders both themes; keyboard focus is visible everywhere |
| 0.5 | Module system: `catalog/modules.json` (all 23), `types.ts`, `registry.ts`, `resolver.ts` (plan enable/disable, cycle check), manifests for all modules (planned ones are metadata only) | `src/core/module-system/*`, `src/modules/*/manifest.ts` | Vitest: dependency closure, dependents, core lock, no cycles, catalog ↔ manifest consistency |
| 0.6 | Data port: `port.ts` interfaces (settings, modules, academic, courses, curriculum, lessons, templates, outcomes, nav, search, backups), `types.ts` DTOs shaped like the future Rust structs (camelCase), memory adapter with realistic seed data (2026–27 year, 2 terms, 4 courses mixing university and Grade 8, 1 master course, units → lessons with sections, objectives, timeline and outcomes, grade-preview data), `bootstrap.ts` adapter selection, TanStack Query hooks | `src/data/**` | Vitest **contract suite** `port.contract.ts` runs against the memory adapter. The same scenarios are mirrored as Rust tests in M1. |
| 0.7 | Shell: `AppLayout` (resizable panels), Sidebar (groups from enabled modules, favorites, recent, collapse, drag-and-drop reorder), Toolbar (breadcrumbs, contextual New/Undo/Redo/Export from the contribution registry, SaveStatus, AI toggle, notifications popover, theme toggle, workspace menu with academic-year switcher), RightPanel, StatusBar, CommandPalette (navigate, create, entity search), shortcuts service + help overlay, per-route error boundaries | `src/shell/**`, `core/services/shortcuts.ts`, `undo.ts` | Playwright: Ctrl+K opens and navigates; Ctrl+B collapses; disabling a module removes it from the sidebar |
| 0.8 | Dashboard with widgets (Today, Upcoming, Prep progress chart, Recent, Quick actions, Deadlines) and Customize mode (layout in settings) | `modules/dashboard/**` | Widgets render from seed data; layout survives in-session navigation |
| 0.9 | Courses: list by term + **Master Courses** section + Archived filter; create/edit dialog (color, icon, level); course detail with **Overview, Curriculum (tree, drag-and-drop, context menu, Copy/Move to course, Build-from-Master split view), Lessons, Outcomes, Grades (Preview)** | `modules/courses/**`, `modules/lesson-planner/tabs/LessonsTab.tsx`, `modules/assessments/tabs/GradesTab.tsx` | Copying a master unit into a course shows provenance ("from Master: Biology"); tree is keyboard-operable |
| 0.10 | Lesson Planner: header, section outline, TipTap section editors, objectives with Bloom chips, **timeline dock** with drag-resize and over-time warning, template picker (built-in templates from seed) | `modules/lesson-planner/**` | Adding components past the planned duration shows the amber overflow and banner; editing works with keyboard only |
| 0.11 | Module Manager (filters, cards, details sheet, enable/disable plan dialogs, sidebar order) and Settings pages (Appearance and Profile functional; Data & Backups shows "Available in the desktop app" in browser preview; AI shows a Phase 3 status card) | `modules/settings/**` | Disabling Lesson Planner warns about dependents and hides the Lessons tab; re-enabling restores it with data intact |
| 0.12 | States and polish: empty, loading and error states on every screen; tooltips; context menus; i18n keys; reduced motion | — | `tests/e2e/a11y.spec.ts` passes (no serious or critical axe violations, both themes) |
| 0.13 | **Review gate**: produce a screenshot set (dark and light) plus a short walkthrough; collect feedback; iterate | — | User approves the look and organization before M1 starts |

## 9.3 Milestone 1: Local persistence

| # | Step | Key files | Verify |
|---|---|---|---|
| 1.1 | Cargo workspace: `crates/core`; add dependencies; `AppState`; `AppError`; tauri-specta builder exporting `bindings.ts` in debug; CI check that bindings are current | `src-tauri/src/{lib,state,error,bindings}.rs` | `cargo build`; bindings generated |
| 1.2 | Paths and data root (`location.json`), DB open with pragmas, writer mutex and reader pool, `0001_foundation.sql`, `migrations.lock`, pre-migration backup, single-instance plugin, `session.lock` | `crates/core/src/db/*`, `paths.rs`, `migrations/*` | `cargo test migrations`: fresh DB → v1; `foreign_key_check` is clean |
| 1.3 | Idempotent seeding: `module_state` rows from the catalog using the onboarding preset; built-in templates | `services/seed.rs` | Running seed twice changes nothing |
| 1.4 | Repos and commands: settings, modules (`modules_plan_change`, `modules_apply_plan`), academic years/terms, courses (CRUD, archive, soft delete/restore, `course_duplicate`), curriculum (tree, create, rename, move, reorder, `curriculum_copy_to_course` with provenance), lessons (aggregate get/update, sections, objectives, components), templates, outcomes and links, favorites/recent, `search_query` + indexer, drafts | `crates/core/src/repo/*`, `services/*`, `src-tauri/src/commands/*` | Rust integration tests mirror the TS contract suite scenario by scenario |
| 1.5 | `TauriAdapter` implementing `DataPort` via the bindings; `db:changed` → query invalidation; `AppError` mapping; release builds tree-shake the memory adapter | `src/data/adapters/tauri/*` | The same UI works unchanged in `tauri dev`; edits persist across restart |
| 1.6 | Backups: `VACUUM INTO`, sidecars, GFS rotation, scheduler jobs (startup, interval, exit), "Backup now", list, pin, delete, **restore flow** with validation and `pre_restore` backup; Settings → Data UI | `crates/core/src/backup/*`, `commands/backup.rs`, `modules/settings/pages/Data.tsx` | `cargo test backup_restore`: write → backup → mutate → restore → data matches; a corrupted backup is rejected |
| 1.7 | Crash recovery: lock detection, `quick_check`, drafts recovery dialog, read-only mode for a newer schema or corruption; panic hook and logs | `backup/recovery.rs`, `shell/overlays/RecoveryDialog.tsx` | Kill the process mid-edit and relaunch; the recovery dialog offers the draft |
| 1.8 | Onboarding (first run): teaching context → module preset → create academic year/terms → optional "Load sample course" (written to the DB and flagged as sample, removable in one click) | `app/onboarding/*` | A fresh profile reaches the dashboard in under 2 minutes |
| 1.9 | CI: GitHub Actions matrix (windows-latest, macos-latest, ubuntu-22.04) running lint, `tsc`, vitest, Playwright (browser), `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test`, `tauri build` artifacts; WebdriverIO smoke on Windows and Linux | `.github/workflows/*`, `tests/desktop/*` | Green pipeline; installers downloadable |

### 9.3.1 Milestone 1 status (2026-12-18)

Done: 1.2 (open, pragmas, migrations, pre-migration backup, single-instance), 1.3 (first-run sample workspace, flagged `is_sample` and removable in one step; re-running is a no-op), 1.4 for the entities the current UI edits (settings, module state, years/terms, courses + outcomes, units/chapters/lessons with objectives, sections and timeline, weekly schedule, deadlines, favorites/recent), 1.5 (desktop data layer), 1.6 (backups: `VACUUM INTO` + sidecar, GFS rotation, start-up/interval/exit scheduler, Back up now, pin, delete, validated restore with `pre_restore` safety copy, Settings → Storage & backups). 15 Rust tests cover migrations, round trips, batch rollback, sample removal, backup → mutate → restore, corrupted-backup rejection and rotation.

Deliberate simplifications (revisit when they start to hurt):
- **One connection behind a mutex** instead of writer + reader pool: plenty for a single teacher's workspace and keeps writes strictly ordered.
- **Own `user_version` runner** (`src-tauri/src/db.rs`, migrations in `src-tauri/migrations/`) instead of `rusqlite_migration`; **hand-written typed `invoke` wrappers** (`src/core/data/backend.ts`) instead of tauri-specta (risk 1's fallback).
- **Write-behind queue** (`src/core/data/persist.ts`): the Zustand store stays the UI's read model; each action queues a full upsert of the changed entity, coalesced and flushed ~0.4 s later as one transaction; a refused batch reloads the workspace from the database and raises a notification. Pending writes are flushed when the window closes.
- The schema in `0001_foundation.sql` follows §3.3's conventions but uses the UI's vocabulary (course `name`, levels, component kinds) and only the tables in use; outcome links, templates, drafts and FTS search come with their features.
- Grade sheets remain a labelled preview (not saved) until the Assessments module; the browser tab (`npm run dev`) remains a labelled, unsaved interface preview.

**Completed later the same day (1.7–1.9):**
- **1.7 Crash recovery.** Migration `0002_drafts.sql` adds a `drafts` journal: every queued change is written there within ~60 ms, and the save that applies it deletes the draft in the same transaction. After a crash the start-up shows *Recover unsaved changes?* (recover or discard, with confirmation). An `app_meta.session_open` marker detects an unclean shutdown; `PRAGMA quick_check` runs on every start and a damaged file opens **read-only** (writes refused with `read_only`, red banner, no automatic backups that could rotate good copies away). A workspace that cannot be opened at all (damaged, or a newer schema) gets a screen listing backups to restore, which works with no open database (the current file is kept as a raw `pre_restore` copy first). Panics are logged; logs can be opened from Settings. Pages sit behind an error boundary. Verified in the desktop app by killing the process mid-typing: the draft held the 20 unsaved characters and recovery wrote them back.
- **1.8 Onboarding.** First run shows a four-step setup (teaching level and optional name → module preset with dependencies added → school year with semesters / terms / quarters / none and editable dates → sample courses or empty workspace) instead of importing the sample automatically. The sample year and terms are labelled "(sample)". `workspace_import` no longer marks the workspace initialised; only the end of setup does, so a setup that fails part-way runs again. Profile (name, level) is editable in Settings → Appearance. `EDUDESK_DATA_DIR` can point the app at another data folder (portable use, testing).
- **1.9 CI.** `.github/workflows/ci.yml`: frontend job (`tsc`, vitest, build) and a Windows/macOS/Ubuntu Rust job (`cargo fmt --check`, `clippy -D warnings`, `cargo test`), plus unsigned installers for `main`. Locally: 19 Rust tests, 6 vitest tests, clippy clean. Not yet run on GitHub (the project is not in a repository yet); Playwright and WebdriverIO smoke tests are still to come.

Not yet: moving the data folder (`location.json`), desktop smoke tests in CI.

### 9.3.2 Milestone 1.5 Hardening status (2026-12-18)

Done (details in `CHANGELOG.md`, decisions in `docs/adr/0001-trash-search-templates.md`):
- **Migration 0003** (`0003_trash_search.sql`): `deadlines.deleted_at`, partial indexes for the Trash, FTS5 `search_index`. Upgrades from v1 and v2 are tested (`every_older_version_upgrades_cleanly`, `milestone_1_data_survives_the_upgrade`). The real M1 workspace was upgraded v2 → v3 with its `pre_migration` backup, keeping 6 courses and 17 lessons.
- **Trash** (`src-tauri/src/trash.rs`, `src/core/data/trash.ts`, Settings → Trash): move, list, restore, delete permanently, empty, 30-day expiry at start-up. Backups are taken before every hard delete. Undo toast (`src/shell/Toasts.tsx`).
- **Content search** (`src-tauri/src/search.rs`): the command palette queries the index, with highlighted snippets.
- **Built-in lesson templates** (`src/core/data/lessonTemplates.ts`): seven structures, picker in the lesson timeline.
- **About → Diagnostics**, with copyable diagnostics that contain no paths or names.
- Tests: 30 Rust, 19 vitest. Clippy and `tsc` clean. Checked in the desktop app on a copy of the real workspace: search, template + undo, trash and restore of a lesson and of a whole course, delete confirmation, diagnostics.

Still open from the roadmap's M1.5 line: installers built and downloaded from CI (the bundle job runs on `main` and is not yet confirmed), Trash actions for deadlines in the UI (the backend supports them; the deadline editor comes with the Calendar in M2).

### 9.3.3 Milestone 2 Calendar status (2026-12-18)

Done (details in `CHANGELOG.md`, decisions in `docs/adr/0002-calendar.md`):
- **Migration 0004** (`0004_calendar.sql`): `calendar_events` (optional RRULE, `exdates`, `skip_holidays`, moved occurrences via `series_id` / `recurrence_date`, `ics_uid`) and `holidays`; weekly slots converted to weekly events for their term, `schedule_slots` dropped. Tested from v3 (`weekly_slots_become_weekly_events_for_their_term`) and on a copy of the real workspace (12 slots → 12 events, `pre_migration` backup taken).
- **Calendar logic** in `src/core/calendar/`: dates, recurrence expansion with holidays and exceptions, series edits (this / following / all), agenda (events + scheduled lessons), ICS parse / write / import plan. 32 unit tests, including the ICS round trip and Google-style files.
- **Calendar page** (`src/modules/calendar/`): day, week, month, semester, year views; event, deadline, terms and holidays dialogs; lessons panel with drag and drop; ICS import and export through native file dialogs (`file_open_text`, `file_save_text`).
- **Dashboard** reads the calendar: lessons scheduled on the calendar show under *Today's classes* and *This week*.
- Trash covers events (a series takes its moved occurrences) and holidays. Years and terms can be saved (`UpsertYear`, `UpsertTerm`).
- Tests: 36 Rust, 51 vitest. Clippy and `tsc` clean. Checked in the desktop app on a copy of the real workspace: upgrade, Dashboard, week view, real mouse drag of a lesson onto a class (saved with the class time), export of 31 items to .ics, re-import of the same file (0 added, 31 recognised), import of a Google-style file (time zone converted, cancelled date skipped, all-day event as holiday).

Exit criteria (docs/08): lessons scheduled on the calendar show on the Dashboard ✔; ICS round trip works ✔.

Not in this milestone: two-way Google / Outlook sync, automatic schedules (Auto-Planner, phase 5), deleting academic years and terms (courses point at them; needs a decision on what happens to their courses).

### 9.3.4 Milestone 3 Resources & Files status (2026-12-18)

Done (details in `CHANGELOG.md`, decisions in `docs/adr/0003-resources-files-citations.md`):
- **Migration 0005** (`0005_resources.sql`): `file_blobs` (content-addressed by SHA-256, extracted text and its status), `resources` (kind, course, file, URL, DOI, CSL-JSON citation, notes), `tags` / `resource_tags`, `collections` / `collection_items`, `lesson_resources` (with locator). Tested on a copy of the real workspace (v3 → v5, `pre_migration` backup taken).
- **Rust**: `library.rs` (file store, folder walk, import with progress / cancel / duplicates, read-only open copies, unused-file clean-up), `extract.rs` (PDF, OOXML, OpenDocument, HTML, RTF, text), `citation.rs` (DOI content negotiation and page meta tags via `ureq`, `offline` error). Search and Trash cover resources. Commands: `library_info`, `resources_import`, `resources_import_cancel`, `resource_open`, `resource_text`, `citation_lookup`, `open_url`. Asset protocol scoped to `<data>/files` for previews.
- **Frontend**: `src/core/library/cite.ts` (APA 7 / MLA 9 references, in-text citations, reference lists), `src/modules/library/` (Library page, detail panel with previews and citation editor, Add reference dialog), lesson *References & materials* card with *Cite*, course *Resources* tab.
- Tests: 50 Rust (plus an ignored live lookup test, run against doi.org), 60 vitest. Clippy and `tsc` clean. Checked in the desktop app on a copy of the real workspace: import of a folder of 502 files (500 added, 2 duplicates recognised, hidden files skipped) in about ten seconds with pages still switchable; text searchable right after; image, PDF and text previews; DOI lookup; an unreachable address falls back to manual entry. Lesson citing checked in the browser preview.

Exit criteria (docs/08): importing 500 files does not block the UI ✔; DOI lookup works, and offline it degrades to manual entry ✔.

Not in this milestone: OCR for scanned PDFs; citation styles other than APA and MLA; Zotero / BibTeX / RIS import and export (planned with Import/Export in M4); citations in exported documents (M4); a "replace file with new version" action.

### 9.3.5 Milestone 4 Templates, Import/Export & Workspace status (2026-12-18)

Done (details in `CHANGELOG.md`, decisions in `docs/adr/0004-templates-export-archive-workspace.md`):
- **Migration 0006** (`0006_workspace.sql`): `lesson_templates`, `notes`, `todos`, `entity_links` (+ unlink triggers). Tested on a copy of the real workspace (v3 → v6, `pre_migration` backup taken).
- **Rust**: `export.rs` (document model → DOCX with docx-rs, PDF with embedded Typst; teacher text only as string literals; background font scan), `workspace.rs` (templates, notes, to-dos, links), `archive.rs` (`.edudesk-backup` create / inspect / unpack with manifest checksums and strict entry names). Notes in search and Trash. Commands: `export_document`, `export_open`, `archive_create`, `archive_inspect`, `archive_restore`.
- **Frontend**: lesson export dialog (`src/core/export/document.ts`), template picker and editor (`TemplateDialogs.tsx`, `applyTemplate`), Workspace page with notes, to-dos and link picker (`src/modules/workspace/`), *Notes & to-dos* card on lessons and courses, CSV (`src/core/export/csv.ts`) with Settings → Import & export, archive card in Storage & backups. `inputCls()` fixes sized inputs app-wide.
- Tests: 59 Rust (plus 2 ignored: live DOI lookup, export samples), 71 vitest. Clippy and `tsc` clean. Checked in the desktop app on a copy of the real workspace: migration to v6; a note linked to a lesson and a to-do saved, linked and searchable; a lesson exported to Word and opened in Microsoft Word; lessons exported to CSV (17 rows, matching the database); an archive saved, a note moved to the Trash, the archive checked and restored (note back with its link, `pre_restore` backup taken). Template editor and applying a template with starter text checked in the browser preview.

Exit criteria (docs/08): exports open in Word ✔ (LibreOffice is not installed on the test machine, so opening there is still to be checked; the files are plain WordprocessingML written by docx-rs); archive restore works ✔.

Not in this milestone: XLSX import; Zotero / BibTeX / RIS; checklists and reminders in the workspace; scheduled archives or a second backup location; progress display for very large archives; deleting academic years and terms.

### 9.3.6 Milestone 5 AI Gateway status (2026-12-18)

Done (details in `CHANGELOG.md`, decisions in `docs/adr/0005-ai-gateway.md`):
- **Migration 0007** (`0007_ai.sql`): `ai_profiles`, `ai_routes`, `ai_usage`, `ai_proposals`, `ai_private_terms`. Tested on a copy of the real workspace (v6 → v7, `pre_migration` backup taken).
- **Rust** `src-tauri/src/ai/`: `context.rs` (lesson and course context from the database, reflection excluded), `policy.rs` (data classes; student records never remote), `redact.rs` (private names, e-mails, phones, IDs → placeholders, rehydration), `keys.rs` (OS keychain, write-only, session fallback), `providers/` (Claude via the official `anthropic` SDK with server-side refusal fallback; OpenAI/compatible, Gemini, Ollama over reqwest; test provider in dev builds), `router.rs` (task routes, default, fallback, local only), `run.rs` (payload, preview, streaming execution, fallback before first token, usage log, proposals, budget warning), `store.rs`, `commands.rs` (16 commands, Stop via `ai_cancel`). Lesson section and objective `origin` persisted.
- **Frontend**: `src/core/ai/` (typed commands with a `Channel` for streaming, shared store), Settings → AI providers (providers with Save and test, write-only key entry, allowed data, task routing, private names, preview setting, usage chart, budget, price table), assistant panel with streaming, Stop, errors with actions and the *What will be sent* dialog, suggestion cards on lessons (Insert / Replace with confirmation / Discard, undoable, AI labels). Dialogs render on `<body>`.
- Tests: 80 Rust (plus 2 ignored), including the PII leak test with student fixtures, 3,000 generated redaction cases, the full pipeline through the test provider, fallback, AI-off, and each adapter against a mock server (Claude through the SDK, OpenAI-compatible, Gemini, Ollama); 75 vitest. Clippy (also with `--features live-ai`) and `tsc` clean. Checked in the desktop app on a copy of the real workspace with the test provider: provider added and tested; private names saved; a chat with a name, an e-mail and an ID showed 4 replacements in the preview and real names in the reply; objectives suggested, added, undone and redone; a section replaced after confirmation and labelled, then *AI-assisted* after an edit; Stop; a rejected key with *Open AI settings*; usage chart and log; the database held origins, decisions and usage rows without text.

Exit criteria (docs/08): mock smoke ✔; live smoke: written (`cargo test --features live-ai -- live`) but not run, because it needs the teacher's own key or a running Ollama, neither of which is on the test machine; PII leak test with student fixtures ✔; runs fully with AI off ✔ (no provider → clear message, every module unaffected).

Not in this milestone: the Students module (so no class lists feed the private names yet, and no student data is ever offered as context); library file text as context; assessments and rubric generation screens (tasks are routed already); Bedrock/Vertex/Azure; prompt caching; attaching files to requests.

### 9.3.7 Milestone 6 AI Modules status (2026-12-18)

Done (details in `CHANGELOG.md`, decisions in `docs/adr/0006-ai-modules.md`):
- **Migration 0008** (`0008_ai_modules.sql`): `resource_pages`, `ai_analyses`, `file_blobs.page_kind`, `resources.page_offset`. Tested on a copy of the real workspace (v7 → v8, `pre_migration` backup taken).
- **Rust**: `extract::pages` (PDF page by page, other documents in parts), `ai/sources.rs` (stored pages, printed-page offset, chapter outline, quotation and concept checks), `ai/analysis.rs` (analysis spec, page-marked fragments, JSON reply schemas, parse → rehydrate → check → store), `run.rs` (analysis requests through the M5 pipeline, `analysis_id` on `done`), 6 new commands (`ai_source_prepare`, `ai_source_set_offset`, `ai_source_pages`, `ai_analyses`, `ai_analysis`, `ai_analysis_status`). The test provider answers analyses with scripted JSON that includes a wrong-page quotation, an invented quotation and an invented concept.
- **Frontend** `src/modules/ai-modules/`: Research → Lesson, Textbook → Curriculum and Lesson Quality Reviewer pages (preview status in the Module Manager, *AI tools* sidebar group), shared source picker, run status with Stop, quotation badges, page viewer, earlier results; `apply.ts` turns ticked results into lessons and units; `reviewChecks.ts` runs the local quick checks. Library *Make a lesson* / *Plan units*; lesson toolbar *Review this lesson*.
- Tests: 92 Rust (plus 2 ignored), new: page reading of a generated PDF, offsets, outline with contents page and running headers, every quotation outcome, concept and range checks, name rehydration in results, bad replies storing nothing, cascade on file delete; 85 vitest (10 new: paper and textbook application, locators, quick checks). Clippy and `tsc` clean. Checked in the desktop app on a copy of the real workspace with the test provider and two generated PDFs (a 4-page paper printed as pp. 721–724 with a private name in it, a 7-page textbook with a contents page and three chapters): page range taken from the citation; preview showed the name replaced; four quotations found, the wrong-page one shown as *Found on p. 722, not 721*, the invented one unverified and unticked; *Show page* highlighted the quotation; *Create lesson* made a draft with AI labels, the findings with pages, the unverified one marked, and the paper linked with pp. 721–724; chapters detected (contents page skipped) and set the range; units proposed, invented concept flagged, unit 3 unticked, 2 units and 4 lessons created with their page links; quick checks flagged a vague objective, the AI review suggested a rewording and *Use this wording* applied it after confirmation; Library shortcuts and the lesson toolbar's Review opened the right item.
- Found and fixed during the desktop check: the redactor took a reference's "12 (1981) 721" for a phone number; quotation and concept checks were case-sensitive ("Chromosomes" was not found for "chromosomes"); a store selector that returned a new array each render.

Exit criteria (docs/08): every output is a proposal ✔ (nothing enters a course without *Create* or a confirmed rewording); citations validated with page references ✔ (quotations checked against the stored page text, wrong pages corrected, unverified ones marked). Not run against a live provider (no key or Ollama on the test machine), so the quality of real model output against these schemas is untested.

Not in this milestone: OCR for scanned PDFs (they are reported as having no text); figures and tables in PDFs (text only); papers longer than about 200,000 characters per request (pick fewer pages); the Students module.

### 9.3.8 Milestone 7 Students status (2026-12-18)

Done (details in `CHANGELOG.md`, decisions in `docs/adr/0007-students-privacy.md`):
- **Migration 0009** (`0009_students.sql`): students, enrolments, groupings, registers, participation, all cascading from students and courses. Tested on a copy of the real workspace, which was still at v3: upgraded v3 → v9 in one start, `pre_migration` backup taken.
- **Rust** `src-tauri/src/students/`: storage and validation (unique student numbers, one group per grouping, register clashes, participation limits), class-list import with matching and a dry run, Excel/ODS reading (`calamine`), erasure with `secure_delete`, WAL truncation and optional cleaning of every backup (`backup::refresh_checksum` keeps them restorable), *mentions*, the `NameMask` for exports (`hide_students` on `file_save_text` and `export_document`), student terms in the AI redactor, sample class lists, and the privacy lock (`lock.rs`: Argon2id passphrase and recovery code, `AppState.locked` checked by every student command, slower retries). 25 new commands.
- **Frontend**: `src/core/students/` (typed commands, store, lock state), `src/modules/students/` (Students page, import / export / erase dialogs, the course Students tab with class list, attendance, groups and participation, `logic.ts` for column detection, random groups, attendance rate and retention), `shell/LockScreen.tsx` (lock screen and idle timer), Settings → Privacy *Student records* card, toolbar lock button, export options. Students module now *preview* in the Module Manager.
- Tests: 110 Rust (plus 2 ignored), 18 new for students, among them the roadmap's exit test (erasing a student removes every record about them and nothing else), erasure reaching backups that stay restorable, the erased name absent from the database file and its journal (this one fails with `secure_delete` switched off), Excel reading, import matching and enrolment counts, export masking and AI redaction; 98 vitest (13 new: column detection, name splitting, random groups, attendance rate, retention, dates without a time). Clippy and `tsc` clean.
- Checked in the desktop app on a copy of the real workspace: module switched on; sample class lists added; a CSV class list (with a byte-order mark, a blank line, an incomplete row and a repeated row) and a two-sheet Excel file imported into BIO 201 with the right outcome for each row and the existing student recognised by number; a register taken (absent, late 5 min); five random groups made, a student moved and the grouping saved; participation recorded; a passphrase set, the recovery code shown once, EduDesk locked from the toolbar, a wrong passphrase refused, the recovery code unlocked it and turned the lock off; with a passphrase set again the restarted app opened locked and the passphrase unlocked it; a manual backup taken and a student erased with backups: her name was then absent from the database, its journal and every backup, while other students were still found, and the cleaned backup's checksum matched and its integrity check passed.
- Found and fixed during the desktop check: the import preview's line numbers were off after a blank line (now numbered by position); the preview counted students already in the course as new enrolments; dates without a time showed a day early west of Greenwich (an older bug in the shared date formatter); the lock status arrived after the first paint, so the workspace could flash before the lock screen.

Exit criteria (docs/08): erasure cascade test passes ✔ (`erasing_a_student_removes_every_record_about_them_and_nothing_else`, plus the backup and file-content tests); PII excluded from exports by default ✔ (lesson, calendar and CSV exports hide student names, numbers and e-mails; class-list exports carry only ticked fields). Not checked by hand: the retention reminder (covered by a unit test; it needs a student who left a year ago), the idle-time lock (would need a wait of at least 5 minutes), AI preview with student names (no provider configured on the test copy; covered by the redactor test).

Not in this milestone: encryption of the database file (risk #8: SQLCipher still to decide; the lock is an access control, and full-disk encryption is recommended); grades and the gradebook (M9, Gradebook; M8 is the question bank and exams); seating plans and observations.

### 9.3.9 Milestone 8 Assessments status (2026-12-18)

Done (details in `CHANGELOG.md`, decisions in `docs/adr/0008-assessments.md`):
- **Migration 0010** (`0010_assessments.sql`): questions, rubrics, assessments with ordered items, and frozen versions. Tested on a copy of the real workspace: upgraded in one start, `pre_migration` backup taken.
- **Rust** `src-tauri/src/assessments/`: storage and validation for seven question kinds (multiple choice, multiple answer, true/false, short answer, numeric, matching, essay) with kind-specific bodies; rubrics (levels × criteria × descriptors, stable ids); assessments of questions, random pools and sections; versions A…Z as frozen papers made from a seed (SplitMix64, pinned by a test) and a source hash, so a version is marked *out of date* when its assessment or questions change; shuffles never cross sections; pinned options and "None/All of the above" stay put; matching answers always mixed. Trash kinds `question`, `rubric`, `assessment`. AI drafts of questions and rubrics through the M6 pipeline (`questions.generate`, `rubric.generate`), proposals only. Export gains lettered lists, answer lines and page breaks. 9 new commands; ids are assigned on first save.
- **Frontend**: `src/core/assessments/` (typed commands, store with Undo, model helpers, GIFT import parser, paper/key printing), `src/modules/assessments/` (question bank with filters and editor, rubric editor, assessment editor with pools and sections, version preview, print/export dialog, AI draft dialogs). The module is now *preview* and named *Assessments* in the sidebar; the course Grades tab links to it.
- Tests: 130 Rust (plus 2 ignored), 17 new for assessments (validation per kind, pools, seeds, sections, staleness, Trash) and 3 for AI drafts; 108 vitest (10 new: GIFT import, totals, pools, drafts to questions and rubrics, printing). Clippy and `tsc` clean.
- Checked in the desktop app on a copy of the real workspace: sample questions, rubric and quiz added; versions A and B made and previewed with and without answers (keys matched the shuffled options); a new multiple-choice question refused with empty options, then saved to the shared bank; editing a question marked both versions out of date, *Remake all* cleared it; papers and keys for A and B exported to a 4-page PDF; a new rubric saved; a question moved to Trash and restored with Undo, keeping its link to the quiz.
- Found and fixed during the desktop check: new questions, rubrics and assessments were refused because they had no id yet (now assigned on first save, with a test); the quiz settings switches had no visible label.

Exit criteria (docs/08 lists none for M8): the roadmap scope is met (question bank, randomised exams, rubrics). Not checked by hand: GIFT import and the AI draft dialogs (no provider configured on the test copy; both covered by tests), Word export of papers (covered by the export test).

Not in this milestone: scores, grade sheets and the gradebook (M9; risk #10 on the grade grid stays open for it); questions in the global search index; encryption of the database file (risk #8).

### 9.3.10 Milestone 9 Gradebook status (2026-12-18)

Done (details in `CHANGELOG.md`, decisions in `docs/adr/0009-gradebook.md`):
- **Migration 0011** (`0011_gradebook.sql`): grade settings, weighted categories, columns (free-standing or linked to an assessment, optional rubric), scores (points, missing, excused, late, comment) and rubric marks. Scores cascade from students, columns and courses. Tested on a copy of the real workspace, which was still at v3: upgraded v3 → v11 in one start, `pre_migration` backup taken.
- **Rust** `src-tauri/src/gradebook/`: storage and validation (`mod.rs`), the grade rules (`compute.rs`: points over maximum per category, missing as zero, excused and empty left out, drop-lowest with a fixed tie order, empty categories re-weighted, extra credit, total points without categories, letter from the rounded value), atomic score batches, rubric points worked out from the levels, sample grades, and CSV/Excel export (`export.rs`, plus a small `.xlsx` writer in `src-tauri/src/xlsx.rs`) with the M7 naming choices and "[student]" masking. Erasure counts grades and still cleans backups made before v11. 9 new commands, all behind the privacy lock.
- **Frontend**: `src/core/gradebook/` (typed commands, cell input parsing, tab-separated copy/paste, a store with one entry per cell, 120 ms coalesced saves, Undo/Redo, flush and clear before locking), `src/modules/gradebook/` (the grid, side panel, column, setup, rubric and export dialogs, dashboard) and the course *Grades* tab. The preview grade data in the window's store is gone; the dashboard *Grading* widget reads class averages from the gradebook.
- Tests: 149 Rust (plus 2 ignored), 19 new: three hand-worked reference sheets checked in the maths and again after storing them through the commands, drop-lowest ties, letters, cell checks and atomic paste, setup validation, linked and rubric columns, column moves and deletes, erasure and course-delete cascades (the M7 erasure test now includes grade rows), erasing with a v10 backup, averages without students who left, sample grades, export identification and masking, the `.xlsx` writer. 120 vitest (12 new: cell input, paste parsing, one subscriber per edited cell on a 40 × 60 sheet, a full-sheet paste under 16 ms, batching, revert on refusal, Undo/Redo). Clippy, `tsc` and the build clean.
- **60 fps** (risk #10): the development-only page `#/__bench/grades` (excluded from release builds) drives the real grid with an invented 40 × 60 sheet. In the development build, after one warm-up run, typing 200 scores, moving 240 cells, pasting five 40 × 10 blocks and scrolling all ran at a median of 16.7 ms per frame and a 95th percentile of 16.8–17.0 ms, with no frame over 20.9 ms and no long tasks. The cold first run had 18 of 400 typing frames over 20.9 ms (longest 50 ms).
- Checked in the desktop app on a copy of the real workspace: Students switched on and sample class lists added; *Add sample grades* in BIO 201; scores typed (including `4L` for late) and a 3 × 2 block pasted with `85%`, `EX` and an unreadable value (5 cells saved, the bad one named), then undone and redone in one step each; the sample quiz added as a column (title, 15 points and category filled in) with the sample rubric, and a student marked on it (9 of 12 → 11.25 of 15); the Tests weight and the scale changed (A–F with + and −). After each change the finals of six students were recomputed by an independent script from the database and matched the sheet. Dashboard tiles and charts checked; CSV with names and anonymous Excel with the comments sheet exported: no student name anywhere in the anonymous file, a comment naming the student came out as "[student] asked for a resit". A student with 11 scores and 3 rubric marks erased: all their grade rows gone, other grades and every column kept; the old v3 backups were skipped without errors. The home *Grading* widget showed the new class average.
- Found and fixed during the desktop check: the final percent dropped trailing zeros (62.0 showed as "62"); long column titles overlapped on the dashboard's chart axis (now the short title or the first 12 characters); the erase dialog did not say that grades are removed too.

Exit criteria (docs/08): weighted average matches reference spreadsheets ✔ (three hand-worked sheets in tests, plus the independent recomputation on the desktop copy); a 40 × 60 grid edits at 60 fps ✔ (measured above). Not checked by hand: the privacy lock with grades open (it would need a passphrase on the test copy; the lock hook saves pending edits and clears the sheet, and every gradebook command refuses while locked, as for M7), moving a column (*Move left* / *Move right* in the column dialog, opened from its header; covered by a test).

Not in this milestone: late penalties (late is recorded, not applied); a "mean of percents" option per category; copying a grade setup to another course; grades in the global search; encryption of the database file (risk #8).

### 9.3.11 Milestone 10 Documents & Presentations status (2026-12-18)

Done (details in `CHANGELOG.md`, decisions in `docs/adr/0010-documents-presentations.md`):
- **Migration 0012** (`0012_documents.sql`): documents (decks and printables in one table), slides, versions and the pictures they use. Tested on a fresh copy of the real workspace, still at v3: upgraded v3 → v12 in one start.
- **Rust** `src-tauri/src/documents/`: storage with revisions (a stale save is refused with the new `conflict` error), changed-slides-only saves, limits, versions, pictures in the file store (`mod.rs`); shrink-to-fit (`fit.rs`); a hand-written PowerPoint writer with real layouts, placeholders, notes and hidden slides (`pptx_write.rs`) and a reader with guards and a report (`pptx_read.rs`); slide, handout and notes PDFs through Typst (`pdf.rs`, using the new `export::compile_pdf`); samples; 16 commands. Documents join the Trash, sample removal and unused-file cleanup.
- **Frontend**: `src/core/documents/` (types, the shared layouts/themes/fit JSON, the fit port, text markup, pure slide edits, lesson → deck → handout generators, typed commands with an in-memory browser preview, the store with Undo/Redo and coalesced saves) and `src/modules/documents/` (list, deck editor with sorter, stage, inspector and notes, present mode, export, versions, import report, handout/worksheet editor). *Create presentation* / *Create handout* on the lesson toolbar.
- Tests: 166 Rust (plus 3 ignored), 17 new: package validity (well-formed parts, content types, relationships, ids, determinism), the round trip, import of a file saved by real PowerPoint, a foreign file's report, refusal of bad files, PDFs in three modes, the shared fit cases, layout/theme consistency, revisions and conflicts, versions, Trash and purge, pictures and unused-file cleanup, samples, the course field. 130 vitest (10 new: the same fit cases, markup round trips, layout changes keep text, slide-list edits, lesson → deck → handout). Clippy, `tsc` and the build clean.
- **PowerPoint check**: `scripts/verify-pptx.ps1` (Windows with PowerPoint; opens files read-only through COM, lists layouts, placeholders, text and notes, exports PNGs) on both test decks and on the deck exported from the desktop app: no repair prompt, every slide on the layout written, rendering matching the editor. The import fixture is a test deck edited and re-saved by PowerPoint.
- Checked in the desktop app on a copy of the real workspace: *Add samples*; the PowerPoint-saved fixture imported (10 slides, report: design replaced, nothing else lost); a bullet typed with bold on a picture slide (picture shown from the file store); a slide dragged to a new place; exported to .pptx (hidden slide left out, notes kept) and opened in PowerPoint; a version saved, a slide deleted, the version restored (the state before it kept automatically); the deck moved to the Trash and restored from Settings → Trash; the worksheet moved to the Trash and brought back with Undo; the worksheet exported as PDF. In the browser preview: lesson → presentation with the Night theme, editing with Tab and markers, Undo/Redo, layout change, new slide, present mode, the handout editor.
- Found and fixed during the checks: list thumbnails had a fixed width; the card menu only appeared on hover; the version name box was not focused; the sample worksheet printed its title twice; a long stretch of typing was a single undo step (now ends at a pause or after 4 s); the browser preview's samples were added twice after a reload; clearing a document's course was read as "no change" by Rust.

Acceptance checklist: ADR 0010, end. Not checked by hand: opening the exports in Google Slides and Keynote; picking a picture through the file dialog in the desktop app (the same command path as Library pictures and paste, covered by tests); the 6-up and notes PDFs from the desktop export dialog (the same Rust code as the tests, viewed by eye in the browser).

Not in this milestone (ADR 0010): infographics, posters and illustrations; AI slide drafting; pictures in printables; animations, charts, tables, SmartArt and media on slides; presenter view; 4:3; master editing; re-importing over an existing deck.

### 9.3.12 Milestone 11 Semester Auto-Planner and Learning Outcome Mapper status (2026-12-18)

Done (details in `CHANGELOG.md`, decisions in `docs/adr/0011-planning.md`; P5 split M11 planning / M12 differentiation and concept maps / M13 substitute mode and portfolio):
- **Migration 0013** (`0013_planning.sql`): planner settings per course, standards frameworks, standards, outcome–standard links. Tested on a fresh copy of the real workspace, still at v3: upgraded v3 → v13 in one start.
- **Rust** `src-tauri/src/planning/`: validated planner settings, frameworks with a conflict check and id-keeping saves, links, assessed-question counts per outcome, the sample framework; 10 commands. Frameworks join the Trash, sample removal and purge.
- **Frontend**: `src/core/planning/` (the pure planner and coverage, the standards paste/CSV reader, typed commands with an in-memory browser preview) and `src/modules/auto-planner/`, `src/modules/outcomes/` (coverage, course outcomes, frameworks). A *Course outcome* menu on lesson objectives; a *Coverage* button on a course's outcomes.
- Tests: 174 Rust (plus 3 ignored), 8 new: settings validation and fallback, framework create/save with kept ids and conflicts, links (unknown ids refused, kept through the Trash), assessed counts without trashed items, Trash and purge, samples. 147 vitest (17 new: classes and holidays, exam days, taught/locked/moved lessons, the three strategies, overflow and warnings, coverage cells and findings, repeated objectives, standards import formats). Clippy, `tsc` and the build clean.
- Checked in the browser preview: three plans over a longer range, a hand move, apply and Undo; an objective linked from the findings; the sample framework; a framework pasted with groups and codes; an outcome linked to a standard; a new outcome. In the desktop app on a copy of the real workspace: migration v3 → v13; plans on the real calendar; apply (dates checked in the database) and Undo; the sample framework; standards linked to an outcome; a linked standard removed (asks first, *Keep them* keeps it); the framework trashed and restored from Settings → Trash with its links; an objective linked from the findings (saved to the lesson); coverage CSV and PDF exported and opened.
- Found and fixed during the checks: typing a date into the planner's day boxes reset it mid-typing; lessons dated before the first day were listed as kept elsewhere; the coverage PDF's columns were all one width; the sample lessons' objectives had no outcomes, so the preview showed an empty matrix; the remove-standards question read awkwardly.

Acceptance checklist: ADR 0011, end. Not checked by hand: the Word report (same export path as the PDF); the PDF after the column-width change (the same table-width option the assessment exports use; the file was written, the viewer did not draw it); planning with class days for a course without calendar classes in the desktop app (vitest and the browser preview cover it).

Not in this milestone (ADR 0011): AI scheduling or suggestions; writing planned classes into the calendar; frameworks shipped or imported online; outcome-weighted grades; pool questions in coverage; accreditation exports.

### 9.3.13 Milestone 12 Differentiated Instruction and Concept Map Builder status (2026-12-18)

Done (details in `CHANGELOG.md`, decisions in `docs/adr/0012-differentiation-concept-maps.md`):
- **Migration 0014** (`0014_differentiation_maps.sql`): lesson adaptations, concept maps with their concepts and links, and `ai_analyses` widened for adaptation drafts. Tested on a fresh copy of the real workspace, still at v3: upgraded v3 → v14 in one start.
- **Rust** `src-tauri/src/differentiation/`, `src-tauri/src/concept_maps/`: validated content, revision-checked saves, stale objective links dropped, whole-map saves in one transaction with the map's checks, duplicate, the map PDF through Typst, samples; 12 commands. `src-tauri/src/ai/differentiate.rs`: the instructions per level and the draft check. Both kinds join the Trash, sample removal and purge. The test provider answers adaptation drafts.
- **Frontend**: `src/core/differentiation/` (copy of a lesson, strategies, fingerprint, readability, warnings, export document; typed commands with an in-memory browser preview), `src/core/conceptmaps/` (sizes, link ends, layered layout, course plan, SVG and PNG; typed commands with a preview), `src/modules/differentiation/` (versions, editor, compare, AI draft) and `src/modules/concept-maps/` (list, SVG editor with Undo/Redo and keyboard, inspector, export). An *Adaptations for other levels* button in the lesson planner.
- Tests: 192 Rust (plus 3 ignored), 18 new: adaptation create/save/conflict/validation, stale links, the draft check, no student data in the task, the AI draft through the whole pipeline (three planted problems found) and its bad requests, Trash and lesson deletion, samples; map validation, save and conflict, ids of another map refused and duplicate, outcomes of another course unlinked, a map without a course, Trash and course deletion, samples, the PDF. 162 vitest (15 new: lesson copy, fingerprint, readability and syllables, warnings, drafts, the export document; label wrapping, link ends, connect and remove, layout, course plan, SVG). Clippy, `tsc` and the build clean (the existing large-chunk notice aside).
- Checked in the browser preview: both modules on; the sample map; a map from the course plan (22 concepts); drag and Undo; a concept added by double-click and named; a link dragged and named; Delete and Ctrl+Z; a map trashed and restored from the toast; a *More support* version from the lesson, a strategy ticked, an edit saved, the comparison with readability figures, the version trashed and restored. In the desktop app on a copy of the real workspace: migration v3 → v14; sample versions; a version exported as PDF and Word (both read back); the sample map exported as SVG, PNG and PDF (all viewed); a map and a version trashed and restored from Settings → Trash; an AI draft with the test provider (what is sent: course and lesson only, no names; three problems flagged; added as a new version with its warnings).
- Found and fixed during the checks: the inspector's name box took the keyboard focus on every selection, so Delete and arrows edited the name; links and phrases were faint on the dark theme; the test provider had no answer for adaptation drafts; exports said "Extension (Extension)" and printed an empty Notes column.

Acceptance checklist: ADR 0012, end. Not checked by hand: the toast's Undo in the desktop app (the toast sat behind the taskbar; Settings → Trash was used, and the toast Undo was tried in the browser preview); the *Lesson changed since* banner in the desktop app (vitest covers the fingerprint); a real AI provider (the test provider stands in, as for M6 and M8).

Not in this milestone (ADR 0012): per-student versions; merging lesson changes into versions; readability for other languages; AI-generated maps; free-form shapes, curved links, groups and images on maps; collaborative editing; importing maps.

## 9.4 Risks and open decisions

| # | Item | Recommendation / mitigation |
|---|---|---|
| 1 | `tauri-specta` maturity across Tauri 2 minor versions | Pin versions. Fallback is `ts-rs` for DTOs plus hand-written invoke wrappers; the `DataPort` boundary isolates the UI either way. |
| 2 | **macOS WKWebView and Tailwind v4** (needs Safari 16.4+ CSS features) | Set `minimumSystemVersion` to 13.3, or fall back to Tailwind v3 if older macOS support matters. **Decide before M0.2.** |
| 3 | Linux WebKitGTK performance and quirks | Test the grid, TipTap and drag-and-drop on Ubuntu each milestone; avoid heavy `backdrop-filter` effects. |
| 4 | Linux keychain unavailable (no Secret Service) | Detect it, warn, and offer a session-only key; never write plaintext keys. |
| 5 | Memory adapter drifting from Rust behavior | Shared contract scenarios; the adapter is deleted from release builds and frozen after M1. |
| 6 | Rich-text storage format | ProseMirror JSON plus a `content_text` shadow (recommended). Markdown export comes via a TipTap serializer in M4. |
| 7 | Custom title bar (toolbar merged into the title bar) | Defer to after M1; native decorations first, because of macOS traffic lights and Linux window managers. |
| 8 | Encryption at rest for student data | **Partly done in M7**: an app passphrase (Argon2id) locks student records and the window (ADR 0007 §2). File encryption is still open: optional SQLCipher (`bundled-sqlcipher`, migrated via `sqlcipher_export`) would also have to cover backups and the archive. Until then, full-disk encryption is recommended in Settings. |
| 9 | PDF engine | Typst (embedded) for exports. Text extraction: **decided in M3**, `pdf-extract` (pure Rust, no bundled binary); pdfium stays an option for difficult PDFs (ADR 0003 §3). |
| 10 | Grade grid component | **Decided in M9**: our own DOM grid (`role="grid"`, memoised cells subscribing to their own store entry, one selection outline and one editor, `contain: strict`), no canvas and no virtualisation at class sizes; a 40 × 60 sheet measured at 60 fps (ADR 0009 §5). Row virtualisation can be added inside the grid if much larger rosters appear. |
| 11 | Citation rendering | **Decided in M3**: store CSL-JSON, format APA 7 / MLA 9 with EduDesk's own tested formatter; `hayagriva` or citeproc if more styles are needed (ADR 0003 §4). |
| 12 | Code signing (Windows SmartScreen, macOS notarization) | Needed before public release; budget for certificates in P6, unsigned builds until then. |
| 13 | Scope creep from 23 modules | Strict phase gates; planned modules exist only as catalog entries and status cards until their milestone. |

### Critical Files for Implementation
- `catalog\modules.json`
- `src\core\module-system\types.ts`
- `src\data\port.ts`
- `src\design-system\tokens.css`
- `src-tauri\crates\core\migrations\0001_foundation.sql`
