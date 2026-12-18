import { create } from "zustand";
import { persist, createJSONStorage, type StateStorage } from "zustand/middleware";
import type {
  AcademicYear, AppNotification, Chapter, Course, Deadline, GradeCategory, GradeRow, ID, Lesson, LessonComponent,
  Objective, RecentDocument, Term, Unit, CalendarEvent, Holiday, Resource, Collection, BlobInfo, LessonTemplate, Note, Todo,
} from "./types";
import * as seed from "./seed";
import { newId } from "./ids";
import { isDesktop, type WorkspaceData } from "./backend";
import { queue } from "./persist";

/**
 * The workspace as the UI sees it.
 *
 * Desktop app: SQLite (via Rust) is the source of truth. The store is filled from the database
 * at start-up and every action queues the changed entity for writing (see persist.ts), so the
 * UI stays instant while each change lands in a database transaction shortly after.
 *
 * Browser tab (vite dev, interface review only): the sample workspace lives in localStorage and
 * nothing is written to disk. The UI shows a "Preview data — not saved" badge in that mode.
 */

export interface WorkspaceState {
  years: AcademicYear[];
  terms: Term[];
  courses: Course[];
  units: Unit[];
  chapters: Chapter[];
  lessons: Lesson[];
  events: CalendarEvent[];
  holidays: Holiday[];
  deadlines: Deadline[];
  resources: Resource[];
  collections: Collection[];
  templates: LessonTemplate[];
  notes: Note[];
  todos: Todo[];
  recentDocs: RecentDocument[];
  notifications: AppNotification[];
  gradeCategories: GradeCategory[];
  gradeRows: GradeRow[];
  /** Desktop: the removable sample workspace is present. */
  hasSampleData: boolean;

  createCourse: (input: Pick<Course, "code" | "name" | "color" | "level"> & Partial<Course>) => Course;
  updateCourse: (id: ID, patch: Partial<Course>) => void;
  setCourseArchived: (id: ID, archived: boolean) => void;
  duplicateCourse: (id: ID) => Course | undefined;
  createUnit: (courseId: ID, title: string) => Unit;
  copyUnitToCourse: (unitId: ID, targetCourseId: ID) => Unit | undefined;
  createLesson: (input: { courseId: ID; title: string; unitId?: ID | null }) => Lesson;
  updateLesson: (id: ID, patch: Partial<Lesson>) => void;
  duplicateLesson: (id: ID) => Lesson | undefined;
  setLessonComponents: (id: ID, components: LessonComponent[]) => void;
  toggleDeadline: (id: ID) => void;
  /** Create or replace a deadline. */
  saveDeadline: (d: Deadline) => void;
  /** Create or replace calendar events (several at once, e.g. a series and its moved occurrence). */
  saveEvents: (events: CalendarEvent[]) => void;
  saveHolidays: (holidays: Holiday[]) => void;
  saveYear: (y: AcademicYear) => void;
  saveTerm: (t: Term) => void;
  /** Create or replace library resources (metadata, tags, collections, citation). */
  saveResources: (list: Resource[]) => void;
  /** Resources the database already holds (just imported): shown, not written again. */
  addImportedResources: (list: Resource[]) => void;
  /** Text extraction finished for a stored file (no write: the database recorded it). */
  /** Record the outcome of reading files' text, by content hash. */
  setTextStatus: (statuses: Map<string, BlobInfo["textStatus"]>) => void;
  saveCollection: (c: Collection) => void;
  /** Remove a collection; its resources stay in the library. */
  deleteCollection: (id: ID) => void;
  /** Create or replace one of the teacher's lesson templates. */
  saveTemplate: (t: LessonTemplate) => void;
  /** Remove a template; lessons made from it are unchanged. */
  deleteTemplate: (id: ID) => void;
  /** Create or replace a note (move it to the Trash with moveToTrash("note", id)). */
  saveNote: (n: Note) => void;
  saveTodos: (list: Todo[]) => void;
  deleteTodo: (id: ID) => void;
  /** Add rows read from a file (CSV import): new units, lessons, deadlines and to-dos only. */
  addImportedRows: (rows: { units: Unit[]; lessons: Lesson[]; deadlines: Deadline[]; todos: Todo[] }) => void;
  markAllNotificationsRead: () => void;
  notify: (n: Omit<AppNotification, "id" | "at" | "read">) => void;
  updateGrade: (rowId: ID, categoryId: ID, value: number | null) => void;
  /** Replace the workspace with what the database holds. */
  hydrate: (data: WorkspaceData, hasSampleData: boolean) => void;
  resetPreviewData: () => void;
}

const stamp = () => new Date().toISOString();

/** Grade sheets stay a preview (pseudonymous sample students) until the Assessments module. */
const previewExtras = () => ({
  gradeCategories: seed.seedGradeCategories,
  gradeRows: seed.seedGradeRows,
  recentDocs: isDesktop ? [] : seed.seedRecentDocs,
  notifications: isDesktop ? [] : seed.seedNotifications,
});

export function sampleWorkspace(): WorkspaceData {
  return {
    years: seed.seedYears,
    terms: seed.seedTerms,
    courses: seed.seedCourses,
    units: seed.seedUnits,
    chapters: seed.seedChapters,
    lessons: seed.seedLessons,
    events: seed.seedEvents,
    holidays: seed.seedHolidays,
    deadlines: seed.seedDeadlines,
    resources: seed.seedResources,
    collections: seed.seedCollections,
    templates: [],
    notes: seed.seedNotes,
    todos: seed.seedTodos,
  };
}

/** The sample workspace as stored in the desktop app: its year and terms are labelled as samples. */
export function labelledSampleWorkspace(): WorkspaceData {
  const s = sampleWorkspace();
  return {
    ...s,
    years: s.years.map((y) => ({ ...y, name: `${y.name} (sample)` })),
    terms: s.terms.map((t) => ({ ...t, name: `${t.name} (sample)` })),
  };
}

const emptyWorkspace = (): WorkspaceData => ({
  years: [], terms: [], courses: [], units: [], chapters: [], lessons: [], events: [], holidays: [], deadlines: [],
  resources: [], collections: [], templates: [], notes: [], todos: [],
});

/** New ids for a lesson's children, so a copy never shares rows with its source. */
function copyLessonChildren(l: Lesson, outcomeMap?: Map<ID, ID>): Pick<Lesson, "components" | "objectives"> {
  return {
    components: l.components.map((c) => ({ ...c, id: newId("lc") })),
    objectives: l.objectives.map((o): Objective => {
      const { outcomeId, ...rest } = o;
      const mapped = outcomeId && outcomeMap ? outcomeMap.get(outcomeId) : undefined;
      return mapped ? { ...rest, id: newId("ob"), outcomeId: mapped } : { ...rest, id: newId("ob") };
    }),
  };
}

const noStorage: StateStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

export const useWorkspace = create<WorkspaceState>()(
  persist(
    (set, get) => ({
      ...(isDesktop ? emptyWorkspace() : sampleWorkspace()),
      ...previewExtras(),
      hasSampleData: false,

      createCourse: (input) => {
        const course: Course = {
          id: newId("c"), description: "", termId: get().terms[0]?.id ?? null, credits: null, classSize: null,
          meetingPattern: "", sessionMinutes: 50, isMaster: false, archived: false, outcomes: [], updatedAt: stamp(),
          ...input,
        };
        set((s) => ({ courses: [...s.courses, course] }));
        queue({ op: "upsertCourse", course });
        return course;
      },

      updateCourse: (id, patch) => {
        set((s) => ({ courses: s.courses.map((c) => (c.id === id ? { ...c, ...patch, updatedAt: stamp() } : c)) }));
        const course = get().courses.find((c) => c.id === id);
        if (course) queue({ op: "upsertCourse", course });
      },

      setCourseArchived: (id, archived) => get().updateCourse(id, { archived }),

      duplicateCourse: (id) => {
        const s = get();
        const src = s.courses.find((c) => c.id === id);
        if (!src) return undefined;
        const outcomeMap = new Map<ID, ID>();
        const copy: Course = {
          ...src, id: newId("c"), name: `${src.name} (copy)`, isMaster: false, archived: false, updatedAt: stamp(),
          termId: src.isMaster ? s.terms[0]?.id ?? null : src.termId,
          outcomes: src.outcomes.map((o) => {
            const nid = newId("o");
            outcomeMap.set(o.id, nid);
            return { ...o, id: nid };
          }),
        };
        const unitMap = new Map<ID, ID>();
        const units = s.units.filter((u) => u.courseId === id).map((u) => {
          const nu = { ...u, id: newId("u"), courseId: copy.id };
          unitMap.set(u.id, nu.id);
          return nu;
        });
        const chapterMap = new Map<ID, ID>();
        const chapters = s.chapters.filter((c) => unitMap.has(c.unitId)).map((c) => {
          const nc = { ...c, id: newId("ch"), unitId: unitMap.get(c.unitId)! };
          chapterMap.set(c.id, nc.id);
          return nc;
        });
        const lessons = s.lessons.filter((l) => l.courseId === id).map((l): Lesson => ({
          ...l, ...copyLessonChildren(l, outcomeMap), id: newId("l"), courseId: copy.id,
          unitId: l.unitId ? unitMap.get(l.unitId) ?? null : null,
          chapterId: l.chapterId ? chapterMap.get(l.chapterId) ?? null : null,
          status: "draft", date: null, updatedAt: stamp(),
        }));
        set({ courses: [...s.courses, copy], units: [...s.units, ...units], chapters: [...s.chapters, ...chapters], lessons: [...s.lessons, ...lessons] });
        queue(
          { op: "upsertCourse", course: copy },
          ...units.map((unit) => ({ op: "upsertUnit" as const, unit })),
          ...chapters.map((chapter) => ({ op: "upsertChapter" as const, chapter })),
          ...lessons.map((lesson) => ({ op: "upsertLesson" as const, lesson })),
        );
        return copy;
      },

      createUnit: (courseId, title) => {
        const position = get().units.filter((u) => u.courseId === courseId).length + 1;
        const unit: Unit = { id: newId("u"), courseId, title, position };
        set((s) => ({ units: [...s.units, unit] }));
        queue({ op: "upsertUnit", unit });
        return unit;
      },

      copyUnitToCourse: (unitId, targetCourseId) => {
        const s = get();
        const src = s.units.find((u) => u.id === unitId);
        if (!src) return undefined;
        const unit: Unit = { ...src, id: newId("u"), courseId: targetCourseId, position: s.units.filter((u) => u.courseId === targetCourseId).length + 1 };
        const chMap = new Map<ID, ID>();
        const chapters = s.chapters.filter((c) => c.unitId === unitId).map((c) => {
          const nc = { ...c, id: newId("ch"), unitId: unit.id };
          chMap.set(c.id, nc.id);
          return nc;
        });
        // Outcome links point at the source course's outcomes, so they are not carried over.
        const lessons = s.lessons.filter((l) => l.unitId === unitId).map((l): Lesson => ({
          ...l, ...copyLessonChildren(l), id: newId("l"), courseId: targetCourseId, unitId: unit.id,
          chapterId: l.chapterId ? chMap.get(l.chapterId) ?? null : null,
          status: "draft", date: null, updatedAt: stamp(),
        }));
        set({ units: [...s.units, unit], chapters: [...s.chapters, ...chapters], lessons: [...s.lessons, ...lessons] });
        queue(
          { op: "upsertUnit", unit },
          ...chapters.map((chapter) => ({ op: "upsertChapter" as const, chapter })),
          ...lessons.map((lesson) => ({ op: "upsertLesson" as const, lesson })),
        );
        return unit;
      },

      createLesson: ({ courseId, title, unitId = null }) => {
        const course = get().courses.find((c) => c.id === courseId);
        const lesson: Lesson = {
          id: newId("l"), courseId, unitId, chapterId: null, title, date: null, durationMinutes: course?.sessionMinutes ?? 50,
          status: "draft", objectives: [], resources: [], updatedAt: stamp(),
          components: [
            { id: newId("lc"), kind: "intro", title: "Warm-up", minutes: 5 },
            { id: newId("lc"), kind: "lecture", title: "Lecture", minutes: 20 },
            { id: newId("lc"), kind: "activity", title: "Activity", minutes: 15 },
            { id: newId("lc"), kind: "assessment", title: "Exit ticket", minutes: 5 },
          ],
          sections: { preparation: "", introduction: "", content: "", activities: "", assessment: "", homework: "", reflection: "" },
        };
        set((s) => ({ lessons: [...s.lessons, lesson] }));
        queue({ op: "upsertLesson", lesson });
        return lesson;
      },

      updateLesson: (id, patch) => {
        set((s) => ({
          lessons: s.lessons.map((l) => {
            if (l.id !== id) return l;
            // Moving to another unit leaves the old unit's chapter.
            const movedUnit = patch.unitId !== undefined && patch.unitId !== l.unitId && patch.chapterId === undefined;
            return { ...l, ...patch, ...(movedUnit ? { chapterId: null } : {}), updatedAt: stamp() };
          }),
        }));
        const lesson = get().lessons.find((l) => l.id === id);
        if (lesson) queue({ op: "upsertLesson", lesson });
      },

      duplicateLesson: (id) => {
        const src = get().lessons.find((l) => l.id === id);
        if (!src) return undefined;
        const copy: Lesson = {
          ...src, ...copyLessonChildren(src, new Map(src.objectives.flatMap((o) => (o.outcomeId ? [[o.outcomeId, o.outcomeId]] : [])))),
          id: newId("l"), title: `${src.title} (copy)`, status: "draft", date: null, updatedAt: stamp(),
        };
        set((s) => ({ lessons: [...s.lessons, copy] }));
        queue({ op: "upsertLesson", lesson: copy });
        return copy;
      },

      setLessonComponents: (id, components) => get().updateLesson(id, { components }),

      toggleDeadline: (id) => {
        set((s) => ({ deadlines: s.deadlines.map((d) => (d.id === id ? { ...d, done: !d.done } : d)) }));
        const deadline = get().deadlines.find((d) => d.id === id);
        if (deadline) queue({ op: "upsertDeadline", deadline });
      },

      saveDeadline: (d) => {
        set((s) => ({ deadlines: s.deadlines.some((x) => x.id === d.id) ? s.deadlines.map((x) => (x.id === d.id ? d : x)) : [...s.deadlines, d] }));
        queue({ op: "upsertDeadline", deadline: d });
      },

      saveEvents: (list) => {
        const saved = list.map((e) => ({ ...e, updatedAt: stamp() }));
        set((s) => {
          const byId = new Map(saved.map((e) => [e.id, e]));
          const kept = s.events.map((e) => byId.get(e.id) ?? e);
          return { events: [...kept, ...saved.filter((e) => !s.events.some((x) => x.id === e.id))] };
        });
        queue(...saved.map((event) => ({ op: "upsertEvent" as const, event })));
      },

      saveHolidays: (list) => {
        set((s) => {
          const byId = new Map(list.map((h) => [h.id, h]));
          const kept = s.holidays.map((h) => byId.get(h.id) ?? h);
          return { holidays: [...kept, ...list.filter((h) => !s.holidays.some((x) => x.id === h.id))].sort((a, b) => a.startDate.localeCompare(b.startDate)) };
        });
        queue(...list.map((holiday) => ({ op: "upsertHoliday" as const, holiday })));
      },

      saveYear: (y) => {
        set((s) => ({ years: (s.years.some((x) => x.id === y.id) ? s.years.map((x) => (x.id === y.id ? y : x)) : [...s.years, y]).sort((a, b) => a.startDate.localeCompare(b.startDate)) }));
        queue({ op: "upsertYear", year: y });
      },

      saveTerm: (t) => {
        set((s) => ({ terms: s.terms.some((x) => x.id === t.id) ? s.terms.map((x) => (x.id === t.id ? t : x)) : [...s.terms, t] }));
        queue({ op: "upsertTerm", term: t });
      },

      saveResources: (list) => {
        const saved = list.map((r) => ({ ...r, updatedAt: stamp(), createdAt: r.createdAt || stamp() }));
        set((s) => {
          const byId = new Map(saved.map((r) => [r.id, r]));
          const kept = s.resources.map((r) => byId.get(r.id) ?? r);
          return { resources: [...saved.filter((r) => !s.resources.some((x) => x.id === r.id)), ...kept] };
        });
        queue(...saved.map((resource) => ({ op: "upsertResource" as const, resource })));
      },

      addImportedResources: (list) =>
        set((s) => ({ resources: [...list.filter((r) => !s.resources.some((x) => x.id === r.id)), ...s.resources] })),

      setTextStatus: (statuses) =>
        set((s) => ({
          resources: s.resources.map((r) => {
            const textStatus = r.blob && statuses.get(r.blob.sha256);
            return r.blob && textStatus && textStatus !== r.blob.textStatus ? { ...r, blob: { ...r.blob, textStatus } } : r;
          }),
        })),

      saveCollection: (c) => {
        set((s) => ({ collections: s.collections.some((x) => x.id === c.id) ? s.collections.map((x) => (x.id === c.id ? c : x)) : [...s.collections, c] }));
        queue({ op: "upsertCollection", collection: c });
      },

      deleteCollection: (id) => {
        const members = get().resources.filter((r) => r.collectionIds.includes(id)).map((r) => ({ ...r, collectionIds: r.collectionIds.filter((c) => c !== id) }));
        set((s) => ({
          collections: s.collections.filter((c) => c.id !== id),
          resources: s.resources.map((r) => members.find((m) => m.id === r.id) ?? r),
        }));
        // Members are saved without the collection first, so a batch never names a deleted collection.
        queue(...members.map((resource) => ({ op: "upsertResource" as const, resource })), { op: "deleteCollection", id });
      },

      saveTemplate: (t) => {
        const saved = { ...t, builtIn: undefined, updatedAt: stamp() };
        set((s) => ({ templates: s.templates.some((x) => x.id === t.id) ? s.templates.map((x) => (x.id === t.id ? saved : x)) : [...s.templates, saved] }));
        queue({ op: "upsertTemplate", template: saved });
      },

      deleteTemplate: (id) => {
        set((s) => ({ templates: s.templates.filter((t) => t.id !== id) }));
        queue({ op: "deleteTemplate", id });
      },

      saveNote: (n) => {
        const saved = { ...n, updatedAt: stamp(), createdAt: n.createdAt || stamp() };
        set((s) => ({ notes: [saved, ...s.notes.filter((x) => x.id !== n.id)] }));
        queue({ op: "upsertNote", note: saved });
      },

      saveTodos: (list) => {
        const saved = list.map((t) => ({ ...t, createdAt: t.createdAt || stamp() }));
        set((s) => {
          const byId = new Map(saved.map((t) => [t.id, t]));
          return { todos: [...s.todos.map((t) => byId.get(t.id) ?? t), ...saved.filter((t) => !s.todos.some((x) => x.id === t.id))] };
        });
        queue(...saved.map((todo) => ({ op: "upsertTodo" as const, todo })));
      },

      deleteTodo: (id) => {
        set((s) => ({ todos: s.todos.filter((t) => t.id !== id) }));
        queue({ op: "deleteTodo", id });
      },

      addImportedRows: ({ units, lessons, deadlines, todos }) => {
        const at = stamp();
        const ls = lessons.map((l) => ({ ...l, updatedAt: at }));
        const ts = todos.map((t) => ({ ...t, createdAt: t.createdAt || at }));
        set((s) => ({
          units: [...s.units, ...units],
          lessons: [...s.lessons, ...ls],
          deadlines: [...s.deadlines, ...deadlines],
          todos: [...s.todos, ...ts],
        }));
        queue(
          ...units.map((unit) => ({ op: "upsertUnit" as const, unit })),
          ...ls.map((lesson) => ({ op: "upsertLesson" as const, lesson })),
          ...deadlines.map((deadline) => ({ op: "upsertDeadline" as const, deadline })),
          ...ts.map((todo) => ({ op: "upsertTodo" as const, todo })),
        );
      },

      markAllNotificationsRead: () => set((s) => ({ notifications: s.notifications.map((n) => ({ ...n, read: true })) })),

      notify: (n) =>
        set((s) => ({ notifications: [{ ...n, id: newId("n"), at: stamp(), read: false }, ...s.notifications].slice(0, 30) })),

      updateGrade: (rowId, categoryId, value) =>
        set((s) => ({
          gradeRows: s.gradeRows.map((r) => (r.id === rowId ? { ...r, scores: { ...r.scores, [categoryId]: value } } : r)),
        })),

      hydrate: (data, hasSampleData) => set({ ...data, hasSampleData }),

      resetPreviewData: () => set({ ...sampleWorkspace(), ...previewExtras() }),
    }),
    {
      name: "edudesk.preview.workspace.v1",
      // The desktop app never keeps workspace data in the webview's storage.
      storage: createJSONStorage(() => (isDesktop ? noStorage : localStorage)),
      version: 4,
      // Older previews lack the library or the workspace; the preview simply starts again from the sample.
      migrate: () => ({ ...sampleWorkspace(), ...previewExtras() }) as unknown as WorkspaceState,
      partialize: (s) => ({
        years: s.years, terms: s.terms, courses: s.courses, units: s.units, chapters: s.chapters, lessons: s.lessons,
        events: s.events, holidays: s.holidays, deadlines: s.deadlines, resources: s.resources, collections: s.collections,
        templates: s.templates, notes: s.notes, todos: s.todos,
        recentDocs: s.recentDocs, notifications: s.notifications,
        gradeCategories: s.gradeCategories, gradeRows: s.gradeRows,
      }),
    },
  ),
);

/** The first master course, if any (the "master library" shortcuts use it). */
export function useMasterCourseId(): ID | undefined {
  return useWorkspace((s) => s.courses.find((c) => c.isMaster && !c.archived)?.id);
}
