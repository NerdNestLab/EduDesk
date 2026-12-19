import { invoke } from "@tauri-apps/api/core";
import { isDesktop } from "@/core/data/backend";
import { DEFAULT_SETTINGS, type PlannerSettings } from "./planner";
import type { FrameworkFull, FrameworkInput, FrameworkMeta, OutcomeAssessed, OutcomeLink, Standard } from "./types";

/** Typed wrappers around src-tauri/src/planning/commands.rs. */
const desktop = {
  plannerSettings: (courseId: string) => invoke<PlannerSettings>("planner_settings_get", { courseId }),
  savePlannerSettings: (courseId: string, settings: PlannerSettings) => invoke<PlannerSettings>("planner_settings_save", { courseId, settings }),
  frameworks: () => invoke<FrameworkMeta[]>("frameworks_list"),
  framework: (id: string) => invoke<FrameworkFull>("framework_get", { id }),
  createFramework: (framework: FrameworkInput) => invoke<FrameworkFull>("framework_create", { framework }),
  saveFramework: (id: string, baseUpdatedAt: string, framework: FrameworkInput) =>
    invoke<FrameworkFull>("framework_save", { id, baseUpdatedAt, framework }),
  addSampleFramework: () => invoke<FrameworkFull>("framework_add_sample"),
  links: (courseId: string) => invoke<OutcomeLink[]>("outcome_links", { courseId }),
  setLinks: (outcomeId: string, standardIds: string[]) => invoke<void>("outcome_links_set", { outcomeId, standardIds }),
  /** null: no assessment data here (browser preview). */
  assessed: (courseId: string): Promise<OutcomeAssessed[] | null> => invoke<OutcomeAssessed[]>("outcomes_assessed", { courseId }),
};

// ───────────── browser preview: kept in memory (nothing is saved) ─────────────

const settings = new Map<string, PlannerSettings>();
const frameworks = new Map<string, FrameworkFull & { deleted?: boolean }>();
let links: OutcomeLink[] = [];
const now = () => new Date().toISOString();
const rid = (p: string) => `${p}_${Date.now().toString(16)}${Math.random().toString(16).slice(2, 8)}`;

function withCounts(f: FrameworkFull): FrameworkFull {
  return {
    ...f,
    standardCount: f.standards.length,
    standards: f.standards.map((s) => ({ ...s, links: links.filter((l) => l.standardId === s.id).length })),
  };
}

function build(id: string, input: FrameworkInput, base?: FrameworkFull): FrameworkFull {
  const name = input.name.trim();
  if (!name) throw { code: "validation", message: "give the framework a name" };
  const standards: Standard[] = input.standards.map((s) => ({
    id: s.id || rid("std"), code: s.code.trim(), text: s.text.trim(), grouping: s.grouping.trim(), links: 0,
  }));
  if (standards.some((s) => !s.text)) throw { code: "validation", message: "a standard has no text" };
  const kept = new Set(standards.map((s) => s.id));
  links = links.filter((l) => !base?.standards.some((s) => s.id === l.standardId) || kept.has(l.standardId));
  return withCounts({ id, name, description: input.description, isSample: base?.isSample ?? false, standardCount: 0, updatedAt: now(), standards });
}

const live = () => [...frameworks.values()].filter((f) => !f.deleted);

const preview: typeof desktop = {
  plannerSettings: async (courseId) => structuredClone(settings.get(courseId) ?? DEFAULT_SETTINGS),
  savePlannerSettings: async (courseId, s) => { settings.set(courseId, structuredClone(s)); return s; },
  frameworks: async () => live().map(({ standards: _s, ...meta }) => ({ ...meta, standardCount: _s.length })).sort((a, b) => a.name.localeCompare(b.name)),
  framework: async (id) => {
    const f = frameworks.get(id);
    if (!f || f.deleted) throw { code: "not_found", message: "that framework no longer exists" };
    return structuredClone(withCounts(f));
  },
  createFramework: async (input) => {
    const f = build(rid("fw"), input);
    frameworks.set(f.id, f);
    return structuredClone(f);
  },
  saveFramework: async (id, base, input) => {
    const old = frameworks.get(id);
    if (!old || old.deleted) throw { code: "not_found", message: "that framework no longer exists" };
    if (old.updatedAt !== base) throw { code: "conflict", message: "This framework was changed elsewhere. It has been reloaded; make your change again." };
    const f = build(id, input, old);
    frameworks.set(id, f);
    return structuredClone(f);
  },
  addSampleFramework: async () => {
    const { previewSampleFramework } = await import("./previewSamples");
    const f = { ...build(rid("fw"), previewSampleFramework()), isSample: true };
    frameworks.set(f.id, f);
    return structuredClone(f);
  },
  links: async () => links.filter((l) => live().some((f) => f.standards.some((s) => s.id === l.standardId))),
  setLinks: async (outcomeId, ids) => {
    links = [...links.filter((l) => l.outcomeId !== outcomeId), ...[...new Set(ids)].map((standardId) => ({ outcomeId, standardId }))];
  },
  assessed: async () => null,
};

export const planningApi = isDesktop ? desktop : preview;

/** Browser preview: move a framework to the (pretend) Trash, and back. */
export function previewRemoveFramework(id: string) {
  const f = frameworks.get(id);
  if (f) f.deleted = true;
}

export function previewRestoreFramework(id: string) {
  const f = frameworks.get(id);
  if (f) f.deleted = false;
}
