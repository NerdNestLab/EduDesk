import { describe, expect, it } from "vitest";
import type { DataInfo } from "@/core/data/backend";
import { diagnosticsText } from "./diagnostics";

const info: DataInfo = {
  appVersion: "0.1.0",
  schemaVersion: 3,
  dataDir: "C:\\Users\\Jane Doe\\AppData\\Roaming\\org.edudesk.desktop",
  dbPath: "C:\\Users\\Jane Doe\\AppData\\Roaming\\org.edudesk.desktop\\edudesk.db",
  backupsDir: "C:\\Users\\Jane Doe\\AppData\\Roaming\\org.edudesk.desktop\\backups",
  logsDir: "C:\\Users\\Jane Doe\\AppData\\Roaming\\org.edudesk.desktop\\logs",
  dbSizeBytes: 3 * 1_048_576,
  courses: 4,
  lessons: 27,
  os: "windows",
  arch: "x86_64",
  sqliteVersion: "3.50.2",
  createdWithVersion: "0.1.0",
  trashItems: 2,
  readOnlyReason: null,
};

describe("diagnostics", () => {
  it("summarises versions, platform and sizes", () => {
    const text = diagnosticsText(info, { enabledModules: 12, theme: "dark" });
    expect(text).toContain("App version: 0.1.0");
    expect(text).toContain("Database schema: v3 (created with 0.1.0)");
    expect(text).toContain("Platform: windows x86_64");
    expect(text).toContain("Database size: 3.00 MB");
    expect(text).toContain("In Trash: 2");
    expect(text).toContain("Read-only: no");
  });

  it("never includes folder paths or the account name", () => {
    const text = diagnosticsText(info, { enabledModules: 12, theme: "dark" });
    expect(text).not.toContain("Jane");
    expect(text).not.toMatch(/[A-Z]:\\|\/Users\/|\/home\//);
  });

  it("explains read-only mode", () => {
    expect(diagnosticsText({ ...info, readOnlyReason: "integrity check failed" }, { enabledModules: 1, theme: "light" }))
      .toContain("Read-only: yes (integrity check failed)");
  });
});
