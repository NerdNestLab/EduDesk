# ADR 0009: Gradebook: weighted categories, a DOM grade grid and grades computed in Rust (Milestone 9)

Status: accepted, 2026-12-18

Scope from docs/08: "Per-course grade sheets, weighted categories, auto dashboards (the real Grades tab)". Exit criteria: the weighted average matches reference spreadsheets; a 40 × 60 grid edits at 60 fps (risk #10).

## 1. Grades are student data

**Context.** Scores are records about students. Milestone 7 (ADR 0007) keeps student data out of the workspace snapshot, the crash journal and the search index, puts it behind the privacy lock, and makes erasure reach every row and every backup.

**Decision.** Grades follow the same rules. They live in their own tables (`0011_gradebook.sql`), are read through `gradebook_get` when a course's Grades tab opens, and are written straight to the database. Every gradebook command checks the lock (`students::commands::unlocked`); `gradebook_averages`, used by the dashboard widget, returns nothing while EduDesk is locked. The workspace write-behind queue is never used for grades (it logs its batches). The Grades tab needs the Students module, since the rows are the course's class list.

`grade_scores` and `grade_rubric_scores` cascade from `students`, so erasing a student removes their grades; `record_count`, which erasure uses to report and to clean backups, counts both tables and skips them in backups made before v11. Scores refer to the student and the column, not to the enrolment: a student who leaves a course keeps their grades (shown under *Show students who left*) until they are erased.

The preview grade data the browser tab used to show (`gradeCategories`, `gradeRows` in the window's store) is removed; like the other student pages, the browser preview says the Grades tab works in the desktop app.

## 2. Setup and columns

**Decision.**
- **Settings per course** (`grade_settings`): the letter scale as JSON (label and minimum percent, any order, checked for duplicates and a band at 0) and the decimals shown (0–2). Courses without a row use the default A–F scale with one decimal. Presets: A–F, A–F with + and −, pass/fail.
- **Categories** (`grade_categories`): name, weight (0–1000, relative: weights need not add up to 100), *drop the lowest n* (0–20), colour, position. *Categories and scale* saves the whole set at once; removing a category leaves its columns without a category.
- **Columns** (`grade_columns`): title, short title for the header, maximum points (more than 0, up to 10,000), category, due date, *counts towards the final grade*, *extra credit*, optional rubric, position. A column can be **linked to an assessment** from Milestone 8; it then starts with the assessment's title, total points, due date and rubric (all changeable), and an assessment has at most one column. Deleting the assessment keeps the column and its scores, unlinked.
- **Scores** (`grade_scores`): points (up to twice the maximum, so bonus marks fit), a status (*missing* or *excused*, which carry no points), *late*, and a comment. A cell with nothing in it is deleted, not stored.
- **Rubric marks** (`grade_rubric_scores`): one level per criterion. Points = Σ(criterion weight × level points) ÷ rubric maximum × column maximum, worked out in Rust once every criterion has a level (before that the cell is ungraded). Changing a column's rubric clears its rubric marks; points are recomputed from the rubric when the sheet loads, so an edited rubric cannot leave stale totals.

## 3. How grades are worked out (`gradebook/compute.rs`)

The rules are written out for teachers on the "How grades are worked out" sheet of every Excel export.

1. A score is points ÷ maximum. **Empty** cells are ungraded and left out; **missing** counts as 0; **excused** is left out.
2. A **category's percent** is its total points over its total maximum (so a 100-point test weighs more than a 10-point quiz inside the same category). **Extra-credit** columns add points but no maximum. Columns that do not count are ignored.
3. **Drop lowest n** drops the n lowest scores by percent. Ties go to the larger maximum, then the earlier column. The last graded score in a category is never dropped, nor is extra credit.
4. The **final percent** is the weighted mean of the category percents. A category with nothing graded is left out and its weight is shared among the others. A weight of 0 shows the category without counting it.
5. With **no categories**, the final percent is total points over all counted columns. With categories, columns that have none are shown but not counted.
6. Results are kept unrounded; the displayed value rounds to the course's decimals (with a 1e-9 nudge, so 89.95 shows as 90.0 and not 89.9), and the **letter comes from the displayed value**, so the grade a student sees matches the number beside it.

**Alternatives.** Per-category "mean of percents" (each task weighted equally) was considered; points-based totals match what teachers' spreadsheets usually do and is the only rule for now. Late penalties are recorded (*late*) but not applied.

**Tests.** Three reference sheets worked out by hand (weighted categories with drop-lowest, missing and excused; total points with extra credit and not-counted columns; relative weights, a weight of 0, an uncategorised column and rounding at a band edge) give the same finals in the maths alone and after storing them through the commands.

## 4. Saving: atomic batches, coalesced in the window

**Decision.** `gradebook_save_scores` takes a list of cells and either saves all of them or none: every cell is checked against the course (column and student belong to it, points within twice the maximum, a known status, rubric levels from the column's rubric). It returns the stored cells and the new results of the students touched. Only a count is logged.

In the window (`src/core/gradebook/store.ts`), edits show at once, are gathered for 120 ms and sent as one batch; if Rust refuses it, the cells go back to what they were and a toast says why. Undo and Redo work on whole edits (a 40 × 10 paste undoes in one step). Before EduDesk locks, pending edits are saved and the sheet is cleared from memory.

## 5. The grade grid: DOM, not canvas, not virtualised (risk #10)

**Context.** Risk #10 weighed TanStack Table with virtualisation (accessible) against a canvas grid such as Glide (faster, weaker for screen readers).

**Decision.** A grid of our own, in the DOM (`src/modules/gradebook/GradeGrid.tsx`), with `role="grid"` cells:
- every cell is a memoised component that subscribes to its own entry in the store (key `student|column`), so typing one score re-renders one cell and that student's final grade, not the sheet;
- one selection outline and one editor input are positioned over the cells rather than rendered into each one;
- fixed row and column sizes, `contain: strict`, sticky name, final-percent and letter columns, and a footer of class averages per column;
- all rows and columns are rendered. A class of 40 × 60 columns is 2,400 cells, which the browser handles comfortably; virtualisation would add complexity to keyboard movement and sticky columns for no measurable gain at this size.

Keyboard: arrows, Shift to extend, Tab, Enter or F2 to edit, typing starts editing, Delete clears, Home/End, Page Up/Down, Ctrl+A, Ctrl+Z/Y, Ctrl+L marks late. A cell accepts `8`, `8,5`, `17/20` (scaled to the column), `85%`, `EX`, `M` and a trailing `L`. Copy and paste use tab-separated text, so blocks move to and from Excel, LibreOffice and Google Sheets; one copied value pasted into a selection fills it; values that cannot be read are listed.

**Measured.** A development-only page (`#/__bench/grades`, not in release builds) mounts the real grid with an invented 40 × 60 sheet and times every animation frame while it types 200 scores, moves 240 cells, pastes five 40 × 10 blocks and scrolls. In the development build (slower than release), after a first warm-up run: median 16.7 ms, 95th percentile 16.8–17.0 ms and no frame over 20.9 ms in every phase. The cold first run had 18 of 400 typing frames over 20.9 ms (longest 50 ms) while the page warmed up. Risk #10 is decided.

**Consequences.** If classes of several hundred students appear, row virtualisation can be added inside `GradeGrid` without changing the store.

## 6. Dashboards and export

**Decision.** The *Dashboard* view (Recharts, the existing chart style) shows the class average, the median, how many are graded and missing, the letter distribution, category and column averages, and one student's results with a line over time. Students who left are not in averages.

*Export…* writes CSV or Excel (`src-tauri/src/xlsx.rs`, a small writer on the `zip` crate already used by other exports) with the Milestone 7 privacy rules: a grade file is exported on purpose, so the dialog asks how students are named (names, the default; names and numbers; numbers only; anonymous), and contact details, notes and support notes are never included. With numbers or anonymous, student names in comments and column titles are replaced with "[student]" and rows are ordered by a hash rather than alphabetically, so the order does not reveal names. CSV has a byte-order mark for Excel and text that looks like a formula is prefixed with an apostrophe. The Excel file has a Grades sheet with frozen headers, the rules sheet, and optionally a *Late and comments* sheet.

**Not in this milestone:** late penalties; a "mean of percents" option per category; copying a grade setup to another course; grades in search; file encryption (risk #8).
