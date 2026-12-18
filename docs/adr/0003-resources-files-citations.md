# ADR 0003: Resource library, stored files and citations (Milestone 3)

Status: accepted, 2026-12-18

## 1. Files are copied into a content-addressed store

**Context.** Teachers add textbooks, papers, slides and worksheets that live all over their disk. Links to the original paths break when files are moved or renamed. The same PDF is often added twice under different names.

**Decision.** An added file is copied once into `<data>/files/ab/<sha256>.<ext>`, hashed while it is copied (through a `.incoming` temporary file, renamed into place). `file_blobs` holds one row per distinct content (size, MIME type, extracted text, text status); `resources` point at it by `blob_sha256`. A file whose hash is already in the library is reported as a duplicate, naming the resource it matches (also when that one is in the Trash), and is not added again. A resource's stored file cannot be swapped through a save: the content behind a resource only changes by adding a new file.

**Consequences.** Renaming or moving originals breaks nothing, and backups of the data folder carry the files with them. The store grows with what is added; files nobody uses any more (after a permanent delete, Empty Trash or the 30-day purge) are removed straight away and again at start-up. One import adds at most 5,000 files; hidden files, system files and links inside chosen folders are skipped, while files the teacher picks by name are always taken.

## 2. The library's copy is never handed to other programs

**Context.** "Open" must show the file in Word, Acrobat or a media player. If those programs could edit the stored copy, its content would stop matching its hash, and duplicates would no longer be recognised.

**Decision.** "Open file" copies the stored file to `<data>/cache/open/<sha12>/<original name>`, marks the copy read-only, and opens that copy with the default program. Previews in the app read the store directly through Tauri's asset protocol, whose scope is limited at run time to `<data>/files`. The content security policy allows `asset:` / `http://asset.localhost` for images, media and frames only.

**Consequences.** A teacher who edits an opened file saves it elsewhere, and adds the new version again if they want it in the library. The opened-file cache can be deleted at any time.

## 3. Text is extracted in the background, in Rust

**Context.** Search should find words inside PDFs and Office files (docs/08: "FTS on extracted text"), and importing 500 files must not block the UI.

**Decision.** Imports run on a background thread that takes the database lock per file, report progress as `library://import-progress` events and can be stopped. A separate background reader then extracts text (pdf-extract with panics caught, zip + quick-xml for docx / pptx / xlsx / odt / odp / ods, HTML and RTF readers, plain text), at most 150 MB read and 1 million characters kept per file. Each result is stored on the blob (`text_status` pending, done, none, failed) and indexed for search, with the first 300,000 characters of a file's text. The UI applies the results in batches a few times a second. This settles risk #9 (PDF text) for now: pdf-extract needs no bundled binary; pdfium stays an option if scanned or complex PDFs need it later.

**Consequences.** A 500-file import (mixed text, Word, PowerPoint, PDF and images) took about ten seconds in a debug build of the desktop app, which stayed usable throughout (pages could be switched mid-import), and the text was searchable seconds later. Scanned PDFs without a text layer have no text (no OCR). A file that fails to read keeps working as a resource; it is found by its title, tags and notes.

## 4. Citations are stored as CSL-JSON and formatted in TypeScript

**Context.** Risk #11 asked whether to render citations with `citation-js` (webview) or `hayagriva` (Rust / Typst). Teachers need APA and MLA in lessons now; exports come in Milestone 4.

**Decision.** Each resource can carry a CSL-JSON item (`csl_json`), the format Zotero, Mendeley and citeproc use. EduDesk formats it with its own small APA 7 and MLA 9 formatter (`src/core/library/cite.ts`: references with italics, in-text citations with page locators, sorted reference lists, plain text and HTML for the clipboard), not with a citeproc engine and its style files.

**Consequences.** No large dependency and no style files to ship, and the formatter is unit-tested on real references. It covers the item types teachers cite most (articles, books, chapters, web pages, reports, videos); other styles (Chicago, Vancouver, IEEE) would justify `hayagriva` or citeproc later, and the stored CSL-JSON stays valid for either. Milestone 4 exports can use the same formatter or `hayagriva` inside Typst.

## 5. Citation lookup only on request, from DOI registries or the page itself

**Context.** Pasting a DOI or a web address should fill in the citation. EduDesk is local-first and must not send data anywhere on its own, and the spec forbids invented references.

**Decision.** Lookup happens only when the teacher presses *Look up*, and sends only what they typed. A DOI (in any of its usual forms, including doi.org and dx.doi.org links) is resolved at doi.org with content negotiation for CSL-JSON, which Crossref, DataCite and mEDRA answer. A web address is fetched and read for `citation_*`, Dublin Core and Open Graph tags; a DOI found on the page is looked up instead. Registry records are trimmed to citation fields, their types are mapped to CSL types, and names written in capitals are written normally. Requests use the generic user agent `EduDesk/<version> (citation lookup)` and time out. When the network or the site cannot be reached, the error code is `offline` and the dialog switches to manual entry with the DOI or address kept.

**Consequences.** References come from the publisher's registry or the page itself, never from guesswork; details read from a page are marked for checking. Nothing about the teacher, their courses or their students is sent. Without a network the library works fully, and *Look up again* fills in the details later.

## 6. Resources are cited from lessons by reference, with a locator

**Decision.** `lesson_resources` (lesson, resource, position, locator) links lessons to library resources. The lesson's *References & materials* card lists them with formatted references, a locator field (pages, chapter, timestamp), a *Cite* button that inserts the in-text citation where the cursor last was in the lesson text, and *Copy the reference list* (plain text and HTML, so italics survive in Word). Courses get a *Resources* tab. A resource in the Trash disappears from lessons until it is restored. Deleting a course keeps its resources, without a course.

**Consequences.** One reference corrected in the library is corrected in every lesson. In-text citations already inserted are plain text and do not update when the reference changes.
