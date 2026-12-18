# Changelog

All notable changes to EduDesk. Dates are in YYYY-MM-DD.

## Unreleased: Milestone 1.5, Hardening (2026-12-18)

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
