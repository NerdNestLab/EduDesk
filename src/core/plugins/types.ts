/** Mirrors src-tauri/src/plugins/mod.rs (ADR 0015). */

export type PluginPermission = "courses:read" | "lessons:read" | "lessons:write" | "storage" | "notifications";
export type Trust = "verified" | "signed" | "unsigned";

export interface InstalledPlugin {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  homepage: string | null;
  entry: string;
  pageTitle: string;
  /** What it asks for. */
  permissions: string[];
  /** What the teacher allows. */
  granted: string[];
  trust: Trust;
  fingerprint: string | null;
  publisher: string | null;
  source: "file" | "folder";
  enabled: boolean;
  installedAt: string;
  updatedAt: string;
  files: number;
  bytes: number;
  filesMissing: boolean;
  /** Why it cannot run now, if it cannot. */
  stopped: string | null;
  storageKeys: number;
  storageBytes: number;
}

export interface HostSettings {
  /** Allows unsigned plugins and plugins installed from a folder. */
  developerMode: boolean;
  /** The kill switch: no plugin runs. */
  allOff: boolean;
}

export interface PluginsState {
  plugins: InstalledPlugin[];
  settings: HostSettings;
  apiVersion: number;
}

export interface PluginPreview {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  homepage: string | null;
  pageTitle: string;
  permissions: string[];
  trust: Trust;
  fingerprint: string | null;
  publisher: string | null;
  source: "file" | "folder";
  fileName: string;
  files: number;
  bytes: number;
  skipped: string[];
  installed: { version: string; granted: string[]; trust: Trust } | null;
  newPermissions: string[];
  blocked: string | null;
  warnings: string[];
}

export type AuditOutcome = "ok" | "denied" | "limited" | "error" | "blocked" | "changed";

export interface AuditEntry {
  id: number;
  at: string;
  method: string;
  outcome: AuditOutcome;
  detail: string;
}

/** A request a plugin's frame posted, after checking its shape. */
export interface PluginRequest {
  id: number | string;
  method: string;
  params: Record<string, unknown>;
}

export interface PluginFailure {
  code: string;
  message: string;
}
