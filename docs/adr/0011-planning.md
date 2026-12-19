# ADR 0011: Semester Auto-Planner and Learning Outcome Mapper: deterministic planning over the workspace (Milestone 11)

Status: accepted, 2026-12-18

Scope from docs/08: P5 (M10–M13) lists "documents & presentations, auto-planner, differentiation, outcome mapper, concept maps, substitute mode, portfolio" without a split. Acceptance: the checklist at the end of this ADR.

## 1. How P5 is split

**Decision.** M10 was Documents & Presentations (ADR 0010). The six modules left are split in pairs by what they work on:

- **M11 (this ADR): planning.** `auto-planner` (Semester Auto-Planner) and `outcomes` (Learning Outcome Mapper). Both read the course plan the teacher already has (units, lessons, objectives, calendar, outcomes, assessment questions) and need no AI.
- **M12:** `differentiation` and `concept-maps`.
- **M13:** `substitute` (substitute mode) and `portfolio`.

docs/08's P5 row records the split.

## 2. The planner proposes; lesson dates stay the only schedule

**Context.** Lessons already have a planned date (M2), shown in the calendar and the lesson planner. A second "schedule" table would drift from it.

**Decision.** The planner is pure TypeScript (`src/core/planning/planner.ts`, tested with vitest). From a course it takes the lessons in curriculum order (unit, chapter, then lesson position), the course's classes in a date range, and the exam days, and returns a plan: each lesson's proposed class, the lessons that do not fit, spare classes and warnings. Applying a plan writes the changed lessons' dates through the normal workspace save, as one step with Undo. Nothing else is stored except the planner's per-course choices (`planner_settings`: locked lessons, the date range if changed, class days and time for courses without classes, keep exam days free, the plan chosen last).

- **Classes** are the course's class, lab and journal-club events in the calendar between the first and last day (repeating events expanded, holidays skipped). A course with no classes in the calendar uses class days and a time the teacher picks. The range defaults to today (or the term start, if later) to the term end.
- **Exam days**: with *Keep exam days free* on, a class on a day with an exam event or an exam deadline of the course gets no lesson.
- **Fixed lessons keep their date**: taught lessons, lessons the teacher locked, and lessons moved by hand in the preview. A taught lesson without a date is left out. A fixed lesson on a day without a class is kept and listed.
- **Three plans side by side**: *In order* (each lesson in the next class), *Catch-up after units* (a spare class after each unit, when there is room) and *Review before exams* (the class before each exam kept for review). Each card shows lessons planned of the total, the last lesson's day, spare classes and how many lessons move.
- **Warnings**: lessons with no class left (applying clears their date: the dialog says so), lessons longer than their class, lessons that end up out of curriculum order because of fixed dates, and lessons on exam days.
- Lessons dated before the first day but not marked taught are planned again, and a notice names them (mark them taught, or lock them, to keep their dates).

**Alternatives.** An AI scheduler was rejected: the problem is small and exact, and a teacher must be able to predict the result. A constraint solver was rejected for the same reason; the three plans cover the choices teachers asked for.

## 3. Outcomes, objectives, questions and standards

**Context.** Course outcomes (M2) have stable ids; lesson objectives can name an outcome (`lesson_objectives.outcome_id`); questions link to outcomes (`question_outcomes`, M8).

**Decision.**

- **Coverage** (`src/core/planning/coverage.ts`, pure): a matrix of outcomes × units, each cell the number of lesson objectives linked to the outcome in that unit (plus a "No unit" column when needed); per outcome the lessons that teach it, the Bloom levels of its objectives, the assessment questions that test it and the standards it meets. Question counts come from Rust (`outcomes_assessed`: questions linked to the outcome and the assessments that contain them, trashed ones left out); pool-only questions are not counted.
- **Findings**: outcomes not taught in any lesson; outcomes with no assessment question; outcomes taught only at Remember/Understand; outcomes with no standard (when a framework exists); objectives with no outcome (linked in place from the list); repeated objectives (the same text once normalised, or ≥80 % word overlap with at least three words); and each framework's standards no outcome meets.
- **Standards frameworks** are the teacher's own lists (curriculum, accreditation criteria, department goals), shared by all courses: `standards_frameworks`, `standards` (code, text, group, position) and `outcome_standards`. They are typed, pasted from a document or spreadsheet, or read from a CSV file (`standardsImport.ts`: one standard per line with an optional code, group headings ending in ":", tab- or comma-separated rows with or without a header). A sample framework of 12 invented standards can be added. Saving names the framework's `updated_at`; an older one is refused (`conflict`), and the editor reloads. Standards that are kept keep their ids (and links); removing linked standards asks first. Frameworks go to the Trash; links to a trashed framework are kept, so restoring brings them back. Limits: 3,000 standards, 4,000 characters per text.
- **Outcomes** can be edited, reordered, added and removed on the mapper's *Course outcomes* tab (removing one that is used asks first; Undo), and the lesson planner has an outcome menu on each objective.
- **Reports**: the matrix as CSV; the matrix and findings as PDF or Word through the existing document export.

**Alternatives.** Shipping real national frameworks was rejected: licences differ per country and they change; teachers paste the list they work with. Weighting grades by outcome was left to a later milestone.

## 4. Where the code lives

- Rust `src-tauri/src/planning/` (`mod.rs`, `commands.rs`, `samples.rs`, `tests.rs`): settings (validated; damaged JSON falls back to the defaults), frameworks, links, assessed counts; 10 commands. Frameworks join the Trash (`Kind::Framework`), sample removal and purge.
- Frontend `src/core/planning/` (types, planner, coverage, standards import, typed commands with an in-memory browser preview) and `src/modules/auto-planner/`, `src/modules/outcomes/`.
- Migration `0013_planning.sql` (docs/03 §3.3j).

## Not in this milestone

AI scheduling or AI suggestions for outcomes and standards; writing planned classes back into the calendar as events; differentiation, concept maps, substitute mode and portfolio (M12, M13); frameworks shipped with the app or imported from online sources; outcome-weighted grade reports; pool questions in coverage; accreditation exports.

## Acceptance checklist

- A course's lessons are planned into its calendar classes, holidays skipped, exam days kept free, taught and locked lessons left in place ✔ (vitest; desktop on a copy of the real workspace).
- Three plans can be compared, lessons moved by hand and locked, and a plan applied with one Undo ✔ (browser preview: move, apply, Undo; desktop: apply checked in the database, Undo).
- The coverage matrix and findings reflect lesson objectives, assessment questions and standards ✔ (vitest; desktop: an objective linked from the findings list was saved to the lesson).
- Frameworks are created from pasted text, edited without losing links unasked, trashed and restored with their links ✔ (Rust tests; browser preview paste; desktop edit, confirmation, Trash and restore from Settings).
- Coverage exports as CSV and PDF ✔ (desktop, files opened); Word uses the same export path (not opened by hand).
