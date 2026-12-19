/** Mirrors src-tauri/src/portfolio/mod.rs (camelCase over the wire). */

export type EntryKind = "teaching" | "development" | "service" | "award" | "publication" | "reflection" | "other";
export type EvidenceKind = "course" | "lesson" | "resource" | "document" | "concept_map" | "assessment";

export interface Profile { name: string; role: string; institution: string; statement: string }
export interface ProfileRecord extends Profile { updatedAt: string }

export interface EvidenceRef { kind: EvidenceKind; id: string }
export interface Evidence extends EvidenceRef {
  title: string;
  course: string | null;
  /** False while the item is in the Trash. */
  available: boolean;
}

export interface Entry {
  id: string;
  kind: EntryKind;
  title: string;
  startDate: string | null;
  endDate: string | null;
  organisation: string;
  hours: number | null;
  description: string;
  evidence: Evidence[];
  revision: number;
  isSample: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface EntryInput {
  kind: EntryKind;
  title: string;
  startDate: string | null;
  endDate: string | null;
  organisation: string;
  hours: number | null;
  description: string;
  evidence: EvidenceRef[];
}

export interface CourseRecord {
  courseId: string;
  code: string;
  name: string;
  level: string;
  term: string | null;
  lessonsPlanned: number;
  lessonsTaught: number;
  assessments: number;
  adaptations: number;
  conceptMaps: number;
  documents: number;
  /** Enrolled students; null while student records are locked or none are recorded. */
  students: number | null;
}

export interface TeachingRecord {
  from: string;
  to: string;
  courses: CourseRecord[];
  strategies: Array<{ strategy: string; lessons: number }>;
  developmentHours: number;
  studentsCounted: boolean;
}
