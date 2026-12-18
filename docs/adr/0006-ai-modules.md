# ADR 0006: AI modules that check their own sources (Milestone 6)

Status: accepted, 2026-12-18

## 1. An analysis is an ordinary gateway request with a structured reply

**Context.** docs/08 asks for Research-to-Lesson, Textbook-to-Curriculum and the Lesson Reviewer, with "every output a proposal" and "citations validated with page references". Building a second path to the providers would duplicate the policy gate, redaction, preview, routing and usage log from ADR 0005.

**Decision.** `AiRequest` gained an optional `analysis` (`AnalysisSpec`: kind `paper` / `textbook` / `review`, the library item, lesson or course, a page range, and for papers the mode `lesson` / `journal_club` / `case_study`). Rust adds the page-marked source text as `resource_text` fragments and the citation as `citations`, and swaps the system prompt for one that asks for a fixed JSON shape (`analysis.rs::instructions`). Everything else is the M5 pipeline: policy gate, redaction, *What will be sent*, routing and fallback, streaming, usage log. When the reply is complete Rust parses it (code fences tolerated), puts the real names back, checks it against the source (§3) and stores it in `ai_analyses`; the `done` event carries the `analysis_id`. A reply that is not valid JSON stores nothing and says so. An analysis cannot also target a lesson (that is the M5 suggestion path).

**Consequences.** The three modules inherit every privacy guarantee and test of M5. The tasks `research.summarize`, `textbook.extract` and `lesson.review` are routable like any other; `research.summarize` and `textbook.extract` now also accept `course_meta` (the course's level guides the wording).

## 2. Files are read page by page, once

**Decision.** The first time a library file is analysed (`ai_source_prepare`), Rust reads it page by page off the database lock (`extract::pages`: PDFs through `pdf-extract` per page; other documents split into parts of about 3,000 characters) and keeps the text in `resource_pages`, keyed by the file's checksum so duplicates share it and a deleted file takes its pages with it. `file_blobs.page_kind` records `pages`, `parts` or `none` (a scanned PDF with no text layer; EduDesk says so rather than guessing). At most 2,000 pages are kept; a request may carry at most 200,000 characters, and the teacher is asked to pick fewer pages.

**Printed page numbers.** Citations use the numbers printed in the document, not the file's page index. The offset is taken from the citation's page range when its length fits the file (pp. 721–724 on a four-page file → first page is 721), otherwise 0; the teacher can change it (`resources.page_offset`). The model sees `[Page 721]` markers, so the pages it cites are the printed ones.

**Chapters.** A light outline is detected from the page text: a line at the top of a page reading *Chapter / Unit / Part / Module N*; a contents page (three or more such headings) is skipped and a running header repeated on following pages counts once. The chapters are offered as one-click page ranges.

## 3. What is checked, and how it is shown

**Quotations (papers).** Each finding must carry a short verbatim quotation and the page it is on. `sources::check_quote` compares word sequences after folding case, accents, ligatures and end-of-line hyphenation; redaction placeholders match any word. Results: *exact* (starts on the cited page, may run onto the next), *other page* (found, but on another page: the badge gives the right one), *close* (80 % or more of the words in order: shown for the teacher to compare), *not found* and *no quotation*. Only exact and other-page count as verified; unverified findings start unticked and, if the teacher ticks one anyway, enter the lesson marked *[Unverified: check the source]*.

**Textbooks.** Unit and lesson page ranges are checked against the pages that were sent (*ok*, *outside*, *missing*); outside ranges start unticked. Each key concept is looked for on the unit's pages (`term_in`); concepts not found are flagged *not on these pages* (likely invented or from elsewhere).

**Review.** The local quick checks (measurable verbs, Bloom balance, timing, assessment, alignment, empty sections) run without AI in the window (`reviewChecks.ts`). The AI review's per-objective rewordings are applied only after a confirmation that shows before and after, are labelled AI, and can be undone.

**Show page.** Every quotation and page can be opened as the stored text of that page, with the quotation highlighted, so the teacher can compare without leaving EduDesk.

**Consequences.** EduDesk can say which quotations are in the PDF; it cannot say the model understood them. The interface never calls a result "verified" beyond what was checked, and the explanation the model writes for students is kept apart from the authors' findings and labelled *AI-written, not from the authors*.

## 4. Proposals become content only by the teacher's action

**Decision.** Results are kept in `ai_analyses` (`ready` → `applied` or `discarded`) and listed under *Earlier results*. *Create lesson* makes a new draft lesson (nothing existing changes) with the ticked findings, AI-labelled objectives and sections, and the paper attached with its page range. *Create units* asks first, then adds units and draft lessons after what the course has, each lesson linked to its pages. Reviews only change a lesson through §3's confirmed rewording.

## 5. Phone numbers and references

**Context.** The redactor (ADR 0005 §4) took "12 (1981) 721", volume, year and page in a reference, for a phone number.

**Decision.** A bracketed year (1500–2099) excludes a match from being a phone number. Area codes in brackets have three digits or start with 0, so no real phone number is lost.
