# ADR 0002: Calendar events, repetition and calendar files (Milestone 2)

Status: accepted, 2026-12-18

## 1. One events table with an optional repeat rule, replacing the weekly slots

**Context.** Milestone 1 stored the timetable as `schedule_slots` (weekday + times), with no dates. The calendar needs one-off events, classes that repeat until the end of term, holidays that cancel classes, and changes to a single date ("Friday's class is at 10:00 this week").

**Decision.** Migration `0004_calendar.sql` adds `calendar_events`: start and end dates, optional times (none = all day), an optional RFC 5545 `rrule`, a JSON list of skipped dates (`exdates`) and `skip_holidays`. A changed occurrence is its own row with `series_id` and `recurrence_date`, and its series lists that date in `exdates` (the model iCalendar uses with `RECURRENCE-ID`). Holidays, breaks and no-class days get their own `holidays` table. Each weekly slot becomes a weekly event from the first matching weekday of its course's term to the term's end (no term: the academic year); then `schedule_slots` is dropped. A `pre_migration` backup is taken as for every upgrade.

**Consequences.** Occurrences are computed when shown (`src/core/calendar/recurrence.ts`), never stored, so a series of 30 classes is one row. Only the rules teachers and calendar apps actually write are supported (DAILY / WEEKLY / MONTHLY / YEARLY with INTERVAL, COUNT, UNTIL, BYDAY, BYMONTHDAY); a file with anything else keeps its first date and says so. Expansion stops after about 30 years of daily dates.

## 2. Dates are local wall-clock values

**Context.** A class at 09:00 must stay at 09:00 across daylight-saving changes, and teachers rarely travel with their timetable.

**Decision.** Events store `YYYY-MM-DD` and `HH:MM` without a time zone, and are exported as "floating" iCalendar times. Imported times in UTC or with a named time zone are converted to the computer's local time once, on import. Lessons keep their existing ISO instant (`planned_date`).

**Consequences.** Simple arithmetic and no time zone table. A workspace moved to another time zone keeps its wall-clock times, which is right for a timetable. Unknown Windows-style zone names are kept as written, with a warning.

## 3. Lessons attach to classes by time, not by a link

**Context.** "Drag a lesson onto the calendar" has to work whether or not the teacher has entered their classes, and a lesson must show on the Dashboard once it has a date.

**Decision.** A lesson is scheduled by giving it a date and time. Dropped on a class of the same course, it takes the class's start time, and the agenda (`src/core/calendar/agenda.ts`) shows a lesson that starts inside a class of its course on that class. Moving a single occurrence moves the lessons taught in it. No foreign key joins lessons and events.

**Consequences.** A course without classes still gets its lessons on the calendar and the Dashboard. Changing a class time for the whole series does not move lessons already dated (they show on their own until moved), which is the safe direction: nothing a teacher scheduled moves without being seen.

## 4. ICS through native file dialogs, de-duplicated by UID

**Context.** The ICS round trip is a Milestone 2 exit criterion. The web view cannot read or write arbitrary files.

**Decision.** `tauri-plugin-dialog` is used from Rust only: `file_open_text` and `file_save_text` show the system dialog and read or write the file the teacher picks (20 MB limit, writes go through a temporary file). No dialog or file-system permissions are granted to the web view. Exported items carry `UID:<id>@edudesk` and `X-EDUDESK-*` properties (kind, course code, skip holidays). An import adds only what is new: UIDs already in the workspace are skipped, so importing a file twice, or one's own export, adds nothing. Imports never change or delete existing items.

**Consequences.** The window's own file drop is turned off (`dragDropEnabled: false`) so that drag-and-drop inside the page works in WebView2. Two-way sync with Google or Outlook is not part of this milestone; it would build on the same UIDs.
