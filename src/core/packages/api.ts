import { invoke } from "@tauri-apps/api/core";
import { isDesktop } from "@/core/data/backend";
import { useWorkspace } from "@/core/data/store";
import { previewCounts } from "./logic";
import type { ExportSummary, ImportChoices, Imported, ImportRecord, PackageOptions, PackagePreview } from "./types";

interface Exported { name: string; path: string }

/** Typed wrappers around src-tauri/src/packages/commands.rs. */
const desktop = {
  summary: (courseId: string, options: PackageOptions) => invoke<ExportSummary>("packages_summary", { courseId, options }),
  /** `null` when the dialog was cancelled. */
  exportCourse: (courseId: string, options: PackageOptions, defaultName: string) =>
    invoke<Exported | null>("packages_export", { courseId, options, defaultName }),
  /** Ask for a package and check all of it; nothing changes. `null` when the dialog was cancelled. */
  inspect: () => invoke<PackagePreview | null>("packages_inspect"),
  /** Import the package `inspect` checked. */
  importPackage: (choices: ImportChoices) => invoke<Imported>("packages_import", { choices }),
  history: () => invoke<ImportRecord[]>("packages_history"),
};

const unavailable = () => {
  throw { code: "unavailable", message: "Course packages are saved and opened in the desktop app." };
};

// ───────────── browser preview: counts from the workspace; files need the desktop app ─────────────

const preview: typeof desktop = {
  summary: async (courseId, options) => {
    const ws = useWorkspace.getState();
    const course = ws.courses.find((c) => c.id === courseId);
    if (!course) throw { code: "not_found", message: "that course no longer exists" };
    const units = ws.units.filter((u) => u.courseId === courseId);
    const chapters = ws.chapters.filter((ch) => units.some((u) => u.id === ch.unitId));
    return { counts: previewCounts(course, units.length, chapters.length, ws.lessons, options), files: 0, fileBytes: 0 };
  },
  exportCourse: async () => unavailable(),
  inspect: async () => unavailable(),
  importPackage: async () => unavailable(),
  history: async () => [],
};

export const packagesApi = isDesktop ? desktop : preview;
