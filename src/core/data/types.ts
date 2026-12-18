/**
 * Domain types shared by the UI and the data adapters.
 * They mirror the Phase 1 SQLite schema (docs/03-database-design.md); ids are ULID-style strings.
 */

export type ID = string;

export interface AcademicYear { id: ID; name: string; startDate: string; endDate: string }
export interface Term { id: ID; yearId: ID; name: string; startDate: string; endDate: string }

export type CourseLevel = "k12" | "undergraduate" | "graduate" | "professional";

export interface Course {
  id: ID;
  code: string;
  name: string;
  description: string;
  termId: ID | null;
  level: CourseLevel;
  credits: number | null;
  classSize: number | null;
  meetingPattern: string;
  sessionMinutes: number;
  color: string;
  /** The master course is the teacher's reusable library of units/lessons. */
  isMaster: boolean;
  archived: boolean;
  textbook?: string;
  room?: string;
  outcomes: Outcome[];
  updatedAt: string;
}

export interface Outcome { id: ID; code: string; text: string }

export interface Unit { id: ID; courseId: ID; title: string; position: number }
export interface Chapter { id: ID; unitId: ID; title: string; position: number }
export interface Topic { id: ID; chapterId: ID; title: string; position: number }

export type LessonStatus = "draft" | "ready" | "taught";

export type ComponentKind = "intro" | "lecture" | "activity" | "assessment" | "discussion" | "break" | "homework" | "reflection";

export interface LessonComponent { id: ID; kind: ComponentKind; title: string; minutes: number }

export type BloomLevel = "remember" | "understand" | "apply" | "analyze" | "evaluate" | "create";

/** Where text came from: an accepted AI suggestion, then edited by the teacher. Absent means the teacher's own. */
export type TextOrigin = "ai" | "ai_edited";

export interface Objective { id: ID; text: string; bloom: BloomLevel; outcomeId?: ID; origin?: TextOrigin }

export interface LessonSections {
  preparation: string;
  introduction: string;
  content: string;
  activities: string;
  assessment: string;
  homework: string;
  reflection: string;
}

export interface Lesson {
  id: ID;
  courseId: ID;
  unitId: ID | null;
  chapterId: ID | null;
  title: string;
  date: string | null;
  durationMinutes: number;
  status: LessonStatus;
  objectives: Objective[];
  components: LessonComponent[];
  sections: LessonSections;
  /** Sections whose text came from an accepted AI suggestion. */
  sectionOrigins?: Partial<Record<keyof LessonSections, TextOrigin>>;
  /** Library resources the lesson uses or cites, in order. */
  resources: LessonResource[];
  updatedAt: string;
}

/** One part of a lesson template's timeline, with its share of the class time (shares add up to 1). */
export interface TemplatePart { kind: ComponentKind; title: string; share: number }

/**
 * A lesson structure: timeline parts, plus optional starter text for the lesson sections and
 * starter objectives. Starters only fill what a lesson leaves empty.
 */
export interface LessonTemplate {
  id: ID;
  name: string;
  description: string;
  parts: TemplatePart[];
  sections: Partial<LessonSections>;
  objectives: string[];
  position: number;
  updatedAt: string;
  /** Ships with the app and cannot be changed (copy it to make your own version). */
  builtIn?: boolean;
}

/** What a note or to-do can be about. */
export type LinkKind = "course" | "unit" | "lesson" | "resource" | "deadline" | "event";
export interface EntityRef { kind: LinkKind; id: ID }

export interface Note {
  id: ID;
  title: string;
  body: string;
  pinned: boolean;
  links: EntityRef[];
  createdAt: string;
  updatedAt: string;
}

export interface Todo {
  id: ID;
  text: string;
  /** YYYY-MM-DD. */
  due: string | null;
  done: boolean;
  position: number;
  links: EntityRef[];
  createdAt: string;
}

/** A resource used or cited in a lesson; `locator` says where ("p. 12", "ch. 3"). */
export interface LessonResource { resourceId: ID; locator: string }

export type ResourceKind =
  | "document" | "slides" | "spreadsheet" | "image" | "audio" | "video"
  | "article" | "book" | "chapter" | "webpage" | "link" | "other";

/** A file kept in the library store (once per content). */
export interface BlobInfo {
  sha256: string;
  sizeBytes: number;
  ext: string;
  mime: string;
  /** Text extraction for search: still to do, done, no text in this kind of file, or unreadable. */
  textStatus: "pending" | "done" | "none" | "failed";
}

/** A person in a citation (CSL-JSON). Organisations use `literal`. */
export interface CslName { family?: string; given?: string; literal?: string; suffix?: string; "non-dropping-particle"?: string; "dropping-particle"?: string }
export interface CslDate { "date-parts"?: Array<Array<number | string>>; literal?: string; raw?: string }

/** Citation metadata as a CSL-JSON item (the format reference managers exchange). */
export interface Citation {
  type?: string;
  title?: string;
  author?: CslName[];
  editor?: CslName[];
  issued?: CslDate;
  accessed?: CslDate;
  "container-title"?: string;
  volume?: string | number;
  issue?: string | number;
  page?: string;
  edition?: string | number;
  publisher?: string;
  "publisher-place"?: string;
  DOI?: string;
  URL?: string;
  ISBN?: string;
  [field: string]: unknown;
}

export interface Resource {
  id: ID;
  title: string;
  kind: ResourceKind;
  courseId: ID | null;
  blob: BlobInfo | null;
  originalName: string | null;
  url: string | null;
  doi: string | null;
  citation: Citation | null;
  notes: string;
  tags: string[];
  collectionIds: ID[];
  createdAt: string;
  updatedAt: string;
}

export interface Collection { id: ID; name: string; position: number }

export type EventKind = "class" | "lab" | "office-hours" | "meeting" | "journal-club" | "exam" | "other";

/**
 * A dated calendar event, optionally repeating. Dates are `YYYY-MM-DD` and times `HH:MM` in local
 * wall time; an all-day event has no times. A moved or changed occurrence of a repeating event is
 * its own event with `seriesId` and `recurrenceDate`, and the series lists that date in `exdates`.
 */
export interface CalendarEvent {
  id: ID;
  courseId: ID | null;
  title: string;
  kind: EventKind;
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  /** RFC 5545 RRULE value, e.g. `FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20261218`; null = happens once. */
  rrule: string | null;
  exdates: string[];
  /** Repeating events skip holidays, breaks and no-class days. */
  skipHolidays: boolean;
  location: string;
  notes: string;
  seriesId: ID | null;
  recurrenceDate: string | null;
  /** UID it was imported with, so importing the same file again adds nothing. */
  icsUid: string | null;
  updatedAt: string;
}

export type HolidayKind = "holiday" | "break" | "no-classes";
export interface Holiday { id: ID; title: string; startDate: string; endDate: string; kind: HolidayKind; icsUid: string | null }

export type DeadlineKind = "exam" | "assignment" | "grading" | "presentation" | "other";
export interface Deadline { id: ID; courseId: ID | null; title: string; kind: DeadlineKind; due: string; done: boolean }

export interface RecentDocument { id: ID; title: string; kind: "docx" | "pptx" | "pdf" | "xlsx" | "note"; courseId: ID | null; openedAt: string }

export interface AppNotification { id: ID; title: string; body: string; at: string; read: boolean; tone: "info" | "warning" | "success" }

/** Grade-sheet preview rows. Student names are pseudonymous sample data. */
export interface GradeRow { id: ID; courseId: ID; student: string; scores: Record<string, number | null> }
export interface GradeCategory { id: ID; courseId: ID; name: string; weight: number }
