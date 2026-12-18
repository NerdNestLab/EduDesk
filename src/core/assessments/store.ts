import { create } from "zustand";
import { api, errorMessage, isDesktop, type ModuleTrashKind } from "@/core/data/backend";
import { track } from "@/core/data/persist";
import { showToast } from "@/shell/Toasts";
import { assessmentsApi, type Assessment, type Question, type Rubric } from "./api";

/**
 * The question bank, rubrics and assessments while the module's screens are open. Loaded on
 * demand; every change is saved at once and the saved copy (checked by Rust) replaces ours.
 */
interface AssessmentsState {
  questions: Question[];
  rubrics: Rubric[];
  assessments: Assessment[];
  loaded: boolean;
  loading: boolean;
  error: string | null;
  /** Read everything again (quietly when already loaded). */
  load: (force?: boolean) => Promise<void>;
  saveQuestion: (q: Question) => Promise<Question>;
  importQuestions: (courseId: string | null, origin: "imported" | "ai", qs: Question[]) => Promise<string[]>;
  saveRubric: (r: Rubric) => Promise<Rubric>;
  saveAssessment: (a: Assessment) => Promise<Assessment>;
  makeVersions: (assessmentId: string, count: number, replace: boolean) => Promise<Assessment>;
  deleteVersion: (assessmentId: string, versionId: string) => Promise<void>;
  /** Move to the Trash with an Undo toast. */
  trash: (kind: ModuleTrashKind, id: string, label: string) => Promise<void>;
}

function upsert<T extends { id: string }>(list: T[], x: T): T[] {
  return list.some((y) => y.id === x.id) ? list.map((y) => (y.id === x.id ? x : y)) : [...list, x];
}

export const useAssessments = create<AssessmentsState>((set, get) => ({
  questions: [],
  rubrics: [],
  assessments: [],
  loaded: false,
  loading: false,
  error: null,

  load: async (force = false) => {
    if (!isDesktop) return;
    if (get().loading || (get().loaded && !force)) return;
    if (!get().loaded) set({ loading: true, error: null });
    try {
      const bank = await assessmentsApi.bank();
      set({ ...bank, loaded: true, loading: false, error: null });
    } catch (e) {
      set({ loading: false, error: errorMessage(e) });
    }
  },

  saveQuestion: async (q) => {
    const saved = await track(() => assessmentsApi.saveQuestion(q));
    set((st) => ({ questions: upsert(st.questions, saved) }));
    // Versions that use it may now be out of date.
    if (saved.usedIn > 0) void get().load(true);
    return saved;
  },

  importQuestions: async (courseId, origin, qs) => {
    const ids = await track(() => assessmentsApi.importQuestions(courseId, origin, qs));
    await get().load(true);
    return ids;
  },

  saveRubric: async (r) => {
    const saved = await track(() => assessmentsApi.saveRubric(r));
    set((st) => ({ rubrics: upsert(st.rubrics, saved) }));
    return saved;
  },

  saveAssessment: async (a) => {
    const saved = await track(() => assessmentsApi.saveAssessment(a));
    set((st) => ({ assessments: upsert(st.assessments, saved) }));
    // "Used in" counts of questions and rubrics change with the items.
    void get().load(true);
    return saved;
  },

  makeVersions: async (assessmentId, count, replace) => {
    const saved = await track(() => assessmentsApi.makeVersions(assessmentId, count, replace));
    set((st) => ({ assessments: upsert(st.assessments, saved) }));
    return saved;
  },

  deleteVersion: async (assessmentId, versionId) => {
    await track(() => assessmentsApi.deleteVersion(versionId));
    set((st) => ({
      assessments: st.assessments.map((a) => (a.id === assessmentId ? { ...a, versions: a.versions.filter((v) => v.id !== versionId) } : a)),
    }));
  },

  trash: async (kind, id, label) => {
    try {
      await track(() => api.trash(kind, id));
    } catch (e) {
      showToast({ message: errorMessage(e) });
      return;
    }
    await get().load(true);
    showToast({
      message: `Moved “${label}” to the Trash.`,
      action: {
        label: "Undo",
        run: async () => {
          try {
            await track(() => api.trashRestore(kind, id));
            await get().load(true);
          } catch (e) {
            showToast({ message: errorMessage(e) });
          }
        },
      },
    });
  },
}));
