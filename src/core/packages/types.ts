/** Mirrors src-tauri/src/packages/mod.rs. */

/** What goes into a package besides the course plan. */
export interface PackageOptions {
  library: boolean;
  assessments: boolean;
  documents: boolean;
  conceptMaps: boolean;
  adaptations: boolean;
  standards: boolean;
  gradebook: boolean;
  datesAndNotes: boolean;
}

/** Rows per table. */
export type Counts = Record<string, number>;

export interface ExportSummary { counts: Counts; files: number; fileBytes: number }

export interface PackageSource { courseId: string; code: string; name: string; isMaster: boolean }

export interface PreviousImport {
  importId: string;
  courseId: string;
  courseName: string;
  importedAt: string;
  /** Lessons, units and chapters changed here since that import. */
  changedSince: number;
}

export interface PackagePreview {
  fileName: string;
  packageId: string;
  title: string;
  createdAt: string;
  appVersion: string;
  source: PackageSource;
  options: PackageOptions;
  counts: Counts;
  files: number;
  totalBytes: number;
  filesPresent: number;
  libraryMatches: number;
  frameworksMatching: string[];
  sharedQuestions: number;
  previous: PreviousImport[];
  originalHere: string | null;
  samePackageImportedAt: string | null;
}

export interface ImportChoices {
  termId: string | null;
  name: string | null;
  replaceImportId: string | null;
  reuseLibrary: boolean;
  reuseFrameworks: boolean;
}

export interface Imported {
  courseId: string;
  courseName: string;
  counts: Counts;
  libraryReused: number;
  filesAdded: number;
  replacedCourseId: string | null;
}

export interface ImportRecord {
  id: string;
  title: string;
  fileName: string;
  courseId: string | null;
  coursePresent: boolean;
  replacedCourseId: string | null;
  importedAt: string;
}
