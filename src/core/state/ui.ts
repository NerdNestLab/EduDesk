import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { MODULES } from "@/core/modules/registry";

export type ThemePref = "dark" | "light" | "system";
export type Density = "comfortable" | "compact";
export type IconStyle = "color" | "line";
export type TeachingLevel = "primary" | "secondary" | "university" | "other";

export interface Route {
  page: string;
  params?: Record<string, string>;
}

export interface RecentItem { kind: "course" | "lesson"; id: string; title: string; color?: string; at: number }
export interface FavoriteItem { kind: "course" | "lesson" | "module"; id: string; title: string; color?: string }

export type WidgetId =
  | "today" | "week" | "deadlines" | "prep" | "grading" | "recent" | "coverage" | "quick-actions";

export interface WidgetLayout { id: WidgetId; span: 1 | 2 | 3; visible: boolean }

export const DEFAULT_WIDGETS: WidgetLayout[] = [
  { id: "today", span: 2, visible: true },
  { id: "deadlines", span: 1, visible: true },
  { id: "week", span: 3, visible: true },
  { id: "prep", span: 1, visible: true },
  { id: "coverage", span: 1, visible: true },
  { id: "grading", span: 1, visible: true },
  { id: "recent", span: 2, visible: true },
  { id: "quick-actions", span: 1, visible: false },
];

/** Favourites that point at the sample workspace (preview, and first run with samples). */
export const SAMPLE_FAVORITES: FavoriteItem[] = [
  { kind: "course", id: "c-bio201", title: "BIO 201 · Cell Biology", color: "#3B82F6" },
  { kind: "lesson", id: "l5", title: "Glycolysis", color: "#3B82F6" },
];

interface UIState {
  theme: ThemePref;
  density: Density;
  iconStyle: IconStyle;
  sidebarCollapsed: boolean;
  route: Route;
  history: Route[];
  rightPanelOpen: boolean;
  commandOpen: boolean;
  enabledModules: string[];
  moduleOrder: string[];
  favorites: FavoriteItem[];
  recent: RecentItem[];
  widgets: WidgetLayout[];
  previewBannerDismissed: boolean;
  /** Desktop: the "sample courses are loaded" banner was closed. */
  sampleBannerDismissed: boolean;
  /** Hours between automatic backups; 0 = off. Read by the Rust scheduler from settings. */
  backupIntervalHours: number;
  /** Optional, only used for the dashboard greeting. Stays on this computer. */
  teacherName: string;
  /** Chosen at first run; tunes suggestions such as module presets. */
  teachingLevel: TeachingLevel | null;
  /** Years after leaving when a student's records are due for erasure; null = no limit. */
  retentionYears: number | null;
  setRetentionYears: (y: number | null) => void;

  setProfile: (p: { teacherName?: string; teachingLevel?: TeachingLevel | null }) => void;
  setBackupIntervalHours: (h: number) => void;
  setTheme: (t: ThemePref) => void;
  setDensity: (d: Density) => void;
  setIconStyle: (s: IconStyle) => void;
  toggleSidebar: () => void;
  navigate: (page: string, params?: Record<string, string>) => void;
  back: () => void;
  setRightPanel: (open: boolean) => void;
  setCommandOpen: (open: boolean) => void;
  setModuleEnabled: (id: string, enabled: boolean) => void;
  moveModule: (id: string, toIndex: number) => void;
  resetModuleOrder: () => void;
  toggleFavorite: (item: FavoriteItem) => void;
  pushRecent: (item: Omit<RecentItem, "at">) => void;
  setWidgets: (w: WidgetLayout[]) => void;
  dismissPreviewBanner: () => void;
  dismissSampleBanner: () => void;
}

const defaultEnabled = MODULES.filter((m) => m.category === "core" || m.enabledByDefault).map((m) => m.id);

export const useUI = create<UIState>()(
  persist(
    (set, get) => ({
      theme: "dark",
      density: "comfortable",
      iconStyle: "color",
      sidebarCollapsed: false,
      route: { page: "dashboard" },
      history: [],
      rightPanelOpen: false,
      commandOpen: false,
      enabledModules: defaultEnabled,
      moduleOrder: MODULES.map((m) => m.id),
      favorites: SAMPLE_FAVORITES,
      recent: [],
      widgets: DEFAULT_WIDGETS,
      previewBannerDismissed: false,
      sampleBannerDismissed: false,
      backupIntervalHours: 6,
      teacherName: "",
      teachingLevel: null,
      retentionYears: null,

      setProfile: (p) => set(p),
      setRetentionYears: (retentionYears) => set({ retentionYears }),
      setBackupIntervalHours: (backupIntervalHours) => set({ backupIntervalHours }),
      setTheme: (theme) => set({ theme }),
      setDensity: (density) => set({ density }),
      setIconStyle: (iconStyle) => set({ iconStyle }),
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      navigate: (page, params) => {
        const cur = get().route;
        if (cur.page === page && JSON.stringify(cur.params ?? {}) === JSON.stringify(params ?? {})) return;
        set((s) => ({ route: { page, params }, history: [...s.history.slice(-30), cur] }));
      },
      back: () => {
        const h = get().history;
        const prev = h[h.length - 1];
        if (prev) set({ route: prev, history: h.slice(0, -1) });
      },
      setRightPanel: (rightPanelOpen) => set({ rightPanelOpen }),
      setCommandOpen: (commandOpen) => set({ commandOpen }),
      setModuleEnabled: (id, enabled) =>
        set((s) => {
          const set_ = new Set(s.enabledModules);
          if (enabled) set_.add(id);
          else set_.delete(id);
          const route = !enabled && s.route.page === id ? { page: "dashboard" } : s.route;
          return { enabledModules: [...set_], route, rightPanelOpen: id === "ai-assistant" && !enabled ? false : s.rightPanelOpen };
        }),
      moveModule: (id, toIndex) =>
        set((s) => {
          const order = s.moduleOrder.filter((m) => m !== id);
          order.splice(Math.max(0, Math.min(toIndex, order.length)), 0, id);
          return { moduleOrder: order };
        }),
      resetModuleOrder: () => set({ moduleOrder: MODULES.map((m) => m.id) }),
      toggleFavorite: (item) =>
        set((s) => {
          const exists = s.favorites.some((f) => f.kind === item.kind && f.id === item.id);
          return { favorites: exists ? s.favorites.filter((f) => !(f.kind === item.kind && f.id === item.id)) : [...s.favorites, item] };
        }),
      pushRecent: (item) =>
        set((s) => ({
          recent: [{ ...item, at: Date.now() }, ...s.recent.filter((r) => !(r.kind === item.kind && r.id === item.id))].slice(0, 6),
        })),
      setWidgets: (widgets) => set({ widgets }),
      dismissPreviewBanner: () => set({ previewBannerDismissed: true }),
      dismissSampleBanner: () => set({ sampleBannerDismissed: true }),
    }),
    {
      name: "edudesk.preview.ui.v1",
      storage: createJSONStorage(() => localStorage),
      version: 1,
      partialize: (s) => ({
        theme: s.theme, density: s.density, iconStyle: s.iconStyle, sidebarCollapsed: s.sidebarCollapsed, enabledModules: s.enabledModules,
        moduleOrder: s.moduleOrder, favorites: s.favorites, recent: s.recent, widgets: s.widgets,
        previewBannerDismissed: s.previewBannerDismissed, sampleBannerDismissed: s.sampleBannerDismissed,
        teacherName: s.teacherName, teachingLevel: s.teachingLevel,
      }),
    },
  ),
);

export function useIsEnabled(id: string): boolean {
  return useUI((s) => s.enabledModules.includes(id));
}
