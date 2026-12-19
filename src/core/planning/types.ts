/** TypeScript mirrors of src-tauri/src/planning/mod.rs (camelCase, as serde sends them). */

export interface FrameworkMeta {
  id: string;
  name: string;
  description: string;
  isSample: boolean;
  standardCount: number;
  updatedAt: string;
}

export interface Standard {
  /** Empty for a new standard. */
  id: string;
  code: string;
  text: string;
  grouping: string;
  /** Course outcomes linked to it (read only). */
  links: number;
}

export interface FrameworkFull extends FrameworkMeta { standards: Standard[] }

export interface FrameworkInput { name: string; description: string; standards: Array<Omit<Standard, "links">> }

export interface OutcomeLink { outcomeId: string; standardId: string }

export interface AssessmentRef { id: string; title: string }

export interface OutcomeAssessed { outcomeId: string; questions: number; assessments: AssessmentRef[] }

/** A standard with its framework, as the coverage matrix shows it. */
export interface StandardInfo { id: string; code: string; text: string; grouping: string; frameworkId: string; frameworkName: string }
