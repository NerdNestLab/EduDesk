# ADR 0010: Documents & Presentations: one document table, a fixed set of layouts, our own PowerPoint writer (Milestone 10)

Status: accepted, 2026-12-18

Scope from docs/08: "Documents & presentations (slide editor, PPTX import/export, printables)". Acceptance: the checklist at the end of this ADR.

## 1. One `documents` table for decks and printables

**Context.** The ER diagram in docs/03 had separate `DOCUMENT` and `PRESENTATION` entities. Decks and handouts share almost everything: a title, a course, an optional lesson they were made from, versions, the Trash.

**Decision.** One table, `documents`, with `kind` = presentation | handout | worksheet | printable (`0012_documents.sql`). Slides live in `slides` (one row per slide, ordered by `position`, content as JSON); printables keep their blocks in `documents.body_json`, the same `Block` list the lesson export (M4) and assessment papers (M8) already print. `document_versions` holds whole snapshots; `document_media` lists the pictures a document uses. The `PRESENTATION` entity of docs/03 is merged into `documents.kind`.

Documents are teaching material, not student records: they are not behind the privacy lock and they are part of normal backups. Student names can still appear in text a teacher types, so every export has *Hide student names* (on by default), which uses the M7 masking (`students::hide_students`). Speaker notes are left out of the PowerPoint file unless the teacher keeps them.

## 2. Saving: revisions and changed slides only

**Decision.** The editor keeps the open document in memory (`src/core/documents/store.ts`), with Undo/Redo (100 steps; typing in one box is one step until a pause or 4 s). Changes are saved 400 ms after the last edit, only the fields that changed, and only the slides whose content changed. Every save names the revision it was based on; Rust refuses a save based on an older revision (`AppError::Conflict`) and the editor then reloads the document and says so. Nothing is overwritten without being seen (another window, a restored version).

## 3. Versions

A version is a snapshot of the title, theme, paper, slides and body. Teachers save named versions; restoring one first saves the current state as an automatic version (*Before restoring a version*), so a restore can be undone. The newest 20 automatic versions are kept. Snapshots keep the pictures they use alive (`refresh_media`), so restoring never brings back a missing picture.

## 4. Ten layouts and six themes, shared between TypeScript and Rust

**Decision.** Slides are 16:9 (960 × 540 pt). There are ten layouts (title, section header, title and content, two columns, comparison, text and picture, picture with caption, title only, quotation, blank) and six themes (Clean, Night, Chalkboard, Warm, Academic, High contrast), described once in `src/core/documents/layouts.json` and `themes.json`. Rust reads the same files with `include_str!`, so the editor, the PDF and the PowerPoint file place every box in the same spot. A slide stores content per named box (`title`, `body`, `image`…), not coordinates; changing the layout moves text by role (title to title, headings to headings, bodies to bodies) and puts text with nowhere to go into the last text box or the speaker notes, so text is never lost. A picture with nowhere to go is removed, with an Undo.

Text is paragraphs with a list style (bullets, numbers, none), five indent levels, bold and italic. The editor writes it as one line per paragraph, a Tab per level, `**bold**` and `*italic*` (`markup.ts`); that is the only markup.

**Alternatives.** Free-form canvas editing (positions, sizes, fonts per box) was rejected for this milestone: it is a large editor of its own, and fixed layouts give decks that look consistent and survive PowerPoint, Google Slides and Keynote unchanged.

## 5. Shrink to fit, worked out the same way everywhere

A box whose text does not fit shrinks its text in steps (100, 90, 80, 70, 60 %). The estimate (`fit.rs` / `fit.ts`: characters per line from the font size, wrap at spaces, line height 1.2, paragraph spacing 0.3) runs in both languages and is checked against the same cases (`fit-cases.json`). The PowerPoint file carries the result as `normAutofit fontScale`, so PowerPoint opens it at the size the editor showed. The inspector says when a box is shrunk and when even 60 % is too small.

## 6. Our own PowerPoint writer and reader

**Decision.** `pptx_write.rs` writes the OOXML package by hand: a master, the ten layouts as real PowerPoint layouts with placeholders (so *Layout* in PowerPoint shows them and the text sits in placeholders, not loose boxes), the theme colours and fonts, notes slides with a notes master, hidden slides, pictures (cropped with `srcRect` for *Fill the box*), deterministic zip order and timestamps. `pptx_read.rs` reads `.pptx` files: EduDesk's own layouts are recognised by name and come back exactly; other files are mapped by placeholder type and position. The import keeps titles, text (levels, bullets/numbers, bold/italic), speaker notes, one picture per slide and hidden slides, replaces the design with an EduDesk theme, and lists everything else it changed (tables flattened into text, charts, SmartArt, video, drawn shapes and animations left out…) in a report. The original file is kept in the file store and can be opened from the deck.

Guards: `.ppt` and other OLE files are refused with a message; zips over 200 MB, more than 20,000 entries, over 1 GB unpacked, XML deeper than 256 levels or with a DOCTYPE are refused.

**Alternatives.** A library writer (none in Rust covers layouts, placeholders and notes masters) or LibreOffice conversion (an extra install) were rejected.

**Checks.** The tests check the package (every part well formed, content types, relationships, unique ids, determinism), the round trip, the report on a foreign file, refusal of bad files, and import of a file **saved by real PowerPoint** (`src/documents/fixtures/saved-by-powerpoint.pptx`). `scripts/verify-pptx.ps1` (Windows, PowerPoint installed) opens files read-only through COM, lists each slide's layout, placeholders, text and notes, and exports PNGs; it was used on both test decks and on the deck exported from the desktop app: no repair prompt, layouts and placeholders as written, rendering matching the editor.

## 7. PDFs through Typst

Decks export as PDF in three ways: slides (one per page), handout (six per page, A4 or US Letter) and speaker notes (each slide with its notes). They use the M4 Typst engine (`export::compile_pdf`, which can now serve pictures from memory) and the same layouts and shrink-to-fit. Printables export as PDF or Word through the existing document export.

## 8. Lesson → presentation → handout without AI

*Create presentation* and *Create handout* on a lesson (and *Start from* in the new-document dialog) draft a deck or a handout from the lesson's objectives, timeline and sections; preparation notes go to the first slide's speaker notes, the reflection is left out, long sections are split over slides so none shrinks below 80 %. *Make a notes handout* turns a deck into a printable with each shown slide's title, points and lines to write on. All of this is deterministic: the same lesson gives the same draft, and nothing is invented. A hash of the lesson's text is stored with the document, for a later "the lesson changed" hint.

## 9. Pictures

Pictures (PNG, JPEG, GIF, up to 20 MB) go into the content-addressed file store (M3), picked from a file, pasted (Ctrl+V) or chosen from the Library. `document_media` and the imported original are counted as in use, so *Remove unused files* never deletes them.

## Not in this milestone

Infographics, posters and illustrations; AI drafting of slides; pictures in printables; animations, transitions, charts, tables, SmartArt, video and audio on slides; a presenter view with notes and a timer; 4:3 slides; editing the master or custom layouts; opening the exports in Google Slides and Keynote by hand (only PowerPoint was checked); importing a `.pptx` over an existing deck (an import is always a new deck).

## Acceptance checklist

- A deck made in EduDesk opens in PowerPoint without a repair prompt, with real layouts, placeholders, notes and hidden slides ✔ (verify-pptx on the test decks and on a desktop export).
- A file saved by PowerPoint imports with its text, notes and pictures, and the report says what changed ✔ (fixture test and desktop import).
- Lesson → presentation → handout works without AI ✔.
- Slides, handout and notes PDFs ✔ (tests, viewed by eye); printables as PDF ✔ (desktop) and Word (the M4 export, not opened by hand this time).
- A save never overwrites a newer one ✔ (revision test).
- Versions restore, and a restore can be undone ✔. Documents go to the Trash and come back ✔.
