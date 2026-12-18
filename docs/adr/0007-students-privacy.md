# ADR 0007: Student records kept apart, lockable and erasable (Milestone 7)

Status: accepted, 2026-12-18

## 1. Student records stay out of the workspace snapshot

**Context.** docs/08 asks for class lists, attendance, groups and participation, with "PII excluded from exports by default" and erasure that removes every record about a student. Courses, lessons and notes reach the window through the workspace snapshot, the crash journal and the search index (ADR 0001). Putting students there would copy their details into the journal, the index and every reload.

**Decision.** Student data lives in its own tables (`0009_students.sql`) and is read only through dedicated commands (`students_list`, `attendance_*`, `groups_*`, `participation_*`) when a student screen opens. It is not in the snapshot, the crash journal, the search index, the CSV lists of ADR 0004 or the command palette. Writes go straight to the database (no write-behind queue), so nothing about a student waits in memory or in a draft file. Every table cascades from `students` and from `courses`, so deleting either leaves nothing behind.

**Consequences.** Student screens load on demand ("Loading student records…"). The browser preview stores no students and says so. The whole-workspace archive and the automatic backups still contain student tables, since they are copies of the database file; erasure therefore reaches backups (§3).

## 2. A passphrase lock, not (yet) file encryption

**Decision.** An optional passphrase (Settings → Privacy) is stored as an Argon2id hash with a random salt in `app_meta` key `privacy_lock`, together with a hash of a one-time recovery code (`XXXX-XXXX-XXXX-XXXX`, shown once) and the idle time. When a passphrase is set EduDesk starts locked: `AppState.locked` is set before the window opens and every student command refuses while it is set. The window covers itself with a lock screen (lock status is fetched during start-up, before the first paint), locks again after the chosen idle time or from the toolbar's lock button, and drops student records from memory when it locks. Wrong tries wait 0.5 s longer each, up to 5 s. The recovery code unlocks once and turns the lock off, so the teacher sets a new passphrase.

**Not done.** The database file is not encrypted: someone who copies the file can read it. SQLCipher (risk #8 in docs/09) would change how backups, the archive and migrations open the file and would need a key-recovery story of its own; it stays open for a later milestone. Settings says plainly that the lock keeps records out of sight of other people on the same computer account and recommends full-disk encryption (BitLocker, FileVault).

## 3. Erasure is erasure; "left" is the reversible choice

**Decision.** Students never go to the Trash. *Mark as left* keeps the history and starts the retention clock; *Erase* deletes the student and everything that cascades from them in one transaction with `PRAGMA secure_delete = ON` (freed pages are overwritten) and then `wal_checkpoint(TRUNCATE)`, so the name is not left in the database file or its journal. Optionally (ticked by default) the same deletion runs in every backup that has student tables, followed by `VACUUM` and a fresh checksum in the backup's sidecar so it stays restorable; backups that fail are named. Erasure needs the student's name (or ERASE for several) typed to confirm.

The teacher's own writing is never edited: *mentions* lists lessons, notes, to-dos and waiting AI suggestions where the full name still appears, with links, so the teacher can change them.

**Retention.** Settings → Privacy sets how long records of students who left are kept (none, 1–7 years). EduDesk never erases by itself; the Students page shows who is due and offers *Review and erase*.

## 4. Names are hidden from AI and from exports

**AI.** Each student's full name, preferred and family name, student number, e-mail and guardian name join the private terms that the M5 redactor replaces before any request leaves the computer (`students::private_terms` in `ai/run.rs`). Student records themselves are never added to AI context.

**Exports.** `file_save_text` and `export_document` take `hide_students`. When set, a `NameMask` built from the student tables replaces whole names, family names, preferred and given names of three letters or more (capitalised as written, accents folded), student numbers and e-mail addresses with "[student]". Lesson exports turn it on by default (an untick for one export), CSV lists and calendar exports always do. A class list exported on purpose (*Export* on a class list) holds names plus only the fields the teacher ticks; guardian details, notes and support notes are marked sensitive and come with a warning.

## 5. Class-list import

**Decision.** CSV is read with the window's CSV reader; Excel (`.xlsx`, `.xlsm`, `.xls`) and OpenDocument (`.ods`) are read in Rust with `calamine` (20 MB, 5,000 rows), one table per non-empty sheet. Columns are recognised by heading in any order (English, Spanish, French and German words; a single *Name* column is split, "Last, First" understood). Each row is matched to a student already in EduDesk by student number, then e-mail, then a unique exact name; matches are enrolled, not added twice, and their details are not overwritten. A dry run shows every row's outcome (add, already here, skip with the reason) before anything is written, and counts only enrolments that are new.
