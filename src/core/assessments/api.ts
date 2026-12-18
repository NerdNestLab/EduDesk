import { invoke } from "@tauri-apps/api/core";

/**
 * Typed wrappers around the Assessments commands (src-tauri/src/assessments/commands.rs).
 * The question bank, rubrics and assessments are read when the module's screens open, not with
 * the workspace snapshot; every save goes straight to the database and is checked there.
 */

export type QuestionKind = "single" | "multiple" | "true_false" | "short" | "numeric" | "matching" | "essay";
export type Difficulty = "easy" | "medium" | "hard";
export type Bloom = "" | "remember" | "understand" | "apply" | "analyze" | "evaluate" | "create";
export type QuestionOrigin = "manual" | "ai" | "ai_edited" | "imported";
export type AssessmentKind = "quiz" | "test" | "exam" | "assignment" | "project" | "other";

export interface Choice {
  id: string;
  text: string;
  correct: boolean;
  /** Stays in place when options are shuffled ("None of the above"). */
  fixed: boolean;
}

export interface Pair { left: string; right: string }

/** The kind-specific parts. Rust empties the fields a kind does not use. */
export interface QuestionBody {
  options: Choice[];
  answer: boolean | null;
  answers: string[];
  caseSensitive: boolean;
  value: number | null;
  tolerance: number;
  unit: string;
  pairs: Pair[];
  lines: number;
  guidance: string;
}

export interface Question {
  id: string;
  /** null = shared by every course. */
  courseId: string | null;
  kind: QuestionKind;
  stem: string;
  body: QuestionBody;
  explanation: string;
  points: number;
  difficulty: Difficulty;
  bloom: Bloom;
  lessonId: string | null;
  rubricId: string | null;
  source: string;
  origin: QuestionOrigin;
  tags: string[];
  outcomeIds: string[];
  /** Read only. */
  usedIn: number;
  updatedAt: string;
}

export interface Level { id: string; label: string; points: number }

export interface Criterion {
  id: string;
  title: string;
  description: string;
  weight: number;
  outcomeId: string | null;
  /** One per level, in the levels' order. */
  descriptors: string[];
}

export interface Rubric {
  id: string;
  courseId: string | null;
  title: string;
  description: string;
  origin: "manual" | "template" | "ai" | "ai_edited";
  levels: Level[];
  criteria: Criterion[];
  /** Read only. */
  maxPoints: number;
  usedIn: number;
  updatedAt: string;
}

export interface Pool {
  count: number;
  tags: string[];
  kinds: QuestionKind[];
  difficulties: Difficulty[];
  includeShared: boolean;
}

export interface Item {
  id: string;
  kind: "question" | "pool" | "section";
  questionId: string | null;
  title: string;
  body: string;
  pool: Pool;
  /** Overrides the question's points (for a pool: per question drawn). */
  points: number | null;
}

export interface VersionInfo {
  id: string;
  label: string;
  createdAt: string;
  questions: number;
  totalPoints: number;
  /** The assessment or one of the paper's questions changed after the version was made. */
  stale: boolean;
}

export interface Assessment {
  id: string;
  courseId: string;
  title: string;
  kind: AssessmentKind;
  instructions: string;
  dueOn: string | null;
  durationMinutes: number | null;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  rubricId: string | null;
  items: Item[];
  /** Read only. */
  versions: VersionInfo[];
  updatedAt: string;
}

export interface PaperQuestion {
  number: number;
  questionId: string;
  questionUpdatedAt: string;
  kind: QuestionKind;
  stem: string;
  points: number;
  options: string[];
  left: string[];
  right: string[];
  lines: number;
  unit: string;
  /** "B", "A, C", "True", "1 C, 2 A", "4 ± 0.5 mol". */
  key: string;
  guidance: string;
  explanation: string;
  rubricId: string | null;
}

export interface PaperSection { title: string; body: string; questions: PaperQuestion[] }

export interface Paper {
  label: string;
  title: string;
  kind: AssessmentKind;
  instructions: string;
  durationMinutes: number | null;
  sections: PaperSection[];
  questionCount: number;
  totalPoints: number;
}

export interface Version {
  id: string;
  assessmentId: string;
  label: string;
  createdAt: string;
  stale: boolean;
  paper: Paper;
}

export interface Bank {
  questions: Question[];
  rubrics: Rubric[];
  assessments: Assessment[];
}

export const assessmentsApi = {
  bank: () => invoke<Bank>("assessments_bank"),
  saveQuestion: (question: Question) => invoke<Question>("question_save", { question }),
  importQuestions: (courseId: string | null, origin: "imported" | "ai", questions: Question[]) =>
    invoke<string[]>("questions_import", { courseId, origin, questions }),
  saveRubric: (rubric: Rubric) => invoke<Rubric>("rubric_save", { rubric }),
  saveAssessment: (assessment: Assessment) => invoke<Assessment>("assessment_save", { assessment }),
  makeVersions: (assessmentId: string, count: number, replace: boolean) =>
    invoke<Assessment>("assessment_versions_make", { assessmentId, count, replace }),
  version: (id: string) => invoke<Version>("assessment_version", { id }),
  deleteVersion: (id: string) => invoke<void>("assessment_version_delete", { id }),
  addSamples: () => invoke<number>("assessments_add_samples"),
};
