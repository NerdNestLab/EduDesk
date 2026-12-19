import { getCurrentWindow } from "@tauri-apps/api/window";
import { create } from "zustand";
import { MODULES } from "@/core/modules/registry";
import { DEFAULT_WIDGETS, SAMPLE_FAVORITES, useUI, type Density, type IconStyle, type TeachingLevel, type ThemePref, type WidgetLayout } from "@/core/state/ui";
import { api, errorMessage, isDesktop, type Draft, type Snapshot } from "./backend";
import { newId } from "./ids";
import { byDependency, flush, setFailureHandler, setReadOnly, track } from "./persist";
import { labelledSampleWorkspace, useWorkspace } from "./store";
import { listenForTextIndexing } from "@/core/library/textIndex";
import { useStudents } from "@/core/students/store";

/**
 * Start-up for the desktop app: open the workspace from SQLite, fill the stores, and from then
 * on mirror UI preferences (theme, modules, favorites…) back to the database.
 */

/** UI preference → settings key. */
const SETTING_KEYS = {
  theme: "appearance.theme",
  density: "appearance.density",
  iconStyle: "appearance.iconStyle",
  sidebarCollapsed: "layout.sidebarCollapsed",
  widgets: "dashboard.widgets",
  sampleBannerDismissed: "ui.sampleBannerDismissed",
  backupIntervalHours: "backup.intervalHours",
  teacherName: "profile.name",
  teachingLevel: "profile.level",
  retentionYears: "students.retentionYears",
} as const;
type SettingField = keyof typeof SETTING_KEYS;

let applyingFromDb = false;

/** Unsaved changes found at start-up, offered back by the recovery dialog. */
export const useRecovery = create<{ drafts: Draft[]; clear: () => void }>((set) => ({
  drafts: [],
  clear: () => set({ drafts: [] }),
}));

function applySnapshot(snap: Snapshot) {
  const { settings, modules, favorites, recent, hasSampleData, initialized: _i, drafts: _d, health, ...data } = snap;
  setReadOnly(health.readOnlyReason);
  useWorkspace.getState().hydrate(data, hasSampleData);
  listenForTextIndexing();

  applyingFromDb = true;
  try {
    const patch: Partial<ReturnType<typeof useUI.getState>> = { favorites, recent };
    const get = <T,>(f: SettingField) => settings[SETTING_KEYS[f]] as T | undefined;
    const theme = get<ThemePref>("theme");
    if (theme) patch.theme = theme;
    const density = get<Density>("density");
    if (density) patch.density = density;
    const iconStyle = get<IconStyle>("iconStyle");
    if (iconStyle) patch.iconStyle = iconStyle;
    const collapsed = get<boolean>("sidebarCollapsed");
    if (typeof collapsed === "boolean") patch.sidebarCollapsed = collapsed;
    const widgets = get<WidgetLayout[]>("widgets");
    if (Array.isArray(widgets)) {
      // Keep widgets added in newer versions.
      patch.widgets = [...widgets, ...DEFAULT_WIDGETS.filter((d) => !widgets.some((w) => w.id === d.id))];
    }
    const dismissed = get<boolean>("sampleBannerDismissed");
    if (typeof dismissed === "boolean") patch.sampleBannerDismissed = dismissed;
    const hours = get<number>("backupIntervalHours");
    if (typeof hours === "number") patch.backupIntervalHours = hours;
    // The profile comes only from this workspace's database, never from another one's leftovers.
    const name = get<string>("teacherName");
    patch.teacherName = typeof name === "string" ? name : "";
    patch.teachingLevel = get<TeachingLevel | null>("teachingLevel") ?? null;
    const years = get<number | null>("retentionYears");
    patch.retentionYears = typeof years === "number" && years > 0 ? years : null;

    if (modules.length) {
      const known = new Set(MODULES.map((m) => m.id));
      const stored = new Map(modules.map((m) => [m.id, m]));
      // Core modules are always on; others follow the stored flag, or their default if new.
      patch.enabledModules = MODULES.filter((m) => {
        const st = stored.get(m.id);
        return m.category === "core" || (st ? st.enabled : !!m.enabledByDefault);
      }).map((m) => m.id);
      const ordered = [...modules].filter((m) => known.has(m.id)).sort((a, b) => a.position - b.position).map((m) => m.id);
      patch.moduleOrder = [...ordered, ...MODULES.map((m) => m.id).filter((id) => !ordered.includes(id))];
    }
    // Drop navigation entries whose course or lesson no longer exists.
    const ws = useWorkspace.getState();
    const alive = (kind: string, id: string) =>
      kind === "course" ? ws.courses.some((c) => c.id === id) : kind === "lesson" ? ws.lessons.some((l) => l.id === id) : true;
    patch.favorites = favorites.filter((f) => alive(f.kind, f.id));
    patch.recent = recent.filter((r) => alive(r.kind, r.id));
    const route = useUI.getState().route;
    if ((route.params?.courseId && !alive("course", route.params.courseId)) || (route.params?.lessonId && !alive("lesson", route.params.lessonId))) {
      patch.route = { page: "dashboard" };
    }
    useUI.setState(patch);
  } finally {
    applyingFromDb = false;
  }
}

/** Write every mirrored preference once (first run, so the database holds the full picture). */
async function saveAllPreferences() {
  const s = useUI.getState();
  await Promise.all((Object.keys(SETTING_KEYS) as SettingField[]).map((f) => api.setSetting(SETTING_KEYS[f], s[f])));
  await saveModules();
  await api.saveNav(s.favorites, s.recent);
}

function saveModules() {
  const s = useUI.getState();
  const enabled = new Set(s.enabledModules);
  return api.saveModules(s.moduleOrder.map((id, position) => ({ id, enabled: enabled.has(id), position })));
}

let navTimer: ReturnType<typeof setTimeout> | null = null;

function mirrorPreferences() {
  useUI.subscribe((s, prev) => {
    if (applyingFromDb) return;
    for (const f of Object.keys(SETTING_KEYS) as SettingField[]) {
      if (s[f] !== prev[f]) void track(() => api.setSetting(SETTING_KEYS[f], s[f]));
    }
    if (s.enabledModules !== prev.enabledModules || s.moduleOrder !== prev.moduleOrder) void track(saveModules);
    if (s.favorites !== prev.favorites || s.recent !== prev.recent) {
      if (navTimer) clearTimeout(navTimer);
      navTimer = setTimeout(() => void track(() => api.saveNav(useUI.getState().favorites, useUI.getState().recent)), 300);
    }
  });
}

/** Re-read everything from the database (after a refused save, a restore or removing sample data). */
export async function reloadWorkspace() {
  applySnapshot(await api.load());
}

export type BootResult = { ok: true; firstRun: boolean } | { ok: false; message: string; code?: string };

export interface SetupChoices {
  teacherName: string;
  teachingLevel: TeachingLevel;
  enabledModules: string[];
  year: { name: string; startDate: string; endDate: string };
  terms: Array<{ name: string; startDate: string; endDate: string }>;
  loadSample: boolean;
}

/**
 * Finish first-run setup: store the profile and modules, create the school year and its terms,
 * optionally add the sample courses, then mark the workspace initialised.
 * Every step is an upsert, so if something fails half-way, running it again is safe.
 */
export async function completeSetup(c: SetupChoices) {
  useUI.setState({
    teacherName: c.teacherName.trim(),
    teachingLevel: c.teachingLevel,
    enabledModules: c.enabledModules,
    favorites: c.loadSample ? SAMPLE_FAVORITES : [],
  });
  await saveAllPreferences();
  if (c.loadSample) {
    await api.importData(labelledSampleWorkspace(), true); // skips anything an earlier attempt imported
  }
  const yearId = newId("ay");
  await api.importData({
    years: [{ id: yearId, ...c.year }],
    terms: c.terms.map((t) => ({ id: newId("t"), yearId, ...t })),
    courses: [], units: [], chapters: [], lessons: [], events: [], holidays: [], deadlines: [], resources: [], collections: [],
    templates: [], notes: [], todos: [],
  }, false);
  await api.markInitialized();
  await reloadWorkspace();
}

/** Put recovered changes back (they are newer than what the database holds). */
export async function recoverDrafts(drafts: Draft[]) {
  const ops = drafts.map((d) => d.payload).sort(byDependency);
  await track(() => api.apply(ops));
  await reloadWorkspace();
}

export async function discardDrafts() {
  await track(() => api.clearDrafts());
}

let booting: Promise<BootResult> | null = null;

/** Runs once per page load (React StrictMode mounts effects twice in development). */
export function boot(): Promise<BootResult> {
  booting ??= start();
  return booting;
}

async function start(): Promise<BootResult> {
  if (!isDesktop) return { ok: true, firstRun: false };
  try {
    const snap = await api.load();
    // Before the first paint, so a locked EduDesk never shows the workspace for a moment.
    await useStudents.getState().refreshLock().catch(() => undefined);
    // First run (nothing stored yet) → the setup screen; it calls completeSetup().
    const firstRun = !snap.initialized && !snap.health.readOnlyReason;
    applySnapshot(snap);
    mirrorPreferences();
    if (snap.drafts.length) {
      useRecovery.setState({ drafts: snap.drafts });
    } else if (snap.health.uncleanShutdown && !snap.health.readOnlyReason) {
      useWorkspace.getState().notify({
        title: "EduDesk was not closed normally last time",
        body: "Your workspace was checked on start-up: the database is intact and no unsaved changes were waiting.",
        tone: "info",
      });
    }
    setFailureHandler((message) => {
      useWorkspace.getState().notify({ title: "A change could not be saved", body: `${message} Your workspace was reloaded from the database.`, tone: "warning" });
      void reloadWorkspace();
    });
    // Write anything still queued before the window closes.
    void getCurrentWindow().onCloseRequested(async () => {
      await flush();
    });
    return { ok: true, firstRun };
  } catch (e) {
    const code = e && typeof e === "object" && "code" in e ? String((e as { code: unknown }).code) : undefined;
    return { ok: false, message: errorMessage(e), code };
  }
}
