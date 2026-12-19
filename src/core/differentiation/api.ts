import { invoke } from "@tauri-apps/api/core";
import { isDesktop } from "@/core/data/backend";
import { useWorkspace } from "@/core/data/store";
import { fromLesson, STRATEGIES } from "./logic";
import type { Adaptation, AdaptationMeta, AdaptationPatch, NewAdaptation } from "./types";

/** Typed wrappers around src-tauri/src/differentiation/commands.rs. */
const desktop = {
  list: (opts: { courseId?: string | null; lessonId?: string | null }) =>
    invoke<AdaptationMeta[]>("adaptations_list", { courseId: opts.courseId ?? null, lessonId: opts.lessonId ?? null }),
  get: (id: string) => invoke<Adaptation>("adaptation_get", { id }),
  create: (adaptation: NewAdaptation) => invoke<Adaptation>("adaptation_create", { adaptation }),
  save: (id: string, baseRevision: number, patch: AdaptationPatch) => invoke<Adaptation>("adaptation_save", { id, baseRevision, patch }),
  /** Sample adaptations of a sample lesson; 0 when there is none or it already has some. */
  addSamples: () => invoke<number>("adaptations_add_samples"),
};

// ───────────── browser preview: kept in memory (nothing is saved) ─────────────

const store = new Map<string, Adaptation & { deleted?: boolean }>();
const now = () => new Date().toISOString();
const rid = () => `adp_${Date.now().toString(16)}${Math.random().toString(16).slice(2, 8)}`;

function lessonOf(id: string) {
  const l = useWorkspace.getState().lessons.find((x) => x.id === id);
  if (!l) throw { code: "not_found", message: "that lesson no longer exists" };
  return l;
}

const strip = ({ content: _c, deleted: _d, ...meta }: Adaptation & { deleted?: boolean }): AdaptationMeta => meta;

function tidy(a: Adaptation): Adaptation {
  if (!a.title.trim()) throw { code: "validation", message: "an adaptation needs a title" };
  const c = a.content;
  return {
    ...a,
    title: a.title.trim(),
    content: {
      ...c,
      objectives: c.objectives.filter((o) => o.text.trim()).map((o) => ({ ...o, text: o.text.trim() })),
      components: c.components.filter((x) => x.title.trim()),
      sections: Object.fromEntries(Object.entries(c.sections).filter(([, v]) => v?.trim()).map(([k, v]) => [k, v!.trim()])),
      strategies: [...new Set(c.strategies.map((s) => s.trim()).filter(Boolean))],
      notes: c.notes.trim(),
    },
  };
}

const preview: typeof desktop = {
  list: async ({ courseId, lessonId }) => {
    const lessons = useWorkspace.getState().lessons;
    return [...store.values()]
      .filter((a) => !a.deleted && lessons.some((l) => l.id === a.lessonId))
      .filter((a) => (!courseId || a.courseId === courseId) && (!lessonId || a.lessonId === lessonId))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map(strip);
  },
  get: async (id) => {
    const a = store.get(id);
    if (!a || a.deleted) throw { code: "not_found", message: "that adaptation no longer exists" };
    return structuredClone({ ...strip(a), content: a.content });
  },
  create: async (input) => {
    const l = lessonOf(input.lessonId);
    const a = tidy({
      id: rid(), lessonId: l.id, lessonTitle: l.title, courseId: l.courseId, level: input.level, title: input.title,
      source: input.source, lessonHash: input.lessonHash, revision: 1, isSample: input.source === "sample",
      createdAt: now(), updatedAt: now(), content: structuredClone(input.content),
    });
    store.set(a.id, a);
    return structuredClone(a);
  },
  save: async (id, base, patch) => {
    const old = store.get(id);
    if (!old || old.deleted) throw { code: "not_found", message: "that adaptation no longer exists" };
    if (old.revision !== base) throw { code: "conflict", message: "This adaptation was changed elsewhere. It has been reloaded; make your change again." };
    const a = tidy({
      ...old,
      ...(patch.level ? { level: patch.level } : {}),
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.content ? { content: structuredClone(patch.content) } : {}),
      ...(patch.lessonHash !== undefined ? { lessonHash: patch.lessonHash } : {}),
      revision: old.revision + 1,
      updatedAt: now(),
    });
    store.set(id, a);
    return structuredClone(a);
  },
  addSamples: async () => {
    const lesson = useWorkspace.getState().lessons.find((l) => l.objectives.some((o) => o.text.trim()));
    if (!lesson || [...store.values()].some((a) => a.lessonId === lesson.id)) return 0;
    const base = fromLesson(lesson);
    await preview.create({
      lessonId: lesson.id, level: "support", title: "More support", source: "sample", lessonHash: "",
      content: { ...base, strategies: STRATEGIES.support.slice(0, 4), notes: "For students who need more structure with the vocabulary and the steps." },
    });
    await preview.create({
      lessonId: lesson.id, level: "extension", title: "Extension", source: "sample", lessonHash: "",
      content: {
        ...base,
        objectives: [...base.objectives, { text: "Propose and justify a question for further investigation.", bloom: "create", basedOn: null }],
        strategies: STRATEGIES.extension.slice(0, 2),
        notes: "For students ready to go further.",
      },
    });
    return 2;
  },
};

export const differentiationApi = isDesktop ? desktop : preview;

/** Browser preview: move an adaptation to the (pretend) Trash, and back. */
export function previewTrashAdaptation(id: string, deleted: boolean) {
  const a = store.get(id);
  if (a) a.deleted = deleted;
}
