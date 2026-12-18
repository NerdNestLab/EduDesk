# ADR 0001: Trash, search index and built-in templates (Milestone 1.5)

Status: accepted, 2026-12-18

## 1. Trash marks whole subtrees with one timestamp

**Context.** Deleting a course or unit must be reversible, and restoring must bring back exactly what was deleted together, not items the teacher had deleted on their own before.

**Decision.** Moving an item to the Trash sets `deleted_at` on it and on every live descendant (recursive CTE) with the **same timestamp**. Restore clears `deleted_at` for descendants that carry that timestamp, plus any trashed ancestors, so the item reappears in its place. The Trash lists only top-level trashed items. Loaders and counts filter at query time. Items stay for 30 days (`trash::RETENTION_DAYS`). At start-up, older ones are deleted after a `pre_delete` backup. Permanent delete and Empty Trash also take a `pre_delete` backup first.

**Consequences.** No separate trash table and no copying. Foreign key cascades apply only on the final hard delete. Every new loader must filter `deleted_at IS NULL`, which the Rust tests check for the current ones.

## 2. Search index maintained by Rust, not by triggers

**Context.** docs/03 §3.3 plans an FTS5 `search_index`. Lesson text lives in several tables (sections, objectives, components).

**Decision.** `search.rs` rebuilds an entity's row after each write in the same transaction (`apply_ops` → `search::reindex`), and rebuilds everything at start-up, after a restore and after an import. Trashed items stay in the index but are filtered out at query time, so restoring needs no reindex. User input is turned into a sanitised prefix query (at most 8 terms), never passed through as FTS syntax.

**Consequences.** One place builds the searchable text. The start-up rebuild costs milliseconds at a teacher's data size and repairs any drift. If workspaces grow very large, replace it with a version check.

## 3. Built-in lesson templates ship as app constants

**Context.** docs/03 says built-in templates are seeded into the database at start-up. For now a built-in template is only a timeline structure: activity kinds, names and time shares.

**Decision.** Built-ins live in `src/core/data/lessonTemplates.ts` and are fitted to the lesson length by `templateComponents` (largest-remainder rounding, at least 1 minute per part, unit-tested). They are not stored in the database.

**Consequences.** Updates ship with the app and nothing in the database goes stale. When teachers can save their own templates (template editor, Milestone 4), a `templates` table will hold those. The built-ins can join it then, under fixed ids as docs/03 describes.
