import { invoke } from "@tauri-apps/api/core";

/**
 * Typed wrappers around the student commands (src-tauri/src/students/commands.rs).
 * Student records are never part of the workspace snapshot, the crash journal or the search
 * index: screens ask for them here, and Rust refuses while the privacy lock is closed.
 */

export type StudentStatus = "active" | "left";
export type AttendanceStatus = "present" | "absent" | "late" | "excused";
export type ParticipationKind = "contribution" | "question" | "helped" | "presented" | "other";

export interface Enrollment {
  courseId: string;
  enrolledOn: string | null;
  leftOn: string | null;
}

export interface Student {
  id: string;
  givenName: string;
  familyName: string;
  preferredName: string;
  pronouns: string;
  studentNumber: string;
  email: string;
  guardianName: string;
  guardianContact: string;
  notes: string;
  /** Accommodations; sensitive, never exported unless chosen. */
  supportNotes: string;
  status: StudentStatus;
  leftOn: string | null;
  enrollments: Enrollment[];
  isSample: boolean;
  updatedAt: string;
}

export interface Group {
  id: string;
  courseId: string;
  setName: string;
  name: string;
  position: number;
  members: string[];
}

export interface AttendanceRecord {
  studentId: string;
  status: AttendanceStatus;
  minutesLate: number | null;
  note: string;
}

export interface AttendanceSession {
  id: string;
  courseId: string;
  date: string;
  title: string;
  records: AttendanceRecord[];
}

export interface Counts { present: number; absent: number; late: number; excused: number }
export interface SessionSummary { id: string; date: string; title: string; counts: Counts }
export interface StudentAttendance { studentId: string; counts: Counts }

export interface Participation {
  id: string;
  studentId: string;
  courseId: string;
  date: string;
  kind: ParticipationKind;
  points: number;
  note: string;
  createdAt: string;
}

export interface StudentInput {
  givenName: string;
  familyName: string;
  preferredName: string;
  pronouns: string;
  studentNumber: string;
  email: string;
  guardianName: string;
  guardianContact: string;
  notes: string;
}

export interface RowOutcome {
  index: number;
  action: "add" | "match" | "skip";
  studentId: string | null;
  name: string;
  reason: string | null;
}

export interface ImportReport { rows: RowOutcome[]; added: number; matched: number; enrolled: number }

export interface EraseReport { students: number; records: number; backupsCleaned: number; backupsFailed: string[] }

export interface Mention { kind: "lesson" | "note" | "todo" | "ai_suggestion"; id: string; title: string }

export interface Spreadsheet { name: string; text: string | null; sheets: Array<{ name: string; rows: string[][] }> }

export interface LockStatus { enabled: boolean; locked: boolean; idleMinutes: number }

export const studentsApi = {
  list: () => invoke<Student[]>("students_list"),
  save: (student: Student) => invoke<Student>("student_save", { student }),
  enroll: (courseId: string, studentIds: string[], on?: string | null) =>
    invoke<number>("students_enroll", { courseId, studentIds, on: on ?? null }),
  unenroll: (courseId: string, studentIds: string[], on: string) =>
    invoke<number>("students_unenroll", { courseId, studentIds, on }),
  import: (courseId: string | null, rows: StudentInput[], dryRun: boolean) =>
    invoke<ImportReport>("students_import", { courseId, rows, dryRun }),
  erase: (ids: string[], alsoBackups: boolean) => invoke<EraseReport>("students_erase", { ids, alsoBackups }),
  mentions: (id: string) => invoke<Mention[]>("student_mentions", { id }),
  addSamples: () => invoke<number>("students_add_samples"),
  groups: (courseId: string) => invoke<Group[]>("groups_list", { courseId }),
  saveGroupSet: (courseId: string, setName: string, groups: Group[]) =>
    invoke<Group[]>("groups_save_set", { courseId, setName, groups }),
  sessions: (courseId: string) => invoke<SessionSummary[]>("attendance_sessions", { courseId }),
  session: (id: string) => invoke<AttendanceSession>("attendance_get", { id }),
  saveSession: (session: AttendanceSession) => invoke<AttendanceSession>("attendance_save", { session }),
  deleteSession: (id: string) => invoke<void>("attendance_delete", { id }),
  attendanceSummary: (courseId: string) => invoke<StudentAttendance[]>("attendance_summary", { courseId }),
  participation: (courseId: string) => invoke<Participation[]>("participation_list", { courseId }),
  addParticipation: (entry: Participation) => invoke<Participation>("participation_add", { entry }),
  deleteParticipation: (id: string) => invoke<void>("participation_delete", { id }),
  /** Ask for a class list file and read it; null when cancelled. */
  openSpreadsheet: () => invoke<Spreadsheet | null>("spreadsheet_open"),
};

export const lockApi = {
  status: () => invoke<LockStatus>("lock_status"),
  /** Turn on or change the passphrase; returns the recovery code (shown once). */
  enable: (passphrase: string, idleMinutes: number) => invoke<string>("lock_enable", { passphrase, idleMinutes }),
  disable: () => invoke<void>("lock_disable"),
  setIdle: (idleMinutes: number) => invoke<void>("lock_set_idle", { idleMinutes }),
  now: () => invoke<LockStatus>("lock_now"),
  unlock: (secret: string) => invoke<boolean>("lock_unlock", { secret }),
};

/** "Mari López" — preferred first name when there is one. */
export function studentName(s: Pick<Student, "givenName" | "familyName" | "preferredName">): string {
  return [s.preferredName.trim() || s.givenName.trim(), s.familyName.trim()].filter(Boolean).join(" ");
}

/** "López, Mari" for sorted lists. */
export function sortName(s: Pick<Student, "givenName" | "familyName" | "preferredName">): string {
  const given = s.preferredName.trim() || s.givenName.trim();
  return s.familyName.trim() ? `${s.familyName.trim()}, ${given}` : given;
}

export function initials(s: Pick<Student, "givenName" | "familyName" | "preferredName">): string {
  const given = s.preferredName.trim() || s.givenName.trim();
  return `${given.charAt(0)}${s.familyName.trim().charAt(0)}`.toUpperCase();
}

export function emptyStudent(id: string): Student {
  return {
    id, givenName: "", familyName: "", preferredName: "", pronouns: "", studentNumber: "", email: "",
    guardianName: "", guardianContact: "", notes: "", supportNotes: "", status: "active", leftOn: null,
    enrollments: [], isSample: false, updatedAt: "",
  };
}

/** Students currently in a course (enrolled and not left it). */
export function inCourse(students: Student[], courseId: string): Student[] {
  return students.filter((s) => s.enrollments.some((e) => e.courseId === courseId && !e.leftOn));
}
