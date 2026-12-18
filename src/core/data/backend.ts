import { invoke, isTauri } from "@tauri-apps/api/core";
import type {
  AcademicYear, CalendarEvent, Chapter, Course, Deadline, Holiday, Lesson, Term, Unit,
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
  | { op: "upsertHoliday"; holiday: Holiday };

export type TrashKind = "course" | "unit" | "chapter" | "lesson" | "deadline" | "event" | "holiday";

export interface TrashItem {
  kind: TrashKind;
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
  kind: "auto" | "on_exit" | "manual" | "pre_migration" | "pre_restore" | "pre_delete";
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

/** Error shape returned by every command. */
export interface BackendError { code: string; message: string }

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
  trash: (kind: TrashKind, id: string) => invoke<void>("trash_move", { kind, id }),
  trashList: () => invoke<TrashItem[]>("trash_list"),
  trashRestore: (kind: TrashKind, id: string) => invoke<void>("trash_restore", { kind, id }),
  trashDelete: (kind: TrashKind, id: string) => invoke<void>("trash_delete", { kind, id }),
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
  openFolder: (which: "data" | "backups" | "logs") => invoke<void>("open_folder", { which }),
  /** Ask for a file to read; null when the user cancels. */
  openTextFile: (filterName: string, extension: string) =>
    invoke<{ name: string; contents: string } | null>("file_open_text", { filterName, extension }),
  /** Ask where to save, then write; returns the file name, or null when the user cancels. */
  saveTextFile: (defaultName: string, filterName: string, extension: string, contents: string) =>
    invoke<string | null>("file_save_text", { defaultName, filterName, extension, contents }),
};
