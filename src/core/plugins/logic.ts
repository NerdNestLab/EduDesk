import type { AuditOutcome, InstalledPlugin, PluginPreview, PluginRequest, Trust } from "./types";

/** What each permission lets a plugin do, in the words the install dialog uses. */
export const PERMISSION_INFO: Record<string, { label: string; description: string }> = {
  "courses:read": {
    label: "See your courses",
    description: "Course names, codes and terms, their units and chapters, and their learning outcomes.",
  },
  "lessons:read": {
    label: "Read your lessons",
    description: "Titles, dates, status, objectives, timeline and section text. Student names in the text are replaced with [student]. Your private notes and after-class reflections are never shared.",
  },
  "lessons:write": {
    label: "Add draft lessons",
    description: "Add new draft lessons to your courses. It can never change or delete lessons you have.",
  },
  storage: {
    label: "Keep its own data",
    description: "Save its settings and notes on this computer (up to 5 MB). Only this plugin can read them.",
  },
  notifications: {
    label: "Show messages",
    description: "Show short messages at the bottom of the window, under its name.",
  },
};

/** Permissions the install dialog leaves unticked: the teacher must choose them. */
export const OPT_IN = ["lessons:write"];

/** Never available to plugins (shown in the dialog so teachers know). */
export const NEVER_SHARED = "Plugins never get students, grades, attendance or the calendar, and they cannot use the internet.";

export function permissionLabel(p: string): string {
  return PERMISSION_INFO[p]?.label ?? p;
}

/** Ticked by default in the install dialog. An update keeps what was allowed; new asks start unticked. */
export function defaultGrant(p: PluginPreview): string[] {
  if (p.installed) return p.permissions.filter((x) => p.installed!.granted.includes(x));
  return p.permissions.filter((x) => !OPT_IN.includes(x));
}

export function trustInfo(trust: Trust, publisher?: string | null): { label: string; tone: "success" | "info" | "warning"; note: string } {
  switch (trust) {
    case "verified":
      return { label: `Verified: ${publisher ?? "known publisher"}`, tone: "success", note: "Signed by a publisher EduDesk knows." };
    case "signed":
      return { label: "Signed", tone: "info", note: "Signed, but by a publisher EduDesk does not know. Updates must come with the same signature." };
    default:
      return { label: "Unsigned", tone: "warning", note: "Nobody vouches for where it came from. It runs only with Developer mode on." };
  }
}

export const OUTCOME_LABEL: Record<AuditOutcome, { label: string; tone: "neutral" | "success" | "warning" | "danger" | "info" }> = {
  ok: { label: "Done", tone: "success" },
  denied: { label: "Not allowed", tone: "danger" },
  limited: { label: "Too many", tone: "warning" },
  error: { label: "Failed", tone: "neutral" },
  blocked: { label: "Blocked", tone: "danger" },
  changed: { label: "You changed", tone: "info" },
};

/** Plain words for a request in the activity log. */
export function methodLabel(method: string): string {
  const known: Record<string, string> = {
    "app.info": "Asked about EduDesk",
    "courses.list": "Listed your courses",
    "courses.outcomes": "Read a course's outcomes",
    "courses.units": "Read a course's units",
    "lessons.list": "Listed a course's lessons",
    "lessons.get": "Read a lesson",
    "lessons.create": "Added a draft lesson",
    "storage.get": "Read its data",
    "storage.set": "Saved its data",
    "storage.delete": "Deleted some of its data",
    "storage.keys": "Listed its data",
    "ui.notify": "Showed a message",
    sandbox: "The sandbox blocked something",
    frame: "The page was stopped",
    "file check": "A changed file was not loaded",
    install: "Installed",
    update: "Updated",
    "turn on": "Turned on",
    "turn off": "Turned off",
    permissions: "Permissions changed",
  };
  return known[method] ?? method;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const MAX_REQUEST = 256 * 1024;
const METHOD_RE = /^[a-z]+(\.[a-zA-Z]+)+$/;

/**
 * Check the shape of a message a plugin frame posted. Anything else (other messages, wrong types,
 * too large) is `null` and ignored. The host decides which plugin sent it from the frame, never from
 * the message.
 */
export function parseRequest(data: unknown): PluginRequest | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const m = data as Record<string, unknown>;
  if (m.edudesk !== 1) return null;
  const id = m.id;
  const okId = (typeof id === "number" && Number.isInteger(id) && id >= 0 && id <= 1e12) || (typeof id === "string" && id.length > 0 && id.length <= 64);
  if (!okId) return null;
  if (typeof m.method !== "string" || m.method.length > 64 || !METHOD_RE.test(m.method)) return null;
  const params = m.params ?? {};
  if (typeof params !== "object" || params === null || Array.isArray(params)) return null;
  let size = 0;
  try {
    size = JSON.stringify(params).length;
  } catch {
    return null;
  }
  if (size > MAX_REQUEST) return null;
  return { id: id as number | string, method: m.method, params: params as Record<string, unknown> };
}

/** The address of a plugin's page under the protocol's base (which ends with "/"). */
export function pageUrl(base: string, p: Pick<InstalledPlugin, "id" | "entry">): string {
  return `${base}${p.id}/${p.entry.split("/").map(encodeURIComponent).join("/")}`;
}

/** Theme colours passed to plugins, so their pages can match EduDesk. */
export const THEME_VARS = [
  "--ed-bg-app", "--ed-bg-surface", "--ed-bg-surface-2", "--ed-border", "--ed-text", "--ed-text-muted",
  "--ed-accent", "--ed-accent-fg", "--ed-success", "--ed-warning", "--ed-danger",
];

/** Plugins that can run now, in the order the page lists them. */
export function runnable(plugins: InstalledPlugin[]): InstalledPlugin[] {
  return plugins.filter((p) => !p.stopped);
}
