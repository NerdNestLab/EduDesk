# EduDesk

**A local-first, modular teaching management studio** for K–12 teachers and university professors: courses and curriculum, lesson planning, calendar, resources, assessments, students and an optional, provider-independent AI assistant, all on your own computer.

> **Status: version 1.0.0 (Milestone 17).** The desktop app saves everything to a SQLite database on your computer, with automatic backups, crash recovery, a first-run setup, a 30-day Trash, full-text search and built-in lesson templates. The Calendar has day to year views, repeating classes, holidays, drag-and-drop lesson scheduling and .ics import and export. The Library stores files once (duplicates recognised), searches the text inside them, previews them, looks up citations from a DOI or web address, and lets lessons cite resources in APA or MLA. Lessons export to PDF and Word; teachers make their own lesson templates; the Workspace holds notes and to-dos linked to courses and lessons; lists move in and out of spreadsheets as CSV; and the whole workspace, files included, saves to one backup archive. An optional AI assistant connects to Claude, OpenAI, Gemini, a local Ollama model or any compatible endpoint: keys stay in the operating system's keychain, private names are replaced before anything leaves the computer, you see what will be sent, and suggestions only enter a lesson when you accept them. Three AI tools build on it: Research → Lesson turns a paper in the library into a lesson, journal club or case study and checks every quotation against the PDF's pages; Textbook → Curriculum proposes units and sessions with checked page ranges and key concepts; the Lesson Quality Reviewer runs instant checks and an optional AI review. The Students module keeps class lists (imported from CSV, Excel or OpenDocument), attendance registers, groups and participation on the computer only; an optional passphrase locks them, student names are hidden from AI requests and exports, and erasing a student removes every record about them, from backups too. Assessments has a question bank (seven question types, tags and outcomes, import from Moodle's GIFT format), quizzes and exams with parts and random pools, randomised versions A, B, C that stay as printed with their answer keys, rubrics, and papers and keys as PDF or Word; the AI can draft questions from a lesson or library pages and rubrics for a task, checked before anything is added. Every course has a gradebook: weighted categories with drop-lowest, a letter scale, columns linked to quizzes and exams or standing alone, rubric marking, a grade sheet that edits and pastes like a spreadsheet, dashboards, and CSV or Excel export with names only when you choose. Documents & Presentations has a slide editor with ten layouts, six themes, pictures, speaker notes and a full-screen show; decks export to PowerPoint files that open in PowerPoint, Google Slides and Keynote, and to PDF slides, handouts and notes; PowerPoint files import with a report of what changed; a lesson becomes a presentation or a handout in one click, without AI; handouts and worksheets print as PDF or Word. The Semester Auto-Planner plans a course's lessons into its calendar classes (holidays skipped, exam days kept free, taught and locked lessons left in place), compares three plans and applies one with Undo; the Learning Outcome Mapper shows which outcomes lessons teach and questions test, links outcomes to your own standards frameworks, lists gaps and repeats, and exports a coverage report. Differentiated Instruction keeps separate versions of a lesson for students who need more support, an extension or language support, without changing the lesson: start from a copy, pick strategies, compare readability and content side by side, see when the lesson changed since, draft one with AI (checked against the lesson before you add it), and export it as PDF or Word. The Concept Map Builder draws how a topic's ideas connect, with named links, outcomes and references on concepts, Undo, keyboard control and a tidy layout; maps start empty or from a course plan and export as SVG, PNG or PDF. Substitute Teacher Mode makes a plan for a day you are away: the classes and lessons come from the calendar, you add instructions and school information written once, and class lists are added only if you ask (names as you choose, support notes only when ticked, never while EduDesk is locked); it exports as PDF or Word. The Teaching Portfolio keeps your professional record (teaching, development hours, service, awards, publications, reflections taken from your lessons) with evidence from your own work, counts a teaching record for any period without naming a student, and exports a portfolio as PDF or Word. Analytics & Reports shows how your courses are going (preparation, outcome coverage, teaching time, and grades and attendance counted without naming anyone, never while locked), compares terms, saves reports and exports them as PDF, Word or Excel. Course Packages shares a whole course as one `.edupkg` file without its students, and imports one after checking every part and showing what it holds; it always becomes a new course, and importing again can send the earlier copy to the Trash, never overwrite it. Plugins adds small tools made by others: each runs as a page in a sealed-off frame with no internet, sees only what you allow (never students, grades or attendance), and can add draft lessons only if you tick it; signed plugins keep their publisher key for updates, unsigned ones need Developer mode, every request is listed in the plugin's activity, and one switch turns them all off. Community Library browses course packages and plugins from libraries that a school or colleague hosts (EduDesk comes with none; you add one by its address): each library is signed and its key remembered, every download must match the signed index, and packages and plugins then get the same checks and preview as a file you open yourself. EduDesk goes online only when you add, refresh or download. Version 1.0 adds the release builds for Windows, macOS and Linux and the install guide; it has no auto-updater, and the installers are not code-signed yet, so Windows and macOS warn the first time (see `docs/install.md`). The browser tab (`npm run dev`) is an interface preview that saves nothing. Details and next steps: `docs/09-initial-implementation-plan.md` §9.3.18 and `CHANGELOG.md`.

## Install

Download the installer for your computer from the [Releases page](https://github.com/NerdNestLab/EduDesk/releases) once a version is published. [docs/install.md](docs/install.md) explains the first-run warnings (the installers are not code-signed yet), where your work is kept, updating and uninstalling. Releases are made as described in [docs/release.md](docs/release.md).

## Run it

Requirements: Node 20+ and npm. The desktop build also needs the Rust toolchain and the [Tauri prerequisites](https://tauri.app/start/prerequisites/).

```bash
npm install
npm run dev          # interface in the browser at http://localhost:1420
npm run tauri:dev    # the real desktop window (Tauri)
npm run tauri:build  # platform installer in src-tauri/target/release/bundle
npm test             # frontend unit tests;  cd src-tauri && cargo test  for the database layer
```

Your workspace lives in the app data folder (on Windows `%APPDATA%\org.edudesk.desktop`), with backups in its `backups` folder. Set `EDUDESK_DATA_DIR` to use a different folder.

Useful keys: `Ctrl K` search / command palette · `Ctrl B` sidebar · `Ctrl J` AI panel · `Alt ←` back.

## What's in the preview

| Area | Works now |
|---|---|
| Shell | Collapsible sidebar driven by the module registry, favourites and recent items, contextual toolbar, command palette, notifications, AI side panel (no provider yet: it says so) |
| Themes | Dark (default), light and match-system; design tokens in `src/styles/index.css` |
| Module Manager | Enable/disable optional modules, dependency warnings, drag to reorder the sidebar, per-module permissions and owned data |
| Dashboard | Today's classes, week schedule, deadlines, preparation progress, coverage, grading, recent documents; **Customize** to move, resize, hide and add widgets |
| Courses | Course cards by term, Master course library, duplicate/archive, tabs: Overview · Curriculum (copy a unit to another course) · Lessons · Grades (editable grade sheet + distribution charts) |
| Lesson Planner | Objectives with Bloom levels, the seven lesson sections, and a visual timeline with durations, presets and an over-time warning; undo/redo |
| Planned modules | Each shows its scope, phase and data, and can be disabled |

## Project layout

```
.github/workflows/  ci.yml (checks every change), release.yml (installers for a version tag)
brand/              logo and brand assets
docs/               architecture, database, modules, AI, UI, roadmap and plan (01–09),
                    decisions (adr/), install and release guides, release notes, plugin
                    and community-library guides, security review
examples/plugins/   an example plugin
src/
  core/<area>/      types, logic and typed commands for each area (courses data, calendar,
                    students, gradebook, ai, packages, plugins, community, …)
  core/modules/     the registry of every module
  components/       shared interface components
  shell/            app shell, sidebar, toolbar, command palette
  modules/<id>/     one folder per module's pages
  styles/           design tokens and themes
src-tauri/
  src/              Rust backend: database, backups, search, exports, AI gateway, and one
                    folder or file per area
  migrations/       database migrations and migrations.lock
  examples/         edplugin (pack and sign plugins), edlibrary (sign a community library)
```

## Principles

Local-first and offline · modules can be turned off without losing data · AI optional and provider-independent (Claude, OpenAI, Gemini, local models, custom) · AI drafts labelled and never overwrite your work · student data never sent anywhere automatically · no account required.

## License

MIT, see [LICENSE](LICENSE). EduDesk itself is free; AI providers may charge for their own API usage, and local models are a free alternative.
