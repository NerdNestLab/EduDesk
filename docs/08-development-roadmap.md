# 08 Development Roadmap

| Phase | Milestone | Scope | Exit criteria |
|---|---|---|---|
| **P1 Foundation** | **M0 Brand & UI Shell Preview** | Scaffold, brand, tokens/themes, design system, module registry, full shell, Dashboard, Courses (+Master, tabs incl. Grades preview), Lesson Planner + timeline, Module Manager, Settings, all on the temporary memory adapter | Runs via `npm run dev` (browser) **and** `npm run tauri dev`. All screens reachable by keyboard. axe passes with no serious violations. **User signs off on look and feel.** |
| | **M1 Local Persistence** | SQLite + migrations, Rust repos and commands, Tauri adapter, module state persistence, courses/curriculum/lessons/outcomes CRUD, copy-from-master, duplicate, archive, trash, FTS search, backups + restore, crash recovery, onboarding | Data survives restart. Kill-process test loses less than 2 s of edits. Restore round-trip test passes. `cargo test` and vitest are green on all 3 OSes. No memory adapter in release builds. |
| | M1.5 Hardening | Built-in lesson templates, Trash UI, settings polish, CI installers (MSI/NSIS, DMG, AppImage/deb), logging, about/diagnostics | Installers build in CI. Upgrading from M1 data preserves everything (migration test). |
| **P2** | M2 Calendar | Day/week/month/semester/year views, terms/holidays, recurring events (RRULE), lesson scheduling by drag-and-drop, ICS import/export | Lessons scheduled on the calendar show on the Dashboard. ICS round-trip works. |
| | M3 Resources & Files | Content-addressed store, tags, collections, previews, duplicate detection, FTS on extracted text, **URL/DOI → CSL-JSON citation**, cite in lessons | Importing 500 files does not block the UI. DOI lookup works; offline it degrades to manual entry. |
| | M4 Templates, Import/Export, Workspace | Template editor, lesson PDF (Typst)/DOCX export, CSV import/export, full backup archive, notes/to-dos/entity links | Exports open in Word and LibreOffice. Archive restore works. |
| **P3** | M5 AI Gateway | Providers (Claude, OpenAI, Gemini, Ollama, compatible), keychain, routing, policy/redaction, streaming, proposals, usage | Mock and live smoke pass. A PII leak test with student fixtures passes. Runs fully with AI off. |
| | M6 AI Modules | AI Assistant panel, Research-to-Lesson, Textbook-to-Curriculum, Lesson Reviewer | Every output is a proposal. Citations are validated with page references. |
| **P4** | M7 Students | Records, CSV/XLSX import, attendance, groups, participation, privacy (retention, erasure, optional app lock / encryption) | Erasure cascade test passes. PII is excluded from exports by default. |
| | M8 Assessments | Question bank, randomized exams, rubrics | — |
| | M9 Gradebook | Per-course grade sheets, weighted categories, auto dashboards (the real Grades tab) | Weighted average matches reference spreadsheets. A 40×60 grid edits at 60 fps. |
| **P5** | M10–M13 | Documents & presentations (slide editor, PPTX import/export, printables; **M10 done**, ADR 0010); auto-planner and outcome mapper (**M11 done**, ADR 0011); differentiation and concept maps (**M12 done**, ADR 0012); substitute mode and portfolio (**M13 done**, ADR 0013) | Per-module acceptance checklists |
| **P6** | M14–M17 | Analytics & reports, course packages (`.edupkg` with validation, preview, conflict resolution; **M14 done**, ADR 0014), plugin host (sandbox; M15), community library (opt-in; M16), signed auto-updater and **v1.0** (M17) | Package round-trip between two installs with no silent overwrites. Plugin sandbox security review complete. |

Each milestone ends with a demo build, a changelog, an ADR for any decision taken, and the user's go-ahead before the next one starts.
