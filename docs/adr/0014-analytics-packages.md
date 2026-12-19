# ADR 0014: Analytics & Reports and Course Packages (Milestone 14)

Status: accepted, 2026-12-18

Scope from docs/08: P6 (M14–M17). M14 is `analytics` (Analytics & Reports) and `packages` (Course Packages). Acceptance: the checklist at the end of this ADR.

## 1. P6 is split into four milestones

**Context.** docs/08 lists P6 as one phase: analytics and reports, course packages (`.edupkg` with validation, preview and conflict resolution), a plugin host (sandbox), an opt-in community library, a signed auto-updater and v1.0. These are too large and too different for one milestone, and some depend on others: the community library exchanges packages, and plugins need a security review of their own.

**Decision.**

- **M14**: Analytics & Reports and Course Packages (this ADR).
- **M15**: the plugin host (sandbox, permissions, security review).
- **M16**: the community library (opt-in, built on packages).
- **M17**: the signed auto-updater and v1.0.

Each still needs the user's go-ahead before it starts.

**Alternatives.** Building packages and the community library together was rejected: the library needs a server, accounts and moderation decisions, and a package format that already works on its own.

## 2. Analytics count, they never name

**Context.** Teachers want to see how their courses are going: what is prepared, what the outcomes cover, how much class time there is, and how grades and attendance look. Students are the sensitive part (ADR 0007).

**Decision.** The Analytics page shows, for a period (an academic year, a term, the calendar year, the last 12 months or other dates) and the chosen courses:

- **Lesson preparation**: lessons by status (draft, ready, taught), the share ready or taught, and lessons dated or taught in the period.
- **Curriculum coverage**: outcomes, how many are taught (a lesson objective is linked to them) and assessed (a question tests them), objectives without an outcome, lessons without objectives.
- **Teaching time**: class meetings and hours on the calendar in the period (classes, labs and journal clubs; repeating events expanded, holidays skipped, via `occurrencesIn`) beside lessons dated and planned lesson hours.
- **Grades**: students, students with a result, average and median %, letters, below passing, missing marks, columns graded. Same rules as the gradebook (`gradebook::load`), current students only.
- **Attendance**: registers in the period, the rate ((present + late) / (present + late + absent); excused left out), counts per mark, weekly rates, and how many students are under 80% (with at least three marks).
- **Materials made**: assessments, questions, documents, concept maps and adapted lessons.
- **Term comparison**: courses with the same code in other terms, side by side.

Preparation, coverage, teaching time and comparisons are counted in TypeScript from the window's workspace. Grades, attendance, enrolment and the material counts are counted in Rust (`analytics_course_stats`), which returns numbers only. While EduDesk is locked it returns no grade, attendance or enrolment figures at all.

A report's settings (title, period, dates, courses, sections) can be **saved** (`saved_reports`) and opened again; figures are always counted afresh. Deleting a saved report has an Undo. A report is **exported** as PDF or Word (the shared document export, student names hidden) or as Excel (`analytics_export_xlsx`, one sheet per table, figures as numbers, header row frozen).

**Alternatives.** Storing figures in a snapshot table was rejected: it would go stale and would hold grade data outside the gradebook. Per-student charts were rejected for this milestone: they belong in the gradebook, which already shows students by name.

## 3. A course package is one course, without its students

**Context.** Teachers share courses with colleagues and move them between computers. A package must carry the plan and its materials, never the class, and an import must never change what is already there.

**Decision.** A `.edupkg` file is a zip holding:

- `manifest.json`: format `edupkg`, format version 1, the app and schema versions, the package's own id, the course it came from, the options chosen, counts, and the size and SHA-256 of every other entry.
- `content.json`: the course's rows, table by table.
- `files/<xx>/<sha256>.<ext>`: the library files and pictures the content uses.

**Always included:** the course's details, learning outcomes, units, chapters and lessons with their objectives, sections and components. **Options** (ticked by default unless noted):

- library items the lessons cite or the course owns, with their files and tags;
- questions, quizzes and exams, and rubrics (earlier printed versions stay behind);
- documents and presentations with their pictures;
- concept maps;
- adapted lessons;
- the standards the outcomes meet, with their frameworks;
- gradebook set-up: categories, weights and columns, never marks (off by default);
- lesson dates, status, the teacher's notes and after-class reflections (off by default; otherwise lessons arrive as drafts with no dates or notes).

**Never included:** students, groups, enrolments, attendance, grades, the calendar, deadlines, AI analyses, workspace notes, the portfolio and substitute packets. Only the tables listed in the package module are read. Student names typed in the course's text are replaced by "[student]" on export, as the export panel says.

**Alternatives.** Reusing the backup archive format was rejected: a backup restores a whole workspace with its ids, while a package must become new rows beside existing ones. Exporting several courses in one package was left for later.

## 4. Importing trusts nothing in the file

**Decision.**

- **Reading.** Only the entries the manifest lists are read, with size caps (manifest 16 MB, content 256 MB, 5,000 files of at most 1 GiB each) and every checksum checked, like backup archives (ADR 0004). A newer format or schema version is refused with a clear message.
- **Rows.** Every row gets a new id. Every column that points at another row must point inside the package; otherwise it is cleared or the row is skipped, depending on the column. A package therefore cannot attach itself to, or overwrite, anything already on this computer. Column names are checked against this database's own schema. JSON that holds ids (concept map resources, adapted lesson sources, slide contents) is remapped and validated.
- **Reuse.** Library items whose file has the same hash reuse the item already here (optional). Frameworks with the same name are reused, and their standards are matched by code (optional). Tags match by name.
- **Preview.** Opening a package (`packages_inspect`) runs the whole import as a dry run in a transaction that is rolled back. The preview then shows what the package holds, where it came from, matches and warnings. What the preview promises is what the import does.
- **Import.** Files are written first (by verified hash), then everything else in one transaction that also checks foreign keys. The result is a new course in the chosen term, with the name the teacher chose. Search is rebuilt afterwards.
- **Conflicts.** Imports are remembered (`package_imports`). If the same file, or another package of the same source course, was imported before, the preview says so. The teacher can add it as another course or **replace the earlier import**. Replacing sends the earlier course to the Trash, where it can be restored. It needs a tick that names the course, and it warns when units, chapters or lessons were changed since that import (those changes leave with it). Nothing is ever overwritten in place.
- The package path picked in the window is kept in Rust between inspect and import, so the window never passes an arbitrary path to import.

**Alternatives.** Merging an import into an existing course row by row was rejected: it would need a three-way merge of lessons the teacher may have changed, and could lose work silently.

## 5. Where the code lives

- Rust `src-tauri/src/analytics/` (5 commands: course stats, saved reports, Excel export) and `src-tauri/src/packages/` (5 commands: summary, export, inspect, import, history): `mod.rs`, `commands.rs`, `tests.rs`. The archive helpers in `archive.rs` are shared.
- Frontend `src/core/analytics/` and `src/core/packages/` (types; logic: preparation, coverage, teaching time, comparisons and the report document and sheets; package options, warnings and choices; typed commands with an in-memory browser preview), `src/modules/analytics/`, `src/modules/packages/`.
- Migration `0016_analytics_packages.sql` (docs/03 §3.3m).

## Not in this milestone

Charts of single students; predictions or AI-written commentary on figures; scheduled or e-mailed reports; several courses in one package; signing packages; exchanging packages online (M16); updating an earlier import in place.

## Acceptance checklist

- Analytics show preparation, coverage, teaching time, grades, attendance, materials and term comparisons for a period and chosen courses ✔ (vitest; Rust tests; browser preview; desktop on a copy of the real workspace with invented marks and registers, where the figures matched the hand count).
- Grades and attendance are counts only and are withheld while locked ✔ (Rust tests).
- Reports are saved, opened and deleted with Undo ✔ (browser preview), and exported as PDF and Excel ✔ (desktop; the files were read back). Word export uses the same document as PDF through the shared export.
- A package holds no student data and hides names typed in the text ✔ (Rust tests; desktop: the exported file was searched).
- Importing gives new ids, keeps everything that was here, reuses library files and frameworks, refuses broken or foreign links, and previews exactly what it does ✔ (Rust tests; desktop).
- Importing again offers to replace the earlier copy only with a confirmation, and the earlier course goes to the Trash ✔ (Rust tests; desktop).
