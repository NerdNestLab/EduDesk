# Changelog

All notable changes to EduDesk. Dates are in YYYY-MM-DD.

## Unreleased: Milestone 2, Calendar (2026-12-18)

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
