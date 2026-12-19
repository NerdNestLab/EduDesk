# ADR 0013: Substitute Teacher Mode and the Teaching Portfolio (Milestone 13)

Status: accepted, 2026-12-18

Scope from docs/08: P5 (M10–M13), split in ADR 0011 §1. M13 is `substitute` (Substitute Teacher Mode) and `portfolio` (Teaching Portfolio), the last P5 milestone. Acceptance: the checklist at the end of this ADR.

## 1. A substitute packet is a day's plan with no student names in it

**Context.** When a teacher is away, someone else covers the classes and needs the timetable, what to teach, how the school works and, often, who is in the room. Class lists are the risky part: printed pages get left on desks. ADR 0007 keeps student records out of exports by default and never sends them to the window unless a student screen asks for them.

**Decision.** A packet (`substitute_packets`) belongs to one date and holds:

- **Classes**: collected in TypeScript (`classesOn`) from the calendar for that date: classes, labs and journal clubs (repeating events expanded, holidays skipped) with the lesson planned in each slot, plus lessons dated that day that sit in no class. Each has a time, title, room, course, lesson and the teacher's **instructions**, and can be left out. Classes can be added by hand.
- **Update from the calendar** (`refreshClasses`): classes still there keep their instructions; new ones are added; ones that are gone are dropped only if the teacher wrote nothing for them; hand-added classes stay. Another date of the same repeating class matches too, so a packet copied to next week keeps its instructions.
- A **note** to the substitute, **also today** (filled from the day's other calendar events: meetings, office hours), and work **if there is time left**.
- **School information**, written once (`substitute_info`, one row): arrival and keys, routines, behaviour, emergencies, who to ask, technology. Each packet ticks the sections it prints. Text that looks like it holds a password is flagged with a warning.
- **Lesson plans** printed in full (objectives, timeline, sections, references) or by title only; the after-class reflection is never printed.
- A **notes for the teacher** page with ruled lines at the end.

The packet document is built in TypeScript (`packetDocument`) and rendered by `substitute_export` in Rust, which first hides every student name, number and e-mail in it (`hide_students`), so a name typed into instructions prints as "[student]".

**Class lists** are the one exception, and only when asked for. The packet stores *which* courses to list and *how* (`roster_json`): names as "Sam Lee", "Sam L." or "Samuel Lee ("Sam")", optional pronouns, one grouping of the course (for example lab pairs), a blank attendance sheet, and support notes. Rust reads the active students of those courses at export and appends the lists after hiding names in the rest; the names never pass through the window and are never stored in the packet. Student numbers, e-mails and guardian details are never printed. Support notes are off by default, and ticking them shows a warning in the editor and the export dialog. While EduDesk is locked the whole window is behind the lock screen; as a second safeguard `substitute_roster_info` (counts only, for the options) and an export with class lists are refused by Rust while locked, and the editor and export dialog leave class lists out.

Saving: autosave after 0.7 s with the packet's `revision`; an older revision is refused (`conflict`) and the packet is reloaded. The school information is saved with the time it was loaded and refused the same way. *Copy for another day* makes a new packet, swapping the date in its title. Packets go to the Trash (kind `substitute_packet`); a sample packet for a day of the sample course goes with the sample data.

**Alternatives.** Copying names into the packet when it is made was rejected: the packet would then hold student data, and every later change to a class list would have to be merged. Leaving class lists out entirely was rejected: substitutes need a register. Student photos were left out (EduDesk stores none).

## 2. The portfolio is the teacher's own record

**Decision.** The portfolio has three parts:

- **Profile** (`portfolio_profile`, one row): the name printed on the portfolio (the teacher's choice; it is stored only on this computer), role, institution and a teaching statement. Saved with the time it was loaded; a newer save is not overwritten.
- **Entries** (`portfolio_entries`): kind (teaching, professional development, service, award, publication or talk, reflection, other), title, organisation, start and end dates (no end = ongoing), hours (development) and a description, with **evidence** (`portfolio_evidence`) pointing at courses, lessons, library items, documents, concept maps and assessments. Evidence in the Trash is listed struck through and left out of the document until restored; triggers remove it when its target is deleted for good. Entries save with a `revision` and go to the Trash (kind `portfolio_entry`). Three sample entries, dated around the day they are added so they fall in the default period, go with the sample data.
- **From lesson reflections**: lessons with an after-class reflection are listed; each chosen one becomes a reflection entry with the lesson as evidence. The lesson does not change.

The **teaching record** (`portfolio_teaching_record`) is counted in Rust for any period (an academic year, a term, the calendar year, the last 12 months, or other dates): the courses with a lesson dated in the period or a term overlapping it; lessons planned and taught; assessments, documents and concept maps made in the period; adapted lessons; the differentiation strategies used, by number of lessons; and development hours from entries overlapping the period. Class sizes are counted only while EduDesk is unlocked; no name is ever part of the record.

The **portfolio document** (`portfolioDocument`) has the sections the teacher ticks (statement, record, strategies, then each kind of entry with its evidence) for the chosen period, and is exported as PDF or Word through `export_document` with student names hidden.

**Alternatives.** Rebuilding `entity_links` (ADR 0006) to take portfolio owners was planned first and rejected: its triggers and owner check belong to notes and to-dos, its targets do not include documents, concept maps or assessments, and a dedicated table keeps evidence order and lets each target's own trigger clean up. Counting the teaching record in TypeScript was rejected: assessments, adaptations and enrolments are not in the window's workspace, and enrolments must stay in Rust.

## 3. Where the code lives

- Rust `src-tauri/src/substitute/` (10 commands) and `src-tauri/src/portfolio/` (7 commands): `mod.rs`, `commands.rs`, `samples.rs`, `tests.rs`. Both join the Trash (`Kind::SubstitutePacket`, `Kind::PortfolioEntry`), sample removal and purge.
- Frontend `src/core/substitute/` and `src/core/portfolio/` (types; logic: classes of a day, refresh, warnings and the packet document; periods, reflections and the portfolio document; typed commands with an in-memory browser preview), `src/modules/substitute/`, `src/modules/portfolio/`.
- Migration `0015_substitute_portfolio.sql` (docs/03 §3.3l).

## Not in this milestone

Sending a packet by e-mail or sharing it online; student photos; seating plans; a substitute's own login or read-only view; AI-written instructions or statements; importing CVs; portfolio templates and styles beyond the shared document export; evidence from gradebook results (they are about students).

## Acceptance checklist

- A packet takes the day's classes and lessons from the calendar, keeps instructions when the calendar changes or the packet is copied to another week, and warns about what is missing ✔ (vitest; browser preview).
- The packet prints no student name unless class lists are asked for; class lists follow the chosen name style and options, support notes only when ticked ✔ (Rust tests; desktop on a copy of the real workspace with the sample class lists). Refused while locked: the commands check the lock; by hand, locking showed the lock screen over the whole window.
- School information is written once and ticked per packet; passwords are flagged ✔ (browser preview; Rust conflict test).
- Packets export as PDF and Word, are copied to another day, and go to the Trash and back ✔ (desktop, including the toast's Undo; browser preview).
- Portfolio entries with evidence are added, edited, made from lesson reflections, and go to the Trash and back; evidence follows its target ✔ (Rust tests; browser preview; desktop).
- The teaching record counts a period without names, class sizes only while unlocked ✔ (Rust tests; desktop).
- The portfolio exports as PDF and Word with the chosen sections ✔ (vitest; desktop).
