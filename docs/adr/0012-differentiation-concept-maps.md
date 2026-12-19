# ADR 0012: Differentiated Instruction and the Concept Map Builder (Milestone 12)

Status: accepted, 2026-12-18

Scope from docs/08: P5 (M10–M13), split in ADR 0011 §1. M12 is `differentiation` (Differentiated Instruction) and `concept-maps` (Concept Map Builder). Acceptance: the checklist at the end of this ADR.

## 1. An adaptation is a separate version; the lesson never changes

**Context.** Teachers prepare the same lesson at several levels: for students who need more support, for those ready to go further, and for those still learning the language of instruction. Editing the lesson itself would lose the original. A flag on each lesson part would make the lesson planner much harder to use.

**Decision.** An adaptation is its own row (`lesson_adaptations`) that belongs to one lesson and one level: *More support*, *Extension*, *Language support* or *Other*. It holds its own objectives (each may name the lesson objective it adapts), timeline, the teaching sections (preparation, introduction, content, activities, assessment, homework; never the private reflection), strategies and a note. Nothing in it writes to the lesson.

- **Starting point**: a copy of the lesson, made deterministically in TypeScript (`fromLesson`), or an empty version. Empty objectives and sections are left out.
- **Strategy library**: 6 to 10 strategies per level (for example a word bank with pictures, sentence starters, an open-ended question). Ticking one adds it to the version's strategies; teachers can add their own.
- **Readability**: words, sentences, words a sentence, the share of long words (three syllables or more) and a Flesch–Kincaid grade estimate, for the lesson and the version side by side and under each section. The grade is labelled a rough guide for English text; it is not shown for texts under 20 words.
- **Compare**: objectives, timeline and each section of the lesson next to the version's, marked *Same* or *Changed*.
- **Lesson changed since**: the version keeps a 64-bit fingerprint (`lesson_hash`) of the lesson's teaching content when it was made. If the lesson changes later, the page says so; *Mark as up to date* takes the new fingerprint. Nothing is merged automatically: the teacher decides what to carry over.
- **Warnings** before teaching: no objectives, lesson objectives with no adapted version, a timeline more than 5 minutes off the lesson's length, an empty version.
- **Saving**: autosave after 0.7 s; a save names the version's `revision`, and an older one is refused (`conflict`) so two windows cannot overwrite each other silently. Objective links to lesson objectives that no longer exist are dropped on save. Limits: 60 objectives, steps and strategies; 1,000 characters a line; 20,000 a section.
- **Export**: PDF or Word through the existing document export (`adaptationDocument`): the lesson's title, the version's name and level, objectives, timeline, sections and strategies. No student names.
- **Trash**: kind `adaptation`, listed as "version (lesson)". Deleting a lesson for good removes its versions (CASCADE).

**Alternatives.** Variants inside the lesson table were rejected (every lesson query and editor would have to know about them). Per-student versions were rejected: they would tie lesson content to student records, which ADR 0007 keeps apart. Versions describe a group, not individual students.

## 2. The AI draft is checked against the lesson

**Decision.** With an AI provider set up, the page can draft a version: analysis kind `differentiate` (task `differentiate`), the level in `mode`, and an optional instruction from the teacher. What is sent: the course details, the lesson (objectives, timeline, sections) and the instruction, with private names replaced as for every request (ADR 0005). Student data is never part of this task (a test pins its data classes). The draft is checked before the teacher sees it:

- every objective must copy the lesson objective it adapts; one that names an objective the lesson does not have is flagged, and so is a lesson objective with no adapted version;
- the timeline total is compared with the lesson's length (more than 5 minutes off is flagged); unknown step kinds become *Activity*;
- only the known sections are kept (the reflection never), strategies are de-duplicated.

The draft shows what the check found. *Add as adaptation* makes a new version from it (source `ai`; the original lesson is untouched); *Discard* drops it. Earlier drafts are listed. The development build's test provider answers this kind with a draft that has three planted faults, so the check can be tried without an AI service.

## 3. Concept maps

**Decision.** A concept map belongs to a course (or none) and optionally to one unit, chapter or lesson. Its concepts (`concept_nodes`: label, description, kind concept/example/question/note, colour, position, a course outcome, library references) and links (`concept_edges`: from, to, linking phrase, directed) are rows. The editor saves the whole map in one transaction after 0.8 s of quiet, naming the map's `revision`; an older one is refused (`conflict`). Checks on save: unique ids, no link from a concept to itself, at most one link per pair, colours as `#RRGGBB`, ids that belong to no other map, outcomes only from the map's own course (others are unlinked), at most 500 concepts and 2,000 links.

- **Editor** (SVG, no library): pan and zoom (wheel, buttons, *Fit*); double-click or *+ Concept* to add; drag to move; drag a concept's handle onto another to link it, or *Link* mode; click a link to name it; Delete, arrow-key nudges, Escape, Enter to rename, Tab through concepts, Ctrl+Z / Ctrl+Y with 100 steps (typing in one box counts as one step). The inspector edits the selected concept, link or the map itself.
- **Tidy layout** is deterministic (`autoLayout`): concepts nobody links to on top, each concept one row below the first concept linking to it, rows ordered by their parents; a cycle with no way in starts its own tree. One Undo step.
- **From the course plan**: the course, its units, chapters and (optionally) lessons as concepts linked by "includes", laid out with the same function. No AI.
- **Export**: SVG (the map as drawn, on white), PNG (the SVG drawn on a canvas at twice the size) and PDF (Typst, the SVG served from memory, one landscape page with the title). The theme's colours never reach an export.
- **Trash**: kind `concept_map`; *Duplicate* copies a map with new ids. A sample map of cellular respiration (9 concepts, the root linked to a matching outcome) can be added to the sample course and goes with the sample data.

**Alternatives.** A graph-drawing library was rejected: the editor needs only boxes, straight links and a layered layout, and a library would bring its own styling and state. Free-form drawing (shapes, arrows anywhere) was left out: links always join two concepts, so maps stay readable and exportable. AI-generated maps were left for later.

## 4. Where the code lives

- Rust `src-tauri/src/differentiation/` and `src-tauri/src/concept_maps/` (`mod.rs`, `commands.rs`, `samples.rs`, `tests.rs`): 5 + 7 commands. `src-tauri/src/ai/differentiate.rs`: the instructions, the level check and the draft check. Both join the Trash (`Kind::Adaptation`, `Kind::ConceptMap`), sample removal and purge.
- Frontend `src/core/differentiation/` (types, logic: copy, strategies, fingerprint, readability, warnings, document; typed commands with an in-memory browser preview), `src/core/conceptmaps/` (types, graph: sizes, links, layout, course plan, SVG, PNG; typed commands with a preview), `src/modules/differentiation/`, `src/modules/concept-maps/`. The lesson planner has an *Adaptations for other levels* button when the module is on.
- Migration `0014_differentiation_maps.sql` (docs/03 §3.3k).

## Not in this milestone

Per-student versions or assigning versions to students; merging lesson changes into versions automatically; readability for languages other than English; AI-generated concept maps; free-form shapes, curved or routed links, groups and images on maps; collaborative editing; importing maps from other tools; substitute mode and portfolio (M13).

## Acceptance checklist

- A version of a lesson is made from a copy, edited, compared side by side with readability figures, and the lesson stays unchanged ✔ (Rust tests; browser preview; desktop on a copy of the real workspace).
- The page notices a changed lesson, and two saves of an old revision cannot overwrite each other ✔ (vitest fingerprint; Rust conflict test).
- An AI draft is checked against the lesson and becomes a new version only when accepted ✔ (Rust pipeline test with the test provider; desktop: draft with three flagged problems, added as a version).
- Versions export as PDF and Word, and go to the Trash and back ✔ (desktop: both files written and read; Settings → Trash restore).
- A concept map is drawn, linked, labelled, undone and redone with mouse and keyboard, and saves itself ✔ (browser preview: add, drag, link, phrase, Delete, Ctrl+Z).
- Maps start blank or from the course plan, tidy deterministically, and export as SVG, PNG and PDF ✔ (vitest layout; desktop: all three files written and viewed).
- Maps go to the Trash and back; the sample map comes and goes with the sample data ✔ (Rust tests; desktop Trash and restore).
