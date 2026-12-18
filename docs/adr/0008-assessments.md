# ADR 0008: Question bank, frozen exam versions and rubrics (Milestone 8)

Status: accepted, 2026-12-18

Scope from docs/08: "Question bank, randomized exams, rubrics". Scores and the gradebook are Milestone 9; nothing in this milestone stores anything about students.

## 1. Read on demand, written straight to the database

**Context.** The workspace snapshot (ADR 0001) carries courses, lessons and notes to the window at start-up and writes them back through a write-behind queue and a crash journal. A question bank can hold thousands of questions, and an assessment's versions must agree with the questions they were made from.

**Decision.** Questions, rubrics and assessments live in their own tables (`0010_assessments.sql`) and reach the window through one command, `assessments_bank`, when the Assessments page opens. Every save (`question_save`, `rubric_save`, `assessment_save`, `questions_import`) goes straight to the database and returns the stored row, which the window shows. All checks run in Rust (`assessments::normalize_question` and friends): a single-answer question with two correct options, a matching question with one pair, a pool that draws zero questions, an outcome or rubric from another course, a question that would leave the course of an assessment using it — each is refused with a message that says what to fix. They go to the Trash (kinds `question`, `rubric`, `assessment`) and cascade from their course.

**Consequences.** They are not in the search index or the command palette yet. The browser preview has no question bank and says so.

## 2. Kind-specific data as JSON, checked on the way in

**Decision.** The seven kinds (single answer, multiple answers, true/false, short answer, numeric, matching, essay) share one `questions` table; what differs is in `body_json` (options with `correct` and `fixed`, accepted answers, value ± tolerance and unit, pairs, answer lines, marking guidance). Tags, outcomes, lesson, rubric, difficulty, Bloom level and origin (`manual`, `ai`, `ai_edited`, `imported`) are columns or join tables, so pools can filter on them in SQL later. Rust empties the fields a kind does not use. An AI-drafted question becomes `ai_edited` as soon as the teacher changes its wording; the window cannot relabel a question.

**Alternatives.** A table per kind was rejected: pools, export and the bank list would need a union of seven tables, and changing a question's kind would move rows between tables.

## 3. Versions are frozen papers

**Context.** A printed version must stay what was printed, and its answer key must match it, even if a question is edited or deleted afterwards.

**Decision.** *Make versions* builds papers A, B, C… (up to 26) and stores each as `paper_json` together with its random seed and a hash of the assessment settings it came from. Building: items in order; sections (part headings) split the paper and shuffling never crosses them; pools draw `count` questions matching tags (any of them, case ignored), kinds and difficulties from the course bank and optionally the shared bank, never a question already placed; with *shuffle questions* the questions of each part are shuffled; with *shuffle options* the options are shuffled except those marked to stay and "None/All of the above"; the right-hand column of matching questions is always mixed. The key (letters, "True", accepted answers, "4 ± 0.5 mol", "1 C, 2 A") is computed with the paper. The random numbers come from a small SplitMix64 generator in our own code, pinned by a test, so a stored seed rebuilds the same paper in any later version of EduDesk.

A version is marked **out of date** when the assessment's settings or items changed, or when a question on it was edited, trashed or deleted after it was made. It is never rebuilt by itself: the teacher chooses *Remake all* or keeps the printed one. If a pool cannot be filled, nothing is stored and the message names the pool and how many questions match.

## 4. Rubrics: levels × criteria × descriptors

**Decision.** A rubric has 2–8 levels (columns, each with points, best first by convention), up to 30 criteria (rows, each with a weight and optionally a course outcome) and a descriptor in every cell. Its maximum is the top level's points × the sum of weights. Ids of levels and criteria are kept across saves so scores recorded against them in Milestone 9 stay valid; ids belonging to another rubric are refused. Essay questions and whole assessments can point at a rubric of their course or a shared one.

## 5. AI drafts are analyses, never direct writes

**Decision.** Drafting questions (task `questions.generate`) and rubrics (`rubric.generate`) uses the M6 analysis pipeline (ADR 0006): the payload preview, the redactor and the policy gate apply; student data classes are not allowed for either task. The reply is parsed leniently, then every drafted question goes through the same `normalize_question` as a saved one and lists what is wrong; questions drafted from library pages must quote the pages, and the quotation is looked for there. Rubric levels are sorted best first with their descriptors, and missing cells are flagged. Drafts are stored as analyses (`ai_analyses.kind` widened to `questions` and `rubric`) and enter the bank or the rubric editor only when the teacher picks them; questions keep the `ai` origin label.

## 6. Printing through the existing export

**Decision.** Papers and keys are Documents (ADR 0004) built in the window (`versionsDocument`), with three new blocks: lettered lists for options, ruled answer lines and page breaks. Several versions and their keys go into one file, each starting on a new page. Student names that might appear in question text are hidden by default, as for lessons.

**Import.** Questions can be pasted or opened in Moodle's GIFT format; anything that cannot be read is listed and left out, and the import adds all questions or none.
