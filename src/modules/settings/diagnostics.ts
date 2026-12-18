import type { DataInfo } from "@/core/data/backend";

/**
 * A plain-text summary for bug reports. It holds versions, platform and sizes only:
 * no folder paths (they contain the user's account name), no titles, no names.
 */
export function diagnosticsText(info: DataInfo, extra: { enabledModules: number; theme: string }): string {
  const mb = (info.dbSizeBytes / 1_048_576).toFixed(2);
  return [
    "EduDesk diagnostics",
    `App version: ${info.appVersion}`,
    `Database schema: v${info.schemaVersion}${info.createdWithVersion ? ` (created with ${info.createdWithVersion})` : ""}`,
    `SQLite: ${info.sqliteVersion}`,
    `Platform: ${info.os} ${info.arch}`,
    `Database size: ${mb} MB`,
    `Courses: ${info.courses} · Lessons: ${info.lessons} · In Trash: ${info.trashItems}`,
    `Enabled modules: ${extra.enabledModules}`,
    `Theme: ${extra.theme}`,
    `Read-only: ${info.readOnlyReason ? `yes (${info.readOnlyReason})` : "no"}`,
  ].join("\n");
}
