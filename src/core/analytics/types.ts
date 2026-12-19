/** Mirrors src-tauri/src/analytics/mod.rs. Counts and averages only: never a student. */

export interface LetterCount { label: string; count: number }
export interface CategoryAverage { name: string; weight: number; average: number | null }

export interface GradeStats {
  students: number;
  graded: number;
  average: number | null;
  median: number | null;
  letters: LetterCount[];
  belowPassing: number;
  categories: CategoryAverage[];
  columns: number;
  columnsGraded: number;
  missing: number;
}

export interface WeekRate { week: string; sessions: number; rate: number | null }

export interface AttendanceStats {
  sessions: number;
  present: number;
  late: number;
  absent: number;
  excused: number;
  rate: number | null;
  weeks: WeekRate[];
  studentsBelow: number;
}

export interface CourseStats {
  courseId: string;
  /** null while EduDesk is locked. */
  enrolled: number | null;
  grades: GradeStats | null;
  attendance: AttendanceStats | null;
  assessments: number;
  questions: number;
  outcomesAssessed: number;
  documents: number;
  conceptMaps: number;
  adaptations: number;
}

export interface SavedReport {
  id: string;
  title: string;
  config: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

/** One sheet of an Excel export: text, numbers or empty cells. */
export interface SheetIn { name: string; rows: Array<Array<string | number | null>>; widths?: number[] }
