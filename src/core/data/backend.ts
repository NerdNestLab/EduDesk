import type { ExportDocument, ExportFormat } from "@/core/export/document";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type {
  AcademicYear, CalendarEvent, Chapter, Citation, Collection, Course, Deadline, Holiday, Lesson, LessonTemplate, Note,
  Resource, Term, Todo, Unit,
} from "./types";
import type { FavoriteItem, RecentItem } from "@/core/state/ui";

/**
 * Typed wrappers around the Rust commands (src-tauri/src/commands.rs).
 * In the desktop app all data lives in SQLite; in a plain browser tab (vite dev) the
 * interface runs on the in-memory preview workspace and nothing here is called.
 */
export const isDesktop = isTauri();

export interface WorkspaceData {
  years: AcademicYear[];
  terms: Term[];
  courses: Course[];
  units: Unit[];
  chapters: Chapter[];
  lessons: Lesson[];
  events: CalendarEvent[];
  holidays: Holiday[];
  deadlines: Deadline[];
  resources: Resource[];
  collections: Collection[];
  /** The teacher's own lesson templates (built-in ones are app constants). */
  templates: LessonTemplate[];
  notes: Note[];
  todos: Todo[];
}

export interface ModuleStateDto { id: string; enabled: boolean; position: number }

export interface Snapshot extends WorkspaceData {
  settings: Record<string, unknown>;
  modules: ModuleStateDto[];
  favorites: FavoriteItem[];
  recent: RecentItem[];
  initialized: boolean;
  hasSampleData: boolean;
  /** Unsaved changes a crash interrupted (see persist.ts). */
  drafts: Draft[];
  health: Health;
}

export interface Draft { key: string; label: string; payload: Op; updatedAt?: string }

export interface Health {
  /** Set when the database failed its integrity check: reading works, saving is refused. */
  readOnlyReason: string | null;
  /** The previous session ended without a normal shutdown. */
  uncleanShutdown: boolean;
}

export type Op =
  | { op: "upsertYear"; year: AcademicYear }
  | { op: "upsertTerm"; term: Term }
  | { op: "upsertCourse"; course: Course }
  | { op: "upsertUnit"; unit: Unit }
  | { op: "upsertChapter"; chapter: Chapter }
  | { op: "upsertLesson"; lesson: Lesson }
  | { op: "upsertDeadline"; deadline: Deadline }
  | { op: "upsertEvent"; event: CalendarEvent }
  | { op: "upsertHoliday"; holiday: Holiday }
  | { op: "upsertResource"; resource: Resource }
  | { op: "upsertCollection"; collection: Collection }
  /** Removes the collection only; its resources stay in the library. */
  | { op: "deleteCollection"; id: string }
  | { op: "upsertTemplate"; template: LessonTemplate }
  /** Lessons made from it keep their timeline and text. */
  | { op: "deleteTemplate"; id: string }
  | { op: "upsertNote"; note: Note }
  | { op: "upsertTodo"; todo: Todo }
  | { op: "deleteTodo"; id: string };

export type TrashKind = "course" | "unit" | "chapter" | "lesson" | "deadline" | "event" | "holiday" | "resource" | "note";
/** Items read on demand by their own module (Assessments), not part of the workspace snapshot. */
export type ModuleTrashKind = "question" | "assessment" | "rubric" | "document" | "framework" | "adaptation" | "concept_map" | "substitute_packet" | "portfolio_entry";

export interface TrashItem {
  kind: TrashKind | ModuleTrashKind;
  id: string;
  title: string;
  /** The course it belongs to (units, chapters, lessons, deadlines). */
  course: string | null;
  color: string | null;
  /** Units, chapters and lessons trashed together with it. */
  contains: number;
  deletedAt: string;
}

/** Kinds the full-text index covers (calendar entries are found in the Calendar instead). */
export type SearchKind = Exclude<TrashKind, "event" | "holiday">;

export interface SearchHit {
  kind: SearchKind;
  id: string;
  courseId: string | null;
  title: string;
  /** Matching text; matches are wrapped in \u0002 … \u0003. */
  snippet: string;
}

export interface BackupInfo {
  file: string;
  kind: "auto" | "on_exit" | "manual" | "pre_migration" | "pre_restore" | "pre_delete" | "archive";
  createdAt: string;
  appVersion: string;
  schemaVersion: number;
  sizeBytes: number;
  sha256: string;
  note: string | null;
  pinned: boolean;
  courses: number;
  lessons: number;
}

/** A checked `.edudesk-backup` archive, ready to restore. */
export interface ArchiveInfo {
  name: string;
  createdAt: string;
  appVersion: string;
  schemaVersion: number;
  courses: number;
  lessons: number;
  resources: number;
  files: number;
  totalBytes: number;
}

export interface DataInfo {
  appVersion: string;
  schemaVersion: number;
  dataDir: string;
  dbPath: string;
  backupsDir: string;
  dbSizeBytes: number;
  courses: number;
  lessons: number;
  logsDir: string;
  os: string;
  arch: string;
  sqliteVersion: string;
  createdWithVersion: string | null;
  trashItems: number;
  readOnlyReason: string | null;
}

export interface ImportOptions { courseId: string | null; collectionId: string | null; tags: string[] }
export interface ImportProgress { done: number; total: number; name: string }
export interface LibraryImport {
  added: Resource[];
  duplicates: Array<{ name: string; resourceId: string; title: string; inTrash: boolean }>;
  failed: Array<{ name: string; reason: string }>;
  cancelled: boolean;
  overLimit: number;
}
export interface LibraryInfo { filesDir: string; pathSeparator: string; importing: boolean; indexing: boolean }
export interface CitationLookup { citation: Citation; doi: string | null; url: string | null; source: "doi" | "page" }

/** Error shape returned by every command. */
export interface BackendError { code: string; message: string }

export function errorCode(e: unknown): string | null {
  return e && typeof e === "object" && "code" in e ? String((e as BackendError).code) : null;
}

export function errorMessage(e: unknown): string {
  if (e && typeof e === "object" && "message" in e) return String((e as BackendError).message);
  return String(e);
}

export const api = {
  load: () => invoke<Snapshot>("workspace_load"),
  apply: (ops: Op[]) => invoke<void>("workspace_apply", { ops }),
  importData: (data: WorkspaceData, sample: boolean) =>
    invoke<{ courses: number; lessons: number; skipped: number }>("workspace_import", { data, sample }),
  markInitialized: () => invoke<void>("workspace_mark_initialized"),
  removeSample: () => invoke<number>("sample_remove"),
  trash: (kind: TrashKind | ModuleTrashKind, id: string) => invoke<void>("trash_move", { kind, id }),
  trashList: () => invoke<TrashItem[]>("trash_list"),
  trashRestore: (kind: TrashItem["kind"], id: string) => invoke<void>("trash_restore", { kind, id }),
  trashDelete: (kind: TrashItem["kind"], id: string) => invoke<void>("trash_delete", { kind, id }),
  trashEmpty: () => invoke<number>("trash_empty"),
  search: (query: string, limit?: number) => invoke<SearchHit[]>("search_content", { query, limit: limit ?? null }),
  saveDrafts: (drafts: Draft[]) => invoke<void>("drafts_save", { drafts }),
  clearDrafts: () => invoke<number>("drafts_clear"),
  setSetting: (key: string, value: unknown) => invoke<void>("settings_set", { key, value }),
  saveModules: (modules: ModuleStateDto[]) => invoke<void>("modules_save", { modules }),
  saveNav: (favorites: FavoriteItem[], recent: RecentItem[]) => invoke<void>("nav_save", { favorites, recent }),
  dataInfo: () => invoke<DataInfo>("data_info"),
  backups: () => invoke<BackupInfo[]>("backup_list"),
  backupNow: (note?: string) => invoke<BackupInfo>("backup_create", { note: note ?? null }),
  pinBackup: (file: string, pinned: boolean) => invoke<BackupInfo>("backup_set_pinned", { file, pinned }),
  deleteBackup: (file: string) => invoke<void>("backup_delete", { file }),
  restoreBackup: (file: string) => invoke<BackupInfo>("backup_restore", { file }),
  /** Save everything (database and library files) as one archive; null when cancelled. */
  createArchive: () => invoke<{ name: string; path: string } | null>("archive_create"),
  /** Ask for an archive and check all of it; null when cancelled. */
  inspectArchive: () => invoke<ArchiveInfo | null>("archive_inspect"),
  /** Replace the workspace with the archive just inspected (a safety backup is taken first). */
  restoreArchive: () => invoke<BackupInfo>("archive_restore"),
  openFolder: (which: "data" | "backups" | "logs") => invoke<void>("open_folder", { which }),
  /** Ask for a file to read; null when the user cancels. */
  openTextFile: (filterName: string, extension: string) =>
    invoke<{ name: string; contents: string } | null>("file_open_text", { filterName, extension }),
  /**
   * Ask where to save, then write; returns the file name, or null when the user cancels.
   * `hideStudents` replaces student names, numbers and e-mails with "[student]" first.
   */
  saveTextFile: (defaultName: string, filterName: string, extension: string, contents: string, hideStudents = false) =>
    invoke<string | null>("file_save_text", { defaultName, filterName, extension, contents, hideStudents }),
  /** Render a document as Word or PDF and ask where to save it; `null` when cancelled. */
  exportDocument: (document: ExportDocument, format: ExportFormat, defaultName: string, hideStudents = false) =>
    invoke<{ name: string; path: string } | null>("export_document", { document, format, defaultName, hideStudents }),
  /** Open a file exported in this session with its usual program. */
  openExported: (path: string) => invoke<void>("export_open", { path }),
  libraryInfo: () => invoke<LibraryInfo>("library_info"),
  /** Ask for files or a folder and add them; progress comes as `library://import-progress` events. Null when cancelled. */
  importResources: (mode: "files" | "folder", options: ImportOptions) =>
    invoke<LibraryImport | null>("resources_import", { mode, options }),
  cancelImport: () => invoke<void>("resources_import_cancel"),
  /** Open a read-only copy of the resource's file in the default app. */
  openResource: (id: string) => invoke<void>("resource_open", { id }),
  resourceText: (id: string) => invoke<string | null>("resource_text", { id }),
  lookupCitation: (input: string) => invoke<CitationLookup>("citation_lookup", { input }),
  /** Open a web address in the default browser (http and https only). */
  openUrl: (url: string) => invoke<void>("open_url", { url }),
};
