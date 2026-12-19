import { invoke } from "@tauri-apps/api/core";
import { isDesktop } from "@/core/data/backend";
import { useWorkspace } from "@/core/data/store";
import { lessonDay } from "@/core/calendar/agenda";
import { addDays } from "@/core/calendar/dates";
import { today } from "@/core/students/store";
import { entryProblems } from "./logic";
import type { Entry, EntryInput, Evidence, EvidenceRef, Profile, ProfileRecord, TeachingRecord } from "./types";

/** Typed wrappers around src-tauri/src/portfolio/commands.rs. */
const desktop = {
  profile: () => invoke<ProfileRecord>("portfolio_profile_get"),
  saveProfile: (profile: Profile, baseUpdatedAt: string) => invoke<ProfileRecord>("portfolio_profile_save", { profile, baseUpdatedAt }),
  list: () => invoke<Entry[]>("portfolio_entries_list"),
  create: (entry: EntryInput) => invoke<Entry>("portfolio_entry_create", { entry }),
  save: (id: string, baseRevision: number, entry: EntryInput) => invoke<Entry>("portfolio_entry_save", { id, baseRevision, entry }),
  /** Sample entries for the sample course; 0 when there is none or they exist. */
  addSamples: () => invoke<number>("portfolio_add_samples"),
  /** Courses, lessons and strategies of a period; class sizes only while unlocked. */
  teachingRecord: (from: string, to: string) => invoke<TeachingRecord>("portfolio_teaching_record", { from, to }),
};

// ───────────── browser preview: kept in memory (nothing is saved) ─────────────

const store = new Map<string, Entry & { deleted?: boolean }>();
let profile: ProfileRecord = { name: "", role: "", institution: "", statement: "", updatedAt: "" };
const now = () => new Date().toISOString();
const rid = () => `pfe_${Date.now().toString(16)}${Math.random().toString(16).slice(2, 8)}`;

/** Preview evidence: courses, lessons and library items of the sample workspace. */
function resolve(r: EvidenceRef): Evidence | null {
  const ws = useWorkspace.getState();
  const label = (id: string) => {
    const c = ws.courses.find((x) => x.id === id);
    return c ? [c.code, c.name].filter(Boolean).join(" ") : null;
  };
  if (r.kind === "course") {
    const t = label(r.id);
    return t ? { ...r, title: t, course: null, available: true } : null;
  }
  if (r.kind === "lesson") {
    const l = ws.lessons.find((x) => x.id === r.id);
    return l ? { ...r, title: l.title || "Untitled lesson", course: label(l.courseId), available: true } : null;
  }
  if (r.kind === "resource") {
    const x = ws.resources.find((y) => y.id === r.id);
    return x ? { ...r, title: x.title, course: null, available: true } : null;
  }
  return null;
}

function build(id: string, input: EntryInput, base?: Entry): Entry {
  const problems = entryProblems(input);
  if (problems.length) throw { code: "validation", message: problems[0] };
  const seen = new Set<string>();
  const evidence: Evidence[] = [];
  for (const r of input.evidence) {
    if (seen.has(`${r.kind}:${r.id}`)) continue;
    seen.add(`${r.kind}:${r.id}`);
    const e = resolve(r);
    if (!e) throw { code: "validation", message: `that ${r.kind.replace("_", " ")} no longer exists` };
    evidence.push(e);
  }
  return {
    id, kind: input.kind, title: input.title.trim(), startDate: input.startDate || null, endDate: input.endDate || null,
    organisation: input.organisation.trim(), hours: input.hours, description: input.description.trim(), evidence,
    revision: base ? base.revision + 1 : 1, isSample: base?.isSample ?? false, createdAt: base?.createdAt ?? now(), updatedAt: now(),
  };
}

const preview: typeof desktop = {
  profile: async () => ({ ...profile }),
  saveProfile: async (p, base) => {
    if (base !== profile.updatedAt) throw { code: "conflict", message: "Your profile was changed elsewhere. It has been reloaded; make your change again." };
    profile = { name: p.name.trim(), role: p.role.trim(), institution: p.institution.trim(), statement: p.statement.trim(), updatedAt: now() };
    return { ...profile };
  },
  list: async () =>
    [...store.values()]
      .filter((e) => !e.deleted)
      .sort((a, b) => (b.endDate ?? b.startDate ?? "").localeCompare(a.endDate ?? a.startDate ?? "") || b.createdAt.localeCompare(a.createdAt))
      .map(({ deleted: _d, ...e }) => structuredClone(e)),
  create: async (input) => {
    const e = build(rid(), input);
    store.set(e.id, e);
    return structuredClone(e);
  },
  save: async (id, base, input) => {
    const old = store.get(id);
    if (!old || old.deleted) throw { code: "not_found", message: "that entry no longer exists" };
    if (old.revision !== base) throw { code: "conflict", message: "This entry was changed elsewhere. It has been reloaded; make your change again." };
    const e = build(id, input, old);
    store.set(id, e);
    return structuredClone(e);
  },
  addSamples: async () => {
    if ([...store.values()].some((e) => e.isSample)) return 0;
    const ws = useWorkspace.getState();
    const course = ws.courses.find((c) => !c.isMaster && !c.archived);
    if (!course) return 0;
    const lesson = ws.lessons.find((l) => l.courseId === course.id);
    // Dated around today, so the samples fall in the default period (this academic year).
    const now = today();
    const day = (n: number) => addDays(now, n);
    const inputs: EntryInput[] = [
      {
        kind: "teaching", title: `Taught ${[course.code, course.name].filter(Boolean).join(" ")}`, startDate: day(-90), endDate: day(60),
        organisation: "Department of Biology", hours: null,
        description: "Redesigned the lab sequence around short inquiry cycles, with an exit ticket in every lesson to check understanding.",
        evidence: [{ kind: "course", id: course.id }, ...(lesson ? [{ kind: "lesson" as const, id: lesson.id }] : [])],
      },
      {
        kind: "development", title: "Workshop: Assessment for learning", startDate: day(-15), endDate: day(-14),
        organisation: "Centre for Teaching and Learning", hours: 12,
        description: "Two-day workshop on feedback that moves learning forward. Introduced hinge questions in my lessons afterwards.", evidence: [],
      },
      {
        kind: "service", title: "Curriculum committee member", startDate: day(-300), endDate: null, organisation: "Faculty of Science", hours: null,
        description: "Reviewed course proposals and helped align first-year outcomes across the department.", evidence: [],
      },
    ];
    for (const i of inputs) {
      const e = await preview.create(i);
      store.get(e.id)!.isSample = true;
    }
    return inputs.length;
  },
  teachingRecord: async (from, to) => {
    if (to < from) throw { code: "validation", message: "the period cannot end before it starts" };
    const ws = useWorkspace.getState();
        const courses = ws.courses
      .filter((c) => !c.isMaster)
      .map((c) => {
        const ls = ws.lessons.filter((l) => { const d = lessonDay(l); return l.courseId === c.id && !!d && d >= from && d <= to; });
        const term = ws.terms.find((t) => t.id === c.termId);
        const overlaps = !!term && term.startDate <= to && term.endDate >= from;
        return { c, ls, term, overlaps };
      })
      .filter((x) => x.ls.length || x.overlaps)
      .map(({ c, ls, term }) => ({
        courseId: c.id, code: c.code, name: c.name, level: c.level, term: term?.name ?? null,
        lessonsPlanned: ls.length, lessonsTaught: ls.filter((l) => l.status === "taught").length,
        assessments: 0, adaptations: 0, conceptMaps: 0, documents: 0, students: null,
      }));
    const hours = [...store.values()]
      .filter((e) => !e.deleted && e.kind === "development" && e.hours != null && (e.startDate ?? e.endDate ?? from) <= to && (e.endDate ?? e.startDate ?? to) >= from)
      .reduce((n, e) => n + (e.hours ?? 0), 0);
    return { from, to, courses, strategies: [], developmentHours: hours, studentsCounted: false };
  },
};

export const portfolioApi = isDesktop ? desktop : preview;

/** Browser preview: move an entry to the (pretend) Trash, and back. */
export function previewTrashEntry(id: string, deleted: boolean) {
  const e = store.get(id);
  if (e) e.deleted = deleted;
}
