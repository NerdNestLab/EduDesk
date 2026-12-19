/**
 * CSV files (RFC 4180) for spreadsheets: writing lists out of EduDesk and reading lessons,
 * deadlines and to-dos back in.
 *
 * Writing: UTF-8 with a byte-order mark and CRLF line ends (what Excel expects); a cell that a
 * spreadsheet would run as a formula (starting with = + - @, tab or CR) is prefixed with an
 * apostrophe, so a lesson title can never become a formula in someone's spreadsheet.
 *
 * Reading: comma, semicolon (European Excel) or tab separated, quoted cells with line breaks,
 * a header row matched by name in any order. Nothing is written until the teacher has seen
 * the preview, and an import only ever adds: it never changes or removes what exists.
 */

import { localDay } from "@/core/calendar/dates";
import { newId } from "@/core/data/ids";
import type {
  Course, Deadline, DeadlineKind, Lesson, LessonStatus, Objective, Resource, Todo, Unit,
} from "@/core/data/types";
import { authorsToText, citationOf, yearOf } from "@/core/library/cite";

// ───────────────────────────── writing ─────────────────────────────

function cell(value: string | number | null | undefined): string {
  let s = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCSV(header: string[], rows: Array<Array<string | number | null | undefined>>): string {
  return "\uFEFF" + [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

// ───────────────────────────── reading ─────────────────────────────

/** Split CSV text into rows of cells. The separator is the one the header row uses most. */
export function parseCSV(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const firstLine = src.slice(0, src.search(/\r?\n|$/));
  const counts = [",", ";", "\t"].map((d) => [d, firstLine.split(d).length] as const);
  const sep = counts.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === sep) { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field); field = "";
      rows.push(row); row = [];
    } else field += c;
  }
  if (field !== "" || row.length > 0) { row.push(field); rows.push(row); }
  // Blank lines carry nothing.
  return rows.filter((r) => r.some((x) => x.trim() !== ""));
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Find each wanted column by any of its names; -1 when the file lacks it. */
function columns<K extends string>(header: string[], names: Record<K, string[]>): Record<K, number> {
  const h = header.map(norm);
  return Object.fromEntries(
    Object.entries(names).map(([k, aliases]) => [k, h.findIndex((x) => (aliases as string[]).some((a) => norm(a) === x))]),
  ) as Record<K, number>;
}

/** A date the teacher typed: 2027-01-15, 2027/1/15 or 15.01.2027 (day first when ambiguous only with dots). */
export function parseDay(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  let y: number, m: number, d: number;
  let match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/.exec(s);
  if (match) { y = +match[1]!; m = +match[2]!; d = +match[3]!; }
  else if ((match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(s))) { d = +match[1]!; m = +match[2]!; y = +match[3]!; }
  else return null;
  const date = new Date(y, m - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** "9:30", "09:30", "14:05" → "HH:MM"; null when not a time. */
export function parseTime(raw: string): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!m || +m[1]! > 23 || +m[2]! > 59) return null;
  return `${m[1]!.padStart(2, "0")}:${m[2]}`;
}

/** Local date (and time) → the ISO instant lessons and deadlines store. */
function instant(day: string, time: string | null, fallback: string): string {
  return new Date(`${day}T${time ?? fallback}`).toISOString();
}

function localParts(iso: string): { day: string; time: string } {
  const d = new Date(iso);
  return { day: localDay(d), time: `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` };
}

// ───────────────────────────── datasets ─────────────────────────────

export type CsvDataset = "lessons" | "deadlines" | "todos" | "references" | "courses";

export const CSV_DATASETS: Array<{ id: CsvDataset; label: string; importable: boolean; hint: string }> = [
  { id: "lessons", label: "Lessons", importable: true, hint: "Title, course, unit, date, time, minutes, status, objectives" },
  { id: "deadlines", label: "Deadlines", importable: true, hint: "Title, course, kind, due date, time, done" },
  { id: "todos", label: "To-dos", importable: true, hint: "To-do, due date, done" },
  { id: "references", label: "Library references", importable: false, hint: "Title, authors, year, source, DOI, URL, tags" },
  { id: "courses", label: "Courses", importable: false, hint: "Code, name, level, credits, class size, lesson count" },
];

export interface WorkspaceLists {
  courses: Course[];
  units: Unit[];
  lessons: Lesson[];
  deadlines: Deadline[];
  todos: Todo[];
  resources: Resource[];
}

const courseCode = (ws: WorkspaceLists, id: string | null) => {
  const c = id ? ws.courses.find((x) => x.id === id) : undefined;
  return c ? c.code || c.name : "";
};

/** One list as CSV. `courseId` limits course-bound lists to one course. */
export function exportCSV(ws: WorkspaceLists, dataset: CsvDataset, courseId: string | null): string {
  const inCourse = <T extends { courseId: string | null }>(xs: T[]) => (courseId ? xs.filter((x) => x.courseId === courseId) : xs);
  switch (dataset) {
    case "lessons":
      return toCSV(
        ["Title", "Course", "Unit", "Date", "Time", "Minutes", "Status", "Objectives", "Timeline"],
        inCourse(ws.lessons)
          .slice()
          .sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999") || a.title.localeCompare(b.title))
          .map((l) => {
            const when = l.date ? localParts(l.date) : null;
            return [
              l.title, courseCode(ws, l.courseId), ws.units.find((u) => u.id === l.unitId)?.title ?? "",
              when?.day ?? "", when?.time ?? "", l.durationMinutes, l.status,
              l.objectives.map((o) => o.text.trim()).filter(Boolean).join("\n"),
              l.components.map((c) => `${c.title} (${c.minutes} min)`).join("; "),
            ];
          }),
      );
    case "deadlines":
      return toCSV(
        ["Title", "Course", "Kind", "Due date", "Time", "Done"],
        inCourse(ws.deadlines)
          .slice()
          .sort((a, b) => a.due.localeCompare(b.due))
          .map((d) => {
            const when = localParts(d.due);
            return [d.title, courseCode(ws, d.courseId), d.kind, when.day, when.time, d.done ? "yes" : "no"];
          }),
      );
    case "todos":
      return toCSV(["To-do", "Due date", "Done"], ws.todos.map((t) => [t.text, t.due ?? "", t.done ? "yes" : "no"]));
    case "references":
      return toCSV(
        ["Title", "Authors", "Year", "Source", "Volume", "Issue", "Pages", "Publisher", "DOI", "URL", "Tags", "Course", "Notes"],
        inCourse(ws.resources).map((r) => {
          const c = citationOf(r);
          return [
            c.title ?? r.title, authorsToText(c.author), yearOf(c) ?? "", c["container-title"] ?? "", c.volume ?? "", c.issue ?? "",
            c.page ?? "", c.publisher ?? "", c.DOI ?? r.doi ?? "", c.URL ?? r.url ?? "", r.tags.join("; "), courseCode(ws, r.courseId), r.notes,
          ];
        }),
      );
    case "courses":
      return toCSV(
        ["Code", "Name", "Level", "Credits", "Class size", "Minutes per session", "Lessons", "Archived"],
        ws.courses.map((c) => [
          c.code, c.name, c.level, c.credits, c.classSize, c.sessionMinutes,
          ws.lessons.filter((l) => l.courseId === c.id).length, c.archived ? "yes" : "no",
        ]),
      );
  }
}

// ───────────────────────────── import planning ─────────────────────────────

export interface ImportRow {
  /** 1-based line in the file (the header is line 1). */
  line: number;
  label: string;
  detail: string;
  error: string | null;
}

export interface ImportPlan {
  rows: ImportRow[];
  units: Unit[];
  lessons: Lesson[];
  deadlines: Deadline[];
  todos: Todo[];
  /** Set when the file cannot be used at all (no rows, no title column…). */
  problem: string | null;
}

const YES = new Set(["yes", "y", "true", "1", "x", "done", "ja", "sí", "si", "oui"]);
const STATUSES: LessonStatus[] = ["draft", "ready", "taught"];
const KINDS: DeadlineKind[] = ["exam", "assignment", "grading", "presentation", "other"];

const empty = (problem: string | null = null): ImportPlan => ({ rows: [], units: [], lessons: [], deadlines: [], todos: [], problem });

/** Match a course by code or name (case and spacing ignored). */
function findCourse(courses: Course[], raw: string): Course | undefined {
  const k = norm(raw);
  return k ? courses.find((c) => norm(c.code) === k || norm(c.name) === k || norm(`${c.code} ${c.name}`) === k) : undefined;
}

/**
 * What importing `text` as `dataset` would add. Lessons go into `courseId` unless the file
 * names a course; units named in the file are matched by title or created.
 */
export function planImport(text: string, dataset: CsvDataset, ws: WorkspaceLists, courseId: string | null): ImportPlan {
  const [header, ...body] = parseCSV(text);
  if (!header || body.length === 0) return empty("The file has no rows under its header line.");
  if (body.length > 5000) return empty("The file has more than 5,000 rows; split it into smaller files.");

  if (dataset === "lessons") {
    const col = columns(header, {
      title: ["title", "lesson", "lesson title", "name", "topic"],
      course: ["course", "course code", "class"],
      unit: ["unit", "module", "week"],
      date: ["date", "day"],
      time: ["time", "start", "start time"],
      minutes: ["minutes", "duration", "length", "mins"],
      status: ["status"],
      objectives: ["objectives", "objective", "learning objectives", "goals"],
    });
    if (col.title < 0) return empty("No “Title” column was found. The first line must name the columns, e.g. Title, Date, Unit.");
    const plan = empty();
    const newUnits = new Map<string, Unit>();
    for (const [i, r] of body.entries()) {
      const get = (k: keyof typeof col) => (col[k] >= 0 ? (r[col[k]] ?? "").trim() : "");
      const line = i + 2;
      const title = get("title");
      const courseRaw = get("course");
      const course = courseRaw ? findCourse(ws.courses, courseRaw) : ws.courses.find((c) => c.id === courseId);
      const dateRaw = get("date");
      const day = parseDay(dateRaw);
      const timeRaw = get("time");
      const time = timeRaw ? parseTime(timeRaw) : null;
      const minutesRaw = get("minutes");
      const minutes = minutesRaw ? Math.round(Number(minutesRaw.replace(/[^\d.]/g, ""))) : course?.sessionMinutes ?? 50;
      const statusRaw = get("status").toLowerCase();
      const error =
        !title ? "No title."
        : courseRaw && !course ? `No course “${courseRaw}”.`
        : !course ? "Choose the course these lessons belong to."
        : dateRaw && !day ? `“${dateRaw}” is not a date (use 2027-01-15).`
        : timeRaw && !time ? `“${timeRaw}” is not a time (use 09:30).`
        : !Number.isFinite(minutes) || minutes < 5 || minutes > 600 ? `“${minutesRaw}” minutes is outside 5–600.`
        : statusRaw && !STATUSES.includes(statusRaw as LessonStatus) ? `Status must be draft, ready or taught.`
        : null;
      const unitTitle = get("unit");
      plan.rows.push({
        line, label: title || "(no title)", error,
        detail: [course ? course.code : "", unitTitle, day ? `${day}${time ? ` ${time}` : ""}` : "no date"].filter(Boolean).join(" · "),
      });
      if (error || !course) continue;
      let unitId: string | null = null;
      if (unitTitle) {
        const key = `${course.id}|${norm(unitTitle)}`;
        const existing = ws.units.find((u) => u.courseId === course.id && norm(u.title) === norm(unitTitle)) ?? newUnits.get(key);
        if (existing) unitId = existing.id;
        else {
          const position = ws.units.filter((u) => u.courseId === course.id).length + [...newUnits.values()].filter((u) => u.courseId === course.id).length + 1;
          const unit: Unit = { id: newId("u"), courseId: course.id, title: unitTitle, position };
          newUnits.set(key, unit);
          unitId = unit.id;
        }
      }
      const objectives: Objective[] = get("objectives").split(/\r?\n|;/).map((t) => t.trim()).filter(Boolean)
        .map((text) => ({ id: newId("ob"), text, bloom: "understand" }));
      plan.lessons.push({
        id: newId("l"), courseId: course.id, unitId, chapterId: null, title,
        date: day ? instant(day, time, "09:00") : null, durationMinutes: minutes,
        status: (statusRaw || "draft") as LessonStatus, objectives, components: [], resources: [], updatedAt: "",
        sections: { preparation: "", introduction: "", content: "", activities: "", assessment: "", homework: "", reflection: "" },
      });
    }
    plan.units = [...newUnits.values()];
    return plan;
  }

  if (dataset === "deadlines") {
    const col = columns(header, {
      title: ["title", "deadline", "name", "task"],
      course: ["course", "course code", "class"],
      kind: ["kind", "type", "category"],
      due: ["due", "due date", "date"],
      time: ["time", "due time"],
      done: ["done", "completed", "status"],
    });
    if (col.title < 0 || col.due < 0) return empty("The file needs a “Title” and a “Due date” column.");
    const plan = empty();
    for (const [i, r] of body.entries()) {
      const get = (k: keyof typeof col) => (col[k] >= 0 ? (r[col[k]] ?? "").trim() : "");
      const title = get("title");
      const courseRaw = get("course");
      const course = courseRaw ? findCourse(ws.courses, courseRaw) : ws.courses.find((c) => c.id === courseId);
      const dueRaw = get("due");
      const day = parseDay(dueRaw);
      const timeRaw = get("time");
      const time = timeRaw ? parseTime(timeRaw) : null;
      const kindRaw = get("kind").toLowerCase();
      const kind = (KINDS.includes(kindRaw as DeadlineKind) ? kindRaw : "other") as DeadlineKind;
      const error =
        !title ? "No title."
        : courseRaw && !course ? `No course “${courseRaw}”.`
        : !day ? (dueRaw ? `“${dueRaw}” is not a date (use 2027-01-15).` : "No due date.")
        : timeRaw && !time ? `“${timeRaw}” is not a time (use 09:30).`
        : null;
      plan.rows.push({ line: i + 2, label: title || "(no title)", error, detail: [course?.code, kind, day ? `${day}${time ? ` ${time}` : ""}` : ""].filter(Boolean).join(" · ") });
      if (error || !day) continue;
      plan.deadlines.push({ id: newId("d"), courseId: course?.id ?? null, title, kind, due: instant(day, time, "23:59"), done: YES.has(get("done").toLowerCase()) });
    }
    return plan;
  }

  if (dataset === "todos") {
    const col = columns(header, { text: ["to-do", "todo", "task", "text", "title"], due: ["due", "due date", "date"], done: ["done", "completed"] });
    if (col.text < 0) return empty("No “To-do” column was found.");
    const plan = empty();
    const start = ws.todos.reduce((m, t) => Math.max(m, t.position + 1), 0);
    for (const [i, r] of body.entries()) {
      const get = (k: keyof typeof col) => (col[k] >= 0 ? (r[col[k]] ?? "").trim() : "");
      const text = get("text");
      const dueRaw = get("due");
      const due = parseDay(dueRaw);
      const error = !text ? "No text." : dueRaw && !due ? `“${dueRaw}” is not a date (use 2027-01-15).` : null;
      plan.rows.push({ line: i + 2, label: text || "(empty)", error, detail: due ?? "" });
      if (error) continue;
      plan.todos.push({ id: newId("todo"), text, due, done: YES.has(get("done").toLowerCase()), position: start + plan.todos.length, links: [], createdAt: "" });
    }
    return plan;
  }

  return empty("This list can be exported but not imported.");
}
