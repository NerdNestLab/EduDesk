# Changelog

All notable changes to EduDesk. Dates are in YYYY-MM-DD.

## 1.0.0: Milestone 17, Version 1.0 (2026-12-19)

The first release meant for teachers to install. It contains everything in the milestones below. Install help: `docs/install.md`; release notes: `docs/release-notes/v1.0.0.md`.

### Added
- **Installers** for Windows (`-setup.exe` and `.msi`), macOS (one `.dmg` for Apple silicon and Intel) and Linux (`.deb`, `.rpm`, `.AppImage`), built by a release workflow when a version tag is pushed. The workflow checks that the tag, the version numbers and this changelog agree, runs all tests, and makes a **draft** release that a person reviews and publishes.
- **Install guide** (`docs/install.md`): which file to pick, the first-run warnings and how to get past them, checking a download's SHA-256, where your work is kept, updating and uninstalling (your data stays). **Release guide** (`docs/release.md`) for whoever makes a release.

### Changed
- Version 1.0.0. Settings → About and every built-in module on the Modules page show it; the Milestone 0 "Interface ready" badge is gone, since every module is built.
- Installer details: publisher, copyright, licence, homepage, category and descriptions. The macOS app is ad-hoc signed so it starts on Apple silicon.
- **macOS 13.3 (Ventura) or later** is now required and declared in the app, so macOS refuses to open EduDesk on older versions instead of showing broken screens (ADR 0017 §5).
- Released database migrations are now locked: `src-tauri/migrations/migrations.lock` holds each one's SHA-256, and a test fails if one changes.

### Not in 1.0
- **No auto-updater**: EduDesk never checks for updates by itself; install a newer version over the old one and your work stays.
- **Installers are not code-signed** yet: Windows SmartScreen and macOS Gatekeeper warn the first time (ADR 0017 §2).

## Milestone 16, Community Library (2026-12-19)

### Added
- **Community Library** (Workspace in the sidebar; turn it on under Modules): browse course packages and plugins that your school, department or colleagues share, and bring them in. EduDesk comes with **no library**: add one by the address its owner gives you.
- **Adding a library** shows its name, what it offers and its signing key's fingerprint before anything is stored. EduDesk remembers the key and refuses any later index signed by another key, or older than the one it has.
- **Browse** each library: search, filter by kind, subject and level, and see each entry's licence, author, version, size and whether you downloaded it before (or a newer version is out).
- **Get** downloads an entry, keeps it only if it matches the library's signed size and checksum, and opens the same preview as a file you pick yourself: the Course Packages import preview or the Plugins install dialog. Nothing is added until you say so there. Plugins keep their own trust level and permissions.
- EduDesk goes online only when you add, refresh or get; it sends nothing about you and no cookies. Only `https://` addresses (and `http://localhost` for trying a library on your own computer).
- **For library hosts**: the guide `docs/community-library.md` and `cargo run --example edlibrary -- keygen | build` to sign a library folder.

### Changed
- Database schema v18 (`0018_community.sql`): `community_libraries`, `community_downloads`. Upgrading takes a `pre_migration` backup first.
- The Modules page lists Community Library as a preview module, off by default (it needs Course Packages).

## Milestone 15, Plugin host (2026-12-19)

### Added
- **Plugins** (Workspace in the sidebar; turn it on under Modules): add small tools made by others as `.edplugin` files. Each runs as a page in a sealed-off frame with **no internet**, and sees only what you allow.
- **Install with a preview**: who made it, whether it is signed (and by which publisher key), and what it asks for in plain words. Untick anything you do not want to allow, then or later. Adding draft lessons is never allowed unless you tick it.
- **What a plugin can be allowed**: see your courses (names, units, outcomes), read your lessons (student names hidden; your private notes and reflections never shared), add new draft lessons (never change or delete one), keep its own data (up to 5 MB) and show short messages. Plugins never get students, grades, attendance, the calendar, files or AI.
- **Signed plugins and updates**: a signed plugin's publisher key is remembered, and an update signed by anyone else is refused. Updates keep what you allowed. A plugin whose files change after install is not loaded, and its card says so.
- **Safety**: turn off all plugins at once; turn each one off; see each plugin's **Activity** (every request, what happened, never the data); remove a plugin and keep or delete what it saved. **Developer mode** lets plugin authors install unsigned plugins and folders.
- **For plugin authors**: the guide `docs/plugins.md`, an example plugin (`examples/plugins/lesson-word-count/`) and `cargo run --example edplugin -- keygen | pack` to pack and sign.

### Security
- Plugin sandbox security review (`docs/security/plugin-sandbox-review.md`): an escape probe's 42 checks held on Windows in a production build, and nothing reached a local listener. Residual risks and the platforms still to test are listed there.

### Changed
- Database schema v17 (`0017_plugins.sql`): `plugins`, `plugin_kv`, `plugin_audit`. Upgrading takes a `pre_migration` backup first.
- The window's content policy allows frames only from the plugin protocol's own addresses.
- The Modules page lists Plugins as a preview module, off by default.

## Milestone 14, Analytics & Reports and Course Packages (2026-12-18)

### Added
- **Analytics & Reports** (Insights in the sidebar; turn it on under Modules): how your courses are going, for an academic year, a term, the calendar year, the last 12 months or any dates, and the courses and sections you choose.
- **Lesson preparation** (draft, ready, taught), **curriculum coverage** (outcomes taught by a lesson objective and assessed by a question, objectives without an outcome, lessons without objectives) and **teaching time** (class meetings and hours on the calendar beside the lessons you planned).
- **Grades** (average, median, letters, below passing, missing marks, as in the gradebook) and **attendance** (rate, weekly rates, students under 80%), counted without naming a student and never shown while EduDesk is locked. **Materials made** per course, and a **term comparison** of courses with the same code.
- **Saved reports**: keep a report's settings and open it again with fresh figures; deleting one has Undo. **Export** a report as PDF, Word or Excel (one sheet per table).
- **Course Packages** (Workspace in the sidebar; turn it on under Modules): **share a course** as one `.edupkg` file with its outcomes, units, chapters and lessons, and, as you choose, library items with their files, questions and rubrics, documents and presentations, concept maps, adapted lessons, the standards it meets and the gradebook set-up (never marks). Lesson dates, status, your notes and reflections stay behind unless you tick them. Students, attendance, grades and the calendar never go in; a student name typed in the text becomes "[student]".
- **Import a package**: every part is checked first, and you see what it holds, where it came from and what matches before anything is added. It becomes a new course in the term you choose, with its own copies of everything; library files and standards frameworks you already have are reused. Nothing already here is changed.
- **Importing again**: EduDesk recognises a package it has seen. Add it as another course, or replace the earlier import: that course goes to the Trash (you confirm it by name, and are told if you changed it since). A list shows everything imported on this computer.

### Changed
- Database schema v16 (`0016_analytics_packages.sql`): `saved_reports`, `package_imports`. Upgrading takes a `pre_migration` backup first.
- The Modules page lists Analytics & Reports and Course Packages as preview modules.

## Milestone 13, Substitute Teacher Mode and Teaching Portfolio (2026-12-18)

### Added
- **Substitute Teacher Mode** (Teaching in the sidebar; turn it on under Modules): a plan for a day you are away. Pick the date and its classes come from your calendar, with the lesson planned for each. Write instructions per class, a note, what else happens that day (filled from the calendar) and work for spare time. Add classes by hand or leave some out. It saves as you type.
- **Update from the calendar** keeps what you wrote: classes that are still there keep their instructions, new ones are added, and a class you wrote for is never dropped silently. **Copy for another day** reuses a packet; the same weekly class keeps its instructions.
- **School information** written once (arrival and keys, routines, behaviour, emergencies, who to ask, technology) and ticked per packet. A warning appears if a section looks like it holds a password.
- **Class lists, only if you ask**: names as "Sam Lee", "Sam L." or the full name with the preferred one, optional pronouns, a grouping, a blank attendance sheet and, with a warning, support notes. They are read from your student records when you export and never stored in the packet; student numbers, e-mails and guardian details are never printed. They are never read while EduDesk is locked. Any student name typed elsewhere in the packet prints as "[student]".
- Packets export as **PDF or Word** (lesson plans in full or by title, never your reflection, and a page for the substitute's notes) and go to the **Trash**.
- **Teaching Portfolio** (Insights in the sidebar; turn it on under Modules): your professional record. A profile with a teaching statement; entries for teaching, professional development (with hours), service, awards, publications and talks, reflections and more; each with evidence linked from your courses, lessons, library, documents, concept maps and assessments.
- **From lesson reflections**: turn the reflections you wrote after class into portfolio entries, with the lesson as evidence.
- **Teaching record** for an academic year, a term, the calendar year, the last 12 months or any dates: courses, lessons taught and planned, assessments, adapted lessons, documents and maps made, the differentiation strategies you used, and development hours. Class sizes only while EduDesk is unlocked; never a name.
- **Export your portfolio** as PDF or Word for a period, with the sections you choose. Entries go to the Trash.

### Changed
- Database schema v15 (`0015_substitute_portfolio.sql`): `substitute_info`, `substitute_packets`, `portfolio_profile`, `portfolio_entries`, `portfolio_evidence`. Upgrading takes a `pre_migration` backup first.
- *Add sample* in each module: a packet for a day of the sample course, and three portfolio entries. Removing sample data removes them.
- The Modules page lists Substitute Teacher Mode and the Teaching Portfolio as preview modules.

## Milestone 12, Differentiated Instruction and Concept Map Builder (2026-12-18)

### Added
- **Differentiated Instruction** (Create in the sidebar; turn it on under Modules): separate versions of a lesson for students who need more support, an extension, or language support, or your own kind. The lesson itself is never changed. Start from a copy of the lesson or from scratch; edit the objectives (each can say which lesson objective it adapts), the timeline, the teaching sections, strategies and a note. It saves as you type.
- **Strategy ideas** for each kind of version (a word bank with pictures, sentence starters, an open-ended question, sentence frames…): tick one to add it.
- **Compare with the lesson**: readability figures (words a sentence, long words, a reading-grade estimate) for the lesson and the version, and objectives, timeline and sections side by side, marked *Same* or *Changed*. Each section shows its own readability as you write.
- **Lesson changed since**: when the lesson is edited after a version was made, the page says so; *Mark as up to date* clears it once you have carried the changes over.
- **AI draft** (with an AI provider set up): drafts a version for the level you choose, from the lesson only, never student data. EduDesk checks it against the lesson first (objectives that claim a source the lesson does not have, objectives with no adapted version, a timeline that does not fit the lesson) and shows what it found; *Add as adaptation* makes a new version you can edit.
- Versions export as **PDF or Word** and go to the **Trash**. The lesson planner has an *Adaptations for other levels* button.
- **Concept Map Builder** (Create in the sidebar; turn it on under Modules): draw how the ideas of a topic connect. Double-click to add a concept, drag to move it, drag its handle onto another concept to link them, and name each link ("produces", "is needed by"). Concepts have a kind (concept, example, question, note), a colour, a description, a course outcome and library references. Undo and Redo, keyboard shortcuts (Delete, arrows, Enter, Escape, Tab), zoom and pan, and *Tidy layout* to arrange the map in rows. It saves as you work.
- **Start a map** empty or from a course plan (the course, its units, chapters and optionally lessons). *Add sample map* gives a map of cellular respiration in the sample course. Maps can be duplicated and go to the Trash.
- **Export a map** as SVG, PNG or a one-page PDF, on a white background.

### Changed
- Database schema v14 (`0014_differentiation_maps.sql`): `lesson_adaptations`, `concept_maps`, `concept_nodes`, `concept_edges`; AI analyses can be adaptation drafts. Upgrading takes a `pre_migration` backup first.
- Removing sample data removes the sample versions and the sample map.
- The Modules page lists Differentiated Instruction and the Concept Map Builder as preview modules.
- The development build's test AI provider answers adaptation drafts (with three planted problems for the check to find).

### Fixed (found while testing)
- In the map editor, selecting a concept moved the keyboard focus into its name box, so Delete and the arrow keys edited the name instead of the map; the name box now takes focus only when asked (Enter, double-click, a new concept).
- Links and their phrases were hard to see on the dark theme.
- An exported version said "Extension (Extension)" when its name was the level's, and printed an empty Notes column when no timeline step had notes.

## Milestone 11, Semester Auto-Planner and Learning Outcome Mapper (2026-12-18)

### Added
- **Semester Auto-Planner** (Planning in the sidebar; turn it on under Modules): plans a course's lessons, in curriculum order, into its classes from the calendar between a first and last day (the term by default). Holidays are skipped, exam days kept free (optional), and taught and locked lessons stay where they are. A course with no classes in the calendar uses class days and a time you pick.
- **Three plans side by side**: *In order*, *Catch-up after units* (a spare class after each unit) and *Review before exams* (the class before each exam kept for review), each with lessons planned, the last lesson's day, spare classes and how many lessons move. Warnings for lessons with no class left, lessons longer than their class, lessons out of order and lessons dated earlier but not marked taught.
- **Class by class**: move a lesson to a free class, lock a lesson to its current date, undo a move. *Apply* lists every change first, then writes the new dates in one step with Undo.
- **Learning Outcome Mapper** (Planning in the sidebar; turn it on under Modules): a coverage matrix of course outcomes × units (lesson objectives linked to each outcome), with the lessons that teach each outcome, the questions that test it, its standards and the Bloom levels of its objectives. Click a cell to see the objectives.
- **Findings**: outcomes not taught or not assessed, outcomes taught only at Remember/Understand, outcomes with no standard, objectives with no outcome (link them right there), repeated objectives, and standards no outcome meets.
- **Standards frameworks**: your own lists of standards, shared by all courses. Type them, paste them from a document or spreadsheet, or open a CSV file; codes and group headings are recognised. *Add sample framework* gives 12 invented standards to try. Link outcomes to standards. Frameworks go to the Trash and come back with their links.
- **Course outcomes** can be edited, reordered, added and removed on the mapper's *Course outcomes* tab; the lesson planner has a *Course outcome* menu on each objective, and a course's Overview links to its coverage.
- **Reports**: the matrix as CSV, or the matrix and findings as PDF or Word.

### Changed
- Database schema v13 (`0013_planning.sql`): `planner_settings`, `standards_frameworks`, `standards`, `outcome_standards`. Upgrading takes a `pre_migration` backup first.
- Removing sample data removes the sample framework. The sample lessons' objectives are linked to outcomes in the browser preview.
- The Modules page lists the Auto-Planner and the Outcome Mapper as preview modules.

### Fixed (found while testing on a copy of real data)
- Typing a date into the planner's first or last day reset it while typing.
- The planner listed lessons dated before the first day as "kept on a day without a class".
- The coverage PDF gave every column the same width, so outcome texts wrapped word by word.

## Milestone 10, Documents & Presentations (2026-12-18)

### Added
- **Documents & Presentations** (Create in the sidebar): slide decks, handouts, worksheets and other printables, per course or shared. *Add samples* gives the first sample course a presentation and an exit-ticket worksheet.
- **Slide editor**: a slide list (drag to reorder, Alt+↑/↓, Delete, Ctrl+M new slide, Ctrl+D duplicate), the slide itself (click a box to edit it) and a panel with the layout, each box's text, bullets or numbers, bold and italic, pictures and *Hide this slide*. Ten layouts and six themes (Clean, Night, Chalkboard, Warm, Academic, High contrast). Text is typed one line per point, Tab to indent; a box with too much text shrinks it to fit, and says so. Speaker notes under each slide. Undo and Redo (Ctrl+Z / Ctrl+Y). Changing the layout keeps all text.
- **Pictures** from a file, from the Library, or pasted with Ctrl+V; *Show all of it* or *Fill the box (crop)*; a description for screen readers.
- **Present** (F5): full screen, hidden slides skipped, arrows, Space, click; Esc ends.
- **Export** as PowerPoint (.pptx) with real layouts and placeholders, speaker notes (optional) and hidden slides, which opens in PowerPoint, Google Slides and Keynote; or as PDF: slides, a six-per-page handout, or speaker notes. *Hide student names* is on by default.
- **Import PowerPoint** (.pptx): titles, text, levels, bold and italic, speaker notes, pictures and hidden slides come in; a report lists what changed (the design replaced by a theme, tables turned into text, charts, SmartArt, video and animations left out…). The original file is kept and can be opened from the deck.
- **From a lesson**: *Create presentation* and *Create handout* on a lesson draft one from its objectives, timeline and sections, without AI. A deck's *Make a notes handout* gives students its points with lines to write on.
- **Handouts and worksheets**: headings, paragraphs, lists (1., A., •), tables, answer lines and page breaks; A4 or US Letter; PDF or Word.
- **Versions**: save a named version and go back to it; restoring keeps the current state as a version first. Documents go to the Trash and come back.

### Changed
- Database schema v12 (`0012_documents.sql`): `documents`, `slides`, `document_versions`, `document_media`. Upgrading takes a `pre_migration` backup first.
- *Remove unused files* keeps pictures used by documents and imported originals. Removing sample data removes sample documents.
- The Modules page lists Documents & Presentations as a preview module.

### Fixed (found while testing on a copy of real data)
- List thumbnails were a fixed width and left a dark strip in wide cards.
- A document card's menu only appeared on hover (unreachable on touch screens).
- The version name box was not focused when Versions opened.
- The sample worksheet printed its title twice.

## Milestone 9, Gradebook (2026-12-18)

### Added
- **A gradebook in every course** (the course *Grades* tab; needs the Students module, works in the desktop app). *Add sample grades* fills a sample course's sheet so you can try it.
- **Categories and scale.** Weighted categories (Homework 20%, Tests 50%…; weights are relative and need not add up to 100), *drop the lowest n* per category, and a letter scale (A–F, A–F with + and −, pass/fail, or your own) with 0–2 decimals.
- **Columns** for each piece of work: maximum points, category, due date, *counts towards the final grade* or practice only, *extra credit*, and an optional rubric. A column can come from a quiz or exam in Assessments and takes its title, points, due date and rubric. Click a column header to edit it, move it left or right, or delete it (its grades with it, after asking).
- **A grade sheet that works like a spreadsheet**: arrows, Tab, Enter, Home/End, Page Up/Down, Shift to select, typing replaces, Delete clears, Ctrl+Z / Ctrl+Y. Type `8`, `8,5`, `17/20` (scaled to the column), `85%`, `EX` (excused), `M` (missing) or add `L` for late (Ctrl+L too). Copy and paste blocks to and from Excel, LibreOffice or Google Sheets; one value pasted into a selection fills it; anything that cannot be read is listed. Each student's final percent and letter, and each column's class average, update as you type. Rubric columns open the rubric to pick a level per criterion. The panel beside the sheet shows the selected cell in words and offers the same by mouse: missing, excused, late, a comment only you see, or the rubric.
- **How the final grade is worked out** (also written on a sheet of the Excel export): category percent is points over maximum; missing counts as zero, excused and empty cells are left out; the lowest scores are dropped per category (never the last one); categories with nothing graded yet share their weight among the others; with no categories, total points. The letter follows the rounded percent shown.
- **Dashboard**: class average and median, graded and missing work, the letter distribution, averages per category and per column, and one student's view: categories, missing work and results over time. Students who left a course are not in the averages (*Show students who left* lists them).
- **Export grades** as CSV or Excel: names, names and student numbers, numbers only, or anonymous, with or without students who left and comments. With numbers or anonymous, names in comments and column titles become "[student]" and rows are not in alphabetical order. The Excel file has frozen headers, the rules sheet and a *Late and comments* sheet.
- The dashboard's *Grading* widget shows each course's class average from the gradebook.

### Changed
- Database schema v11 (`0011_gradebook.sql`): `grade_settings`, `grade_categories`, `grade_columns`, `grade_scores`, `grade_rubric_scores`. Upgrading takes a `pre_migration` backup first.
- Erasing a student also removes their grades and rubric marks, in backups too (backups made before this version are still cleaned).
- The invented grades shown in the browser preview's Grades tab are gone; grades are student records and live only in the desktop app.

### Fixed (found while testing on a copy of real data)
- Final percentages dropped a trailing zero (62.0 showed as "62").
- Long column titles overlapped on the dashboard's chart.
- The erase dialog now says that grades are removed too.

## Milestone 8, Assessments (2026-12-18)

### Added
- **Assessments** (Teaching in the sidebar), with a course picker and three tabs. *Add sample questions* gives the first sample course eight questions, a rubric and a quiz.
- **Question bank.** Seven types: multiple choice, multiple answers, true/false, short answer (several accepted answers), numeric (with a margin and a unit), matching and essay (answer lines, marking guidance, a rubric). Each question has points, difficulty, Bloom level, tags, the course outcomes it assesses, an optional lesson and a source. Questions belong to a course or to the shared bank. Mistakes are named when you save (two right answers on a single-answer question, a matching question with one pair, an outcome from another course). Search and filter by type and tag; questions go to the Trash.
- **Import questions** in Moodle's GIFT format, pasted or from a file: every type above is read, titles and categories become tags, anything unreadable is listed, and either all questions are added or none.
- **Quizzes, tests and exams** built from bank questions, *random pools* ("draw 3 questions tagged photosynthesis, easy or medium, shared ones included", with how many are available) and *part headings* with their own instructions; points can be changed per item; due date, time allowed, instructions and a rubric for the whole task.
- **Versions A, B, C…** Each is a fixed paper: pools drawn, questions shuffled within each part, options shuffled except those you pin and "None/All of the above", matching columns mixed, and its own answer key. Versions keep their wording when questions change later and are marked *Out of date*; *Remake all* or *Add more*. If a pool cannot be filled, you are told which and how many questions match. *Preview* shows a version with or without answers.
- **Print or export** papers, answer keys or both, for one or several versions, as PDF or Word, on A4 or US Letter, with a name and date line and points if you want them; each version and each key starts on a new page.
- **Rubrics**: levels across (with points), criteria down (with weights and outcomes), a description in every cell; the maximum score is shown. Use them for essay questions or a whole assignment.
- **AI drafts** (with the AI Assistant on): *Draft with AI* writes questions from a lesson or from library pages, of the types and number you choose; each draft passes the same checks as a saved question, drafts from pages quote them and EduDesk looks the quotation up, and only those you tick are added, labelled *AI draft* (*AI draft, edited* once you change the wording). Rubrics can be drafted for an assessment or a task you describe and open in the editor to change before saving. Both go through *What will be sent*; no student data is ever included.
- The course *Grades* tab links to the course's assessments.

### Changed
- Database schema v10 (`0010_assessments.sql`): `questions`, `question_tags`, `question_outcomes`, `rubrics`, `rubric_levels`, `rubric_criteria`, `rubric_descriptors`, `assessments`, `assessment_items`, `assessment_versions`; `ai_analyses` accepts question and rubric drafts. Upgrading takes a `pre_migration` backup first.
- Exported documents can have lettered option lists, ruled answer lines and page breaks.
- The Trash in Settings lists questions, assessments and rubrics.
- The sidebar calls the module *Assessments* (was *Grading*); the gradebook comes in Milestone 9.

### Fixed (found while testing on a copy of real data)
- New questions, rubrics and quizzes could not be saved ("needs an id"); they now get one on first save.
- The quiz's shuffle switches now show their labels.

## Milestone 7, Students (2026-12-18)

### Added
- **Students** (Teaching in the sidebar; turn it on in Modules). A list of all your students with search, a course filter and current / left / all; a side panel to add or edit a student (preferred name, pronouns, student number, e-mail, guardian, notes, and support and accommodations, which are marked sensitive) and choose their courses. *Add sample class lists* fills the sample courses with invented students and three weeks of registers; they go when you remove the sample data.
- **Import a class list** from CSV, Excel (.xlsx, .xls) or OpenDocument (.ods), choosing the sheet. Columns are recognised by their headings in any order, including a single *Name* column ("Last, First" understood). Students already in EduDesk are recognised by student number, then e-mail, then exact name, and are enrolled rather than added twice. A preview lists every row and what will happen to it (add, already here, or skipped with the reason) before anything is saved.
- **A Students tab in every course**: the class list with each student's attendance rate and participation total; *Attendance* registers (everyone starts present; mark absent, late with minutes, or excused, with notes; edit or delete earlier registers); *Groups*: random groups by size or by number of groups, *Shuffle again*, rename, add groups and move students before saving, several named groupings per course; *Participation*: pick a kind and points, then click a student to record it for today, with recent entries and totals.
- **Privacy lock** (Settings → Privacy). Set a passphrase and EduDesk opens locked, locks again after the idle time you choose or from the lock button in the toolbar, and refuses to read student records until unlocked. A one-time recovery code is shown when you set it. The lock does not encrypt the file; Settings recommends your computer's disk encryption.
- **Retention and erasure.** Choose how long records of students who left are kept; the Students page tells you when some are due. *Mark as left* keeps the history; *Erase* removes the student and every record about them for good (no Trash), overwrites the freed space, and by default cleans every backup on this computer too, keeping them restorable. Before erasing, EduDesk lists lessons, notes and to-dos where the name is still written, without changing your text.
- **Student names stay out of exports and AI.** Exported lessons (an option, on by default), calendars and CSV lists replace your students' names, numbers and e-mail addresses with "[student]". A class list exported on purpose includes names plus only the fields you tick, with a warning for sensitive ones. Student names, numbers, e-mails and guardian names are replaced with placeholders before any AI request leaves the computer.

### Changed
- Database schema v9 (`0009_students.sql`): `students`, `enrollments`, `student_groups`, `group_members`, `attendance_sessions`, `attendance_records`, `participation`. Upgrading takes a `pre_migration` backup first (tested on a copy of a v3 workspace, upgraded to v9 in one go).

### Fixed
- Dates without a time (registers, deadlines, calendar days) could show one day early west of Greenwich, because they were read as midnight UTC.

## Milestone 6, AI Modules (2026-12-18)

### Added
- **Research → Lesson** (AI tools in the sidebar; turn it on in Modules). Pick a paper from your library and its pages, and make a lesson plan, a journal-club guide or a case study. EduDesk reads the PDF page by page and takes the printed page numbers from the citation (pp. 721–724), or from the number you give for the file's first page. The result lists what the authors report (question, methods, results, conclusions, limitations), each with a short quotation that EduDesk looks up in the PDF: *Found on p. 722*, *Found on p. 722, not 721* (the right page is given), *Close wording, check it* or *Not in the pages sent: unverified*. Unverified findings start unticked. *Show page* opens the text of the page with the quotation highlighted. The AI's own explanation for students is kept apart and labelled. *Create lesson* makes a new draft lesson with the findings you ticked, AI-labelled objectives and sections, and the paper attached with its pages.
- **Textbook → Curriculum.** Pick a textbook and its pages (chapters found in the file set the range in one click) and get proposed units and class sessions, each with its pages and key concepts. EduDesk checks that each range lies in the pages sent and that each key concept appears on those pages; concepts it cannot find are flagged. Untick what you don't want, then *Create* adds the units and draft lessons to a course after what is there, each lesson linked to its textbook pages.
- **Lesson Quality Reviewer.** Quick checks run instantly, without AI: measurable objectives, Bloom's levels, timing against the class length, whether learning is checked, whether objectives show up in the lesson, empty sections, with a score. *Get an AI review* adds strengths and comments on objectives, alignment, timing, engagement, assessment and differentiation, and suggests rewordings for hard-to-measure objectives; *Use this wording* asks first, labels the new objective AI and can be undone. *Review this lesson* in the lesson toolbar opens it.
- **Shortcuts.** A paper or book in the Library has *Make a lesson* and *Plan units* buttons when those modules are on.
- Results are kept under *Earlier results* (marked *Used* once turned into lessons) and can be discarded. Every request goes through the AI gateway: *What will be sent*, private names replaced, usage logged without text.

### Changed
- Database schema v8 (`0008_ai_modules.sql`): `resource_pages` (text of each page, shared by duplicate files), `ai_analyses`, `file_blobs.page_kind`, `resources.page_offset`. Upgrading takes a `pre_migration` backup first (tested on a copy of a v7 workspace).
- Phone-number detection no longer catches a reference's volume, year and page, as in "12 (1981) 721".

## Milestone 5, AI Gateway (2026-12-18)

### Added
- **Connect an AI provider** (Settings → AI providers): Anthropic Claude, OpenAI, Google Gemini, Ollama (models on your own computer, offline) or any OpenAI-compatible endpoint (LM Studio, a school gateway…). *Save and test* checks the connection and fills in the model list. Keys go into your operating system's keychain and are never shown again; EduDesk only shows their last four characters. AI stays optional: with no provider, every part of EduDesk works as before.
- **AI assistant panel** (Ctrl J): ask about the open lesson or course, with replies appearing as they are written and a Stop button. Suggested starters on a lesson: measurable objectives, an exit ticket, a group activity, a review of the plan. Errors say what to do next (open AI settings, try again).
- **See what will be sent.** Before the first request of each kind (or every request, if you choose), a dialog shows the provider and model, whether the text leaves your computer, exactly what is included and what was left out and why, and the full text.
- **Private names.** Names on your private list (students, parents, colleagues) are replaced with placeholders such as [NAME_1] before any request leaves your computer, in any capitalisation or accents and also by first or last name alone; e-mail addresses, phone numbers and ID numbers are replaced too. Replies show the real names again. Student records are never sent to providers on the internet.
- **AI suggestions on lessons.** *Suggest* on learning objectives and the sparkle button on each lesson section ask the assistant for a draft. It arrives as a suggestion card on the lesson: *Insert*, *Replace* (asks first) or *Discard*. Nothing is written into your lesson until you accept it, and Ctrl+Z undoes it. Text from AI is labelled *AI draft*, then *AI-assisted* once you edit it.
- **Task routing**: choose a provider and model per task, a fallback when it fails, and "local only" for tasks that must never go over the internet.
- **Usage and cost**: tokens per day for the last 30 days, recent requests, this month's estimated cost against an optional monthly budget, and an editable price table. The log keeps counts and timings only, never what you asked or what came back.

### Changed
- Database schema v7 (`0007_ai.sql`): `ai_profiles`, `ai_routes`, `ai_usage`, `ai_proposals`, `ai_private_terms`. Lesson sections and objectives now save where their text came from (the `origin` column from v1). Upgrading takes a `pre_migration` backup first (tested on a copy of a v6 workspace).
- Dialogs now open over the whole window even from the side panel, and their close button sits at the right.

## Milestone 4, Templates, Import/Export & Workspace (2026-12-18)

### Added
- **Export lessons to PDF and Word.** The lesson toolbar's *Export* opens a dialog: PDF or Word, A4 or US Letter (preset from your region), and what to include (objectives, timeline, each lesson section, references in APA or MLA). The after-class reflection is left out unless you tick it. Choices are remembered. After saving, *Open* shows the file. PDFs are laid out on your computer (no internet needed) with a clean title block, timeline table and page numbers; Word files open for editing in Word and LibreOffice.
- **Your own lesson templates.** *Templates* in a lesson timeline now lists *Your templates* above the built-in ones. Make a new one, copy a built-in to adjust it, or save a lesson's timeline as a template (bookmark button in the timeline). A template has named parts with their minutes (stored as proportions, so it fits any class length) and can carry starter text for the lesson sections and starter objectives, which only fill what a lesson leaves empty.
- **Personal Workspace** (Workspace in the sidebar): notes and to-dos. Notes have a title, text, pinning and links to courses, units, lessons, library items, deadlines and calendar events; they are saved as you type, searchable from the command palette and go to the Trash. To-dos have optional due dates (overdue ones in red), links, and Undo when deleted. Lessons and courses show their linked notes and to-dos in a *Notes & to-dos* card.
- **CSV import and export** (Settings → Import & export). Export lessons, deadlines, to-dos, library references or courses for Excel, LibreOffice or Google Sheets. Import lessons (into a course, with units created by name), deadlines and to-dos from a spreadsheet: columns are recognised by name in any order, comma, semicolon or tab separated; a preview lists every row and its problem, if any, before anything is added. Imports only add; they never change or remove what you have.
- **Full backup archive** (Settings → Storage & backups). *Save archive* writes the whole workspace, database and every library file, to one `.edudesk-backup` file to keep on another drive or take to another computer. *Restore from archive* checks every file's checksum and the database first, shows what the archive holds, and keeps your current workspace as a backup before replacing it.

### Changed
- Database schema v6 (`0006_workspace.sql`): `lesson_templates`, `notes`, `todos`, `entity_links` (with triggers that remove links when either side is deleted for good). Upgrading takes a `pre_migration` backup first (tested on a copy of a v3 workspace).
- Inputs with a set width (lesson date and length, Settings fields, repeat options in events) now keep that width; before, they stretched to the full row.

## Milestone 3, Resources & Files (2026-12-18)

### Added
- **Library** (Teaching → Library): books, papers, slides, worksheets, images, audio, video and links in one place, filed by course, in collections and with tags. List and grid views, sorting by date added, title, first author or year.
- **Add files and whole folders.** Files are copied into EduDesk once, so moving or renaming the originals breaks nothing. The same file added twice (under any name) is recognised and not copied again; the import report says which resource it matches. Hidden and system files inside folders are skipped. Imports run in the background with a progress bar and a Stop button, and the app stays usable meanwhile (500 files took about ten seconds).
- **Search inside files.** The text of PDF, Word, PowerPoint, Excel, OpenDocument, RTF, HTML, Markdown and text files is read in the background and searchable from the Library and the command palette (Ctrl K), with the matching words shown.
- **Previews** of images, PDFs, audio, video and text in the Library. **Open file** opens a read-only copy in your usual program, so the library's copy never changes.
- **References with citations.** Paste a DOI or a web address and press *Look up*: EduDesk asks doi.org (or reads the page's own citation tags) and fills in authors, date, title, journal, volume, pages and more. Without a connection it says so and lets you fill in the details by hand. Every resource can carry citation details, edited in a form.
- **APA 7 and MLA 9.** References are formatted with italics and copied as text and formatted text (italics survive in Word and Google Docs).
- **Cite in lessons.** A lesson's *References & materials* card attaches library resources with pages or sections, shows the formatted reference list (copyable), and *Cite* puts the in-text citation, e.g. "(Jinek et al., 2012, p. 817)", where the cursor was in the lesson text. Courses get a **Resources** tab; a resource shows which lessons use it.
- The sample workspace includes five real references (Singer & Nicolson 1972, Watson & Crick 1953, Jinek et al. 2012, Hanahan & Weinberg 2011, OpenStax Biology 2e) cited in sample lessons.

### Changed
- Database schema v5 (`0005_resources.sql`): `file_blobs`, `resources`, `tags`, `resource_tags`, `collections`, `collection_items`, `lesson_resources`. Upgrading takes a `pre_migration` backup first (tested on a copy of a v3 workspace).
- Trash covers resources (they leave lessons while in the Trash and come back on restore). Deleting a course keeps its resources, without a course. Stored files nobody uses any more are removed after a permanent delete and at start-up.

## Milestone 2, Calendar (2026-12-18)

### Added
- **Calendar** (Planning → Calendar): day, week, month, semester and year views. Courses keep their colours; holidays and breaks are shaded; deadlines show as flags. Today, previous and next, and a click on any day opens it.
- **Events that repeat.** Daily, weekly on chosen weekdays, every N weeks, monthly (by date or "the 3rd Friday"), yearly; ending on a date, after N times or never. "Until the end of term" is one click. Repeating classes skip holidays unless the event says otherwise.
- **Change one date or the whole series.** Editing or deleting a repeating event asks: only this date, this and following, or all. Dragging a class to another time or day moves just that date. Every change has Undo.
- **Schedule lessons by drag and drop.** The *Lessons to schedule* panel lists lessons without a date; drop one on a day, a time or a class. Dropped on a class of its course, it takes the class time and shows on that class. Moving a class moves its lesson along. Dropping a lesson back on the panel unschedules it.
- **Dashboard from the calendar.** *Today's classes* and *This week* now show dated classes, events and scheduled lessons (with the lesson taught in each class), holidays included. On a free day *Today's classes* shows the next day with something on it.
- **Terms and holidays.** Add and edit academic years and terms, and holidays, breaks and no-class days (moved to the Trash and restorable like everything else).
- **Deadlines** can be created, edited and moved to the Trash from the calendar, with or without a course.
- **Import and export .ics** (Google Calendar, Outlook, Apple Calendar). Export everything or one course; choose events, scheduled lessons, deadlines and holidays. Import shows what it will add first, can file the events under a course and treat all-day events as holidays (for a school calendar), converts time zones, honours cancelled dates, and never adds the same item twice.

### Changed
- Database schema v4 (`0004_calendar.sql`): `calendar_events` and `holidays`; every weekly schedule slot becomes a weekly repeating event for its course's term, then the old `schedule_slots` table is removed. Upgrading takes a `pre_migration` backup first.
- Academic years and terms can now be saved from the app (checked: names, date order, the year a term belongs to). Deadlines need a title and a due date.
- In-page drag and drop now works in the Windows app (the window no longer captures drops as files), which also fixes reordering in the Module Manager.

## Milestone 1.5, Hardening (2026-12-18)

### Added
- **Trash.** Courses, units, chapters and lessons can be moved to the Trash (course cards and headers, unit and chapter rows, the lesson toolbar). Everything inside goes with them and comes back together. A toast offers **Undo** right away. **Settings → Trash** lists deleted items with what they contain and the days left, and offers Restore, Delete permanently and Empty Trash, each confirmed. A backup is taken before anything is deleted permanently. Items older than 30 days are removed at start-up, after a backup.
- **Search inside your content.** The command palette (Ctrl K) now also searches lesson sections, objectives, timeline parts, course descriptions and outcomes, with the matching words highlighted. It works by word prefix and ignores accents. Trashed items are never shown.
- **Built-in lesson templates.** A lesson timeline can start from seven structures: direct instruction, 5E inquiry, lecture with active breaks, lab, seminar, flipped classroom and review. They are fitted to the lesson's length in whole minutes. Replacing an existing timeline is confirmed and can be undone; lesson text, objectives and materials are never touched.
- **About → Diagnostics.** Shows the version, database schema, SQLite version, platform, database size and contents, and read-only status. **Copy diagnostics** puts a summary on the clipboard for bug reports. It holds no names, titles or folder paths.

### Changed
- Database schema v3 (`0003_trash_search.sql`): Trash support for deadlines, indexes for the Trash, and a full-text search index. The index is kept up to date on every save and rebuilt at start-up, after a restore and after an import. Upgrading from v1 or v2 takes a `pre_migration` backup first and keeps all data (tested for every older version).
- Counts and lists leave out trashed items: the schedule and deadlines of a trashed course are hidden until it is restored.

## 0.1.0: Milestone 1, Local persistence (2026-12-18)

- SQLite workspace with migrations, automatic, manual and pre-migration backups (GFS rotation), validated restore.
- Write-behind saving with a crash journal and a recovery prompt. Integrity check at every start, read-only mode for a damaged file, and a start-up screen that can restore a backup.
- First-run setup: teaching level, modules, school year and terms, sample or empty workspace.
- CI for the frontend and for Rust on Windows, macOS and Linux.

## Milestone 0: Brand and interface preview

- Application shell, logo, theme, module catalog, dashboard, courses and curriculum, lesson planner, settings, command palette.
