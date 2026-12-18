import type { Course, DeadlineKind, EventKind, HolidayKind, ID } from "@/core/data/types";

export const EVENT_KINDS: Array<{ id: EventKind; label: string; color: string }> = [
  { id: "class", label: "Class", color: "#3B82F6" },
  { id: "lab", label: "Lab", color: "#14B8A6" },
  { id: "journal-club", label: "Seminar / journal club", color: "#A855F7" },
  { id: "office-hours", label: "Office hours", color: "#64748B" },
  { id: "meeting", label: "Meeting", color: "#78716C" },
  { id: "exam", label: "Exam", color: "#EF4444" },
  { id: "other", label: "Other", color: "#0EA5E9" },
];
export const EVENT_KIND: Record<EventKind, { label: string; color: string }> = Object.fromEntries(EVENT_KINDS.map((k) => [k.id, k])) as unknown as Record<EventKind, { label: string; color: string }>;

export const HOLIDAY_KINDS: Array<{ id: HolidayKind; label: string; hint: string }> = [
  { id: "holiday", label: "Holiday", hint: "A public or school holiday" },
  { id: "break", label: "Break", hint: "Several days without teaching, e.g. winter break" },
  { id: "no-classes", label: "No classes", hint: "A study or reading day, exam period without lectures, …" },
];
export const HOLIDAY_KIND: Record<HolidayKind, string> = { holiday: "Holiday", break: "Break", "no-classes": "No classes" };

export const DEADLINE_KINDS: Array<{ id: DeadlineKind; label: string }> = [
  { id: "exam", label: "Exam" },
  { id: "assignment", label: "Assignment" },
  { id: "grading", label: "Grading" },
  { id: "presentation", label: "Presentation" },
  { id: "other", label: "Other" },
];

export function colorFor(courseId: ID | null, kind: EventKind, courses: Course[]): string {
  const c = courseId ? courses.find((x) => x.id === courseId) : undefined;
  return c?.color ?? EVENT_KIND[kind]?.color ?? "#64748B";
}

/** Courses you teach (not the master library, not archived), for pickers. */
export function teachingCourses(courses: Course[]): Course[] {
  return courses.filter((c) => !c.isMaster && !c.archived);
}

export type CalendarView = "day" | "week" | "month" | "semester" | "year";
export const VIEWS: Array<{ id: CalendarView; label: string; key: string }> = [
  { id: "day", label: "Day", key: "D" },
  { id: "week", label: "Week", key: "W" },
  { id: "month", label: "Month", key: "M" },
  { id: "semester", label: "Semester", key: "S" },
  { id: "year", label: "Year", key: "Y" },
];

/** Drag payloads. A module variable, because `dataTransfer` cannot be read while dragging. */
export type DragItem =
  | { type: "lesson"; lessonId: ID }
  | { type: "occurrence"; eventId: ID; date: string; start: string | null; end: string | null; grabMinutes: number };
let dragging: DragItem | null = null;
export const drag = {
  start(e: React.DragEvent, item: DragItem) {
    dragging = item;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", item.type);
  },
  current: () => dragging,
  end() { dragging = null; },
};
