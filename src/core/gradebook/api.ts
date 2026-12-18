import { invoke } from "@tauri-apps/api/core";
import type { Rubric } from "@/core/assessments/api";

/**
 * Typed wrappers around the gradebook commands (src-tauri/src/gradebook/commands.rs).
 * Grades are student records: Rust refuses every command while the privacy lock is closed, and
 * nothing here goes through the workspace snapshot, the crash journal or the write-behind queue.
 * Final grades are worked out in Rust only (gradebook/compute.rs); the window shows its results.
 */

export interface Band { label: string; min: number }

export interface GradeSettings { scale: Band[]; decimals: number }

export interface GradeCategory {
  id: string;
  name: string;
  weight: number;
  dropLowest: number;
  color: string;
  position: number;
}

export interface GradeColumn {
  id: string;
  courseId: string;
  categoryId: string | null;
  assessmentId: string | null;
  rubricId: string | null;
  title: string;
  shortTitle: string;
  maxPoints: number;
  dueOn: string | null;
  /** Shown but left out of every average (practice). */
  counts: boolean;
  /** Adds its points without adding to the total. */
  extraCredit: boolean;
  position: number;
}

export type ScoreStatus = "" | "missing" | "excused";

export interface Score {
  columnId: string;
  studentId: string;
  points: number | null;
  status: ScoreStatus;
  late: boolean;
  comment: string;
  /** Rubric columns: criterion id → level id. */
  rubric: Record<string, string>;
}

/** Names and numbers only: the grade sheet never carries contact details or notes. */
export interface RosterEntry {
  id: string;
  givenName: string;
  familyName: string;
  preferredName: string;
  studentNumber: string;
  leftOn: string | null;
  isSample: boolean;
}

export interface CategoryResult {
  categoryId: string;
  percent: number | null;
  earned: number;
  possible: number;
  dropped: string[];
}

export interface StudentResult {
  studentId: string;
  /** Unrounded. */
  percent: number | null;
  /** Rounded to the course's decimals: what is shown and exported. */
  rounded: number | null;
  letter: string | null;
  categories: CategoryResult[];
  graded: number;
  missing: number;
  excused: number;
}

export interface Gradebook {
  courseId: string;
  settings: GradeSettings;
  categories: GradeCategory[];
  columns: GradeColumn[];
  students: RosterEntry[];
  scores: Score[];
  results: StudentResult[];
  rubrics: Rubric[];
}

export interface Saved { scores: Score[]; results: StudentResult[] }

export interface CourseAverage { courseId: string; average: number; students: number }

export type Identify = "names" | "names_numbers" | "numbers" | "anonymous";

export interface ExportOptions { identify: Identify; includeLeft: boolean; includeComments: boolean }

export const DEFAULT_SCALE: Band[] = [
  { label: "A", min: 90 }, { label: "B", min: 80 }, { label: "C", min: 70 }, { label: "D", min: 60 }, { label: "F", min: 0 },
];

export const SCALE_PRESETS: Array<{ id: string; label: string; scale: Band[] }> = [
  { id: "af", label: "A–F", scale: DEFAULT_SCALE },
  {
    id: "pm", label: "A–F with + and −",
    scale: [
      { label: "A", min: 93 }, { label: "A−", min: 90 }, { label: "B+", min: 87 }, { label: "B", min: 83 }, { label: "B−", min: 80 },
      { label: "C+", min: 77 }, { label: "C", min: 73 }, { label: "C−", min: 70 }, { label: "D", min: 60 }, { label: "F", min: 0 },
    ],
  },
  { id: "pf", label: "Pass / Fail", scale: [{ label: "Pass", min: 50 }, { label: "Fail", min: 0 }] },
];

export function blankColumn(courseId: string): GradeColumn {
  return {
    id: "", courseId, categoryId: null, assessmentId: null, rubricId: null, title: "", shortTitle: "",
    maxPoints: 10, dueOn: null, counts: true, extraCredit: false, position: 0,
  };
}

export const gradebookApi = {
  get: (courseId: string) => invoke<Gradebook>("gradebook_get", { courseId }),
  saveSetup: (courseId: string, settings: GradeSettings, categories: GradeCategory[]) =>
    invoke<Gradebook>("gradebook_save_setup", { courseId, settings, categories }),
  saveColumn: (column: GradeColumn) => invoke<Gradebook>("gradebook_save_column", { column }),
  deleteColumn: (id: string) => invoke<Gradebook>("gradebook_delete_column", { id }),
  moveColumn: (id: string, to: number) => invoke<Gradebook>("gradebook_move_column", { id, to }),
  saveScores: (courseId: string, scores: Score[]) => invoke<Saved>("gradebook_save_scores", { courseId, scores }),
  addSample: (courseId: string) => invoke<Gradebook>("gradebook_add_sample", { courseId }),
  averages: () => invoke<CourseAverage[]>("gradebook_averages"),
  /** Asks where to save; `null` when cancelled. */
  exportGrades: (courseId: string, format: "csv" | "xlsx", options: ExportOptions) =>
    invoke<string | null>("gradebook_export", { courseId, format, options }),
};
