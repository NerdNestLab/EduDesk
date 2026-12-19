import { invoke } from "@tauri-apps/api/core";
import { isDesktop } from "@/core/data/backend";
import type { CourseStats, SavedReport, SheetIn } from "./types";

interface Exported { name: string; path: string }

/** Typed wrappers around src-tauri/src/analytics/commands.rs. */
const desktop = {
  /** Grades, attendance and class sizes are null while EduDesk is locked. */
  courseStats: (courseIds: string[], from: string, to: string) => invoke<CourseStats[]>("analytics_course_stats", { courseIds, from, to }),
  reports: () => invoke<SavedReport[]>("analytics_reports_list"),
  saveReport: (report: Pick<SavedReport, "title" | "config"> & Partial<SavedReport>) =>
    invoke<SavedReport>("analytics_report_save", { report: { id: "", createdAt: "", updatedAt: "", ...report } }),
  deleteReport: (id: string) => invoke<SavedReport>("analytics_report_delete", { id }),
  /** `null` when the dialog was cancelled. */
  exportXlsx: (sheets: SheetIn[], defaultName: string) => invoke<Exported | null>("analytics_export_xlsx", { sheetsIn: sheets, defaultName }),
};

// ───────────── browser preview: kept in memory (nothing is saved) ─────────────

const reports = new Map<string, SavedReport>();
const now = () => new Date().toISOString();

const preview: typeof desktop = {
  // The preview has no gradebook, register or assessments: what was made is counted as nothing.
  courseStats: async (courseIds) =>
    courseIds.map((courseId) => ({
      courseId, enrolled: null, grades: null, attendance: null, assessments: 0, questions: 0, outcomesAssessed: 0, documents: 0, conceptMaps: 0, adaptations: 0,
    })),
  reports: async () => [...reports.values()].sort((a, b) => a.title.localeCompare(b.title)).map((r) => structuredClone(r)),
  saveReport: async (r) => {
    const title = r.title.trim();
    if (!title) throw { code: "validation", message: "give the report a name" };
    const id = r.id || `rep_${Date.now().toString(16)}${Math.random().toString(16).slice(2, 6)}`;
    const old = reports.get(id);
    const saved: SavedReport = { id, title, config: structuredClone(r.config), createdAt: old?.createdAt ?? (r.createdAt || now()), updatedAt: now() };
    reports.set(id, saved);
    return structuredClone(saved);
  },
  deleteReport: async (id) => {
    const r = reports.get(id);
    if (!r) throw { code: "not_found", message: "that report no longer exists" };
    reports.delete(id);
    return r;
  },
  exportXlsx: async () => {
    throw { code: "unavailable", message: "Exporting works in the desktop app." };
  },
};

export const analyticsApi = isDesktop ? desktop : preview;
