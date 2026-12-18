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

export interface Objective { id: ID; text: string; bloom: BloomLevel; outcomeId?: ID }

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
  updatedAt: string;
}

export type EventKind = "class" | "lab" | "office-hours" | "meeting" | "journal-club";
export interface ScheduleEvent { id: ID; courseId: ID | null; title: string; kind: EventKind; day: number; start: string; end: string; room?: string; lessonId?: ID }

export type DeadlineKind = "exam" | "assignment" | "grading" | "presentation";
export interface Deadline { id: ID; courseId: ID; title: string; kind: DeadlineKind; due: string; done: boolean }

export interface RecentDocument { id: ID; title: string; kind: "docx" | "pptx" | "pdf" | "xlsx" | "note"; courseId: ID | null; openedAt: string }

export interface AppNotification { id: ID; title: string; body: string; at: string; read: boolean; tone: "info" | "warning" | "success" }

/** Grade-sheet preview rows. Student names are pseudonymous sample data. */
export interface GradeRow { id: ID; courseId: ID; student: string; scores: Record<string, number | null> }
export interface GradeCategory { id: ID; courseId: ID; name: string; weight: number }
