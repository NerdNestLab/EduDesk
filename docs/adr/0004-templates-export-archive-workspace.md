# ADR 0004: Templates, document export, CSV, backup archives and the personal workspace (Milestone 4)

Status: accepted, 2026-12-18

## 1. PDF through embedded Typst, Word through docx-rs

**Context.** Lessons must export to PDF and Word (docs/08: "Exports open in Word and LibreOffice"). Options for PDF: a headless browser, LibreOffice, wkhtmltopdf, a PDF drawing library, or Typst. Everything has to work offline on Windows, macOS and Linux without asking the teacher to install anything.

**Decision.** PDF is laid out by Typst, embedded as Rust crates (`typst`, `typst-pdf`, `typst-layout`, `typst-kit` 0.15 with the embedded fonts and system-font scanning). Word files are written with `docx-rs` 0.4. Both are produced in Rust from one plain document model (`export::Document`: title, subtitle, label–value lines, and blocks of headings, paragraphs with bold and italic runs, lists and tables), which the frontend builds from a lesson (`src/core/export/document.ts`). Fonts are looked up in the order Calibri, Carlito, Segoe UI, Helvetica Neue, Arial, Liberation Sans, DejaVu Sans, with Typst's embedded Libertinus as the last resort, so every computer produces a PDF. The system font scan starts in the background at launch.

**Consequences.** No external program or network access is needed, and the PDF looks the same everywhere apart from the font found. The app binary grows by the Typst compiler and its embedded fonts. The document model is deliberately small; richer documents (Course Builder handouts, Assessments) extend it rather than passing markup through.

## 2. Teacher text never becomes markup

**Context.** Typst source is a programming language: a lesson title like `#import "x"` or `#read("/etc/passwd")` must not run.

**Decision.** Every piece of teacher text is emitted as a quoted Typst string literal (`lit()`, which escapes backslashes, quotes and control characters) and placed with `#text(...)`/`#strong(...)`/`#emph(...)`. Only the fixed page template is Typst source. The Typst world gives access to no files at all (`OneFile`: the main source only), and the compiler gets no inputs. Word output passes text through docx-rs's own escaping. A test feeds Typst code and markup characters through and checks they come out as text.

**Consequences.** Teachers cannot style exports with Typst markup; formatting comes only from the document model (bold and italic runs, lists, tables).

## 3. Lesson templates the teacher makes

**Context.** Built-in templates (ADR 0001 §3) cover common structures, but the structures teachers need differ by subject, and a good lesson often comes with the same preparation notes every time.

**Decision.** Built-in templates stay app constants. Teacher templates are rows in `lesson_templates` (migration 0006): name, description, `parts_json` (kind, title and a share of the class time; shares are normalised to add up to 1 on save), optional `sections_json` starter text per lesson section and `objectives_json` starter objectives. Using a template replaces the timeline, fitted to the lesson's length in whole minutes; starter text only fills sections that are empty and starter objectives only an empty list, so nothing the teacher wrote is overwritten (`applyTemplate`, tested). Any built-in can be copied to make an own version; the timeline of a lesson can be saved as a template in one click. Deleting a template is immediate (confirmed in place) and does not touch lessons made from it, because lessons copy the structure rather than referring to the template.

**Consequences.** Templates are not versioned; editing one changes only future uses. They are part of backups and archives but not of CSV.

## 4. Notes and to-dos with generic links

**Context.** The Personal Workspace module (notes, to-dos) was planned for this phase, with links to "any course, lesson or document".

**Decision.** `notes` (title, body, pinned, Trash, sample flag) and `todos` (text, due date, done time, position, sample flag) link to things through one `entity_links` table (`owner_kind` note/todo, `target_kind` course/unit/lesson/resource/deadline/event). Because owners and targets live in different tables, triggers remove links when either side is deleted for good; while a target is in the Trash its links stay (so a restore brings them back) and the UI simply hides them. Links to things that do not exist are dropped on save. Notes are searchable (title and body) and go to the Trash; to-dos are deleted at once with Undo in the toast, as a to-do has little to recover. Lessons and courses show their linked notes and to-dos in a *Notes & to-dos* card when the module is on.

**Consequences.** Checklists inside notes and reminders (notifications at a time) are not part of this milestone. A link can only point at the kinds listed in the table's check constraint; new kinds need a migration.

## 5. CSV in TypeScript, import only adds

**Context.** Teachers keep lesson outlines and deadlines in spreadsheets.

**Decision.** CSV is written and read in TypeScript (`src/core/export/csv.ts`); Rust only opens and saves the file through the native dialogs. Writing: UTF-8 with a byte-order mark and CRLF (what Excel expects), and a cell starting with `= + - @`, tab or CR gets a leading apostrophe so it can never run as a formula. Reading: comma, semicolon or tab separated (taken from the header line), quoted cells with line breaks, columns matched by name in any order with common aliases, dates as `2027-01-15` or `15.01.2027` (never the ambiguous `01/02/2027`). Lessons, deadlines and to-dos can be imported; lessons, deadlines, to-dos, library references and courses can be exported. An import is planned first and shown row by row with problems named; it only ever adds rows (units named in the file are matched by title or created) and never changes or removes existing data. Student data is not part of these lists (that is M7, with its own privacy rules).

**Consequences.** XLSX is not supported yet (`calamine` stays planned for the Students milestone). A file imported twice creates its lessons twice; the preview makes that visible, and Undo-by-Trash works as for any lesson.

## 6. Full backup archive

**Context.** docs/03 §3.5 planned "`.edudesk-backup` zip containing DB snapshot + `files/` + manifest with checksums". Database backups alone do not carry library files.

**Decision.** `archive.rs` writes a zip with `edudesk.db` (a `VACUUM INTO` snapshot, deflated), every stored library file under `files/ab/<sha256>.<ext>` (stored without compression except text-like formats) and `manifest.json` (format and version, app and schema version, counts, and the size and SHA-256 of every entry). It is written beside the destination and renamed into place. Reading trusts nothing in the zip: only entries the manifest names are read, names must match the store's pattern exactly (no paths are taken from the zip), sizes are capped while reading, and every checksum must match before anything is used. Choosing an archive checks all of it (and the database's integrity and schema version) and shows its contents before the teacher confirms. Restoring adds the archive's library files that are missing (existing files are never replaced), unpacks the database as a pinned backup of kind `archive`, and restores that through the normal restore, which takes a `pre_restore` safety backup first and rolls back on failure. Only the archive checked in the dialog can be restored.

**Consequences.** Restoring an archive keeps the library files the current workspace has on disk, because the `pre_restore` backup may need them. Large libraries make large archives; there is no progress bar yet, and no scheduled or second-location archive (docs/03 §3.5 mentions both; they remain planned).
