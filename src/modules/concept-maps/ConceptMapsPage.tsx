import { BookOpenCheck, Copy, Plus, Trash2, Workflow } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Badge, Button, EmptyState, Field, inputCls, PageHeader, Toggle } from "@/components/ui";
import { conceptMapsApi, previewTrashMap } from "@/core/conceptmaps/api";
import { fromCoursePlan } from "@/core/conceptmaps/graph";
import type { MapMeta } from "@/core/conceptmaps/types";
import { api, errorMessage, isDesktop } from "@/core/data/backend";
import { track } from "@/core/data/persist";
import { useWorkspace } from "@/core/data/store";
import { useUI } from "@/core/state/ui";
import { useActiveCourses } from "@/modules/ai-modules/shared";
import { showToast } from "@/shell/Toasts";
import { ConceptMapEditor } from "./ConceptMapEditor";

export function ConceptMapsPage() {
  const params = useUI((s) => s.route.params);
  if (params?.mapId) return <ConceptMapEditor key={params.mapId} id={params.mapId} />;
  return <MapList initialCourse={params?.courseId ?? ""} />;
}

function MapList({ initialCourse }: { initialCourse: string }) {
  const navigate = useUI((s) => s.navigate);
  const courses = useActiveCourses();
  const [courseId, setCourseId] = useState(initialCourse);
  const [maps, setMaps] = useState<MapMeta[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const reload = useCallback(async () => {
    try {
      setMaps(await conceptMapsApi.list(null));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  const shown = useMemo(() => (maps ?? []).filter((m) => !courseId || (courseId === "none" ? !m.courseId : m.courseId === courseId)), [maps, courseId]);
  const courseName = (id: string | null) => {
    const c = id ? courses.find((x) => x.id === id) : undefined;
    return c ? [c.code, c.name].filter(Boolean).join(" · ") : id ? "Archived course" : "No course";
  };

  const addSample = async () => {
    try {
      const n = await track(() => conceptMapsApi.addSamples());
      await reload();
      showToast({ message: n ? "Added a sample map: cellular respiration." : "There is no sample course, or it already has a map." });
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };
  const duplicate = async (m: MapMeta) => {
    try {
      const copy = await track(() => conceptMapsApi.duplicate(m.id));
      await reload();
      showToast({ message: `Made "${copy.title}".`, action: { label: "Open", run: () => navigate("concept-maps", { mapId: copy.id }) } });
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };
  const trash = async (m: MapMeta) => {
    try {
      if (isDesktop) await track(() => api.trash("concept_map", m.id));
      else previewTrashMap(m.id, true);
      await reload();
      showToast({
        message: `Moved "${m.title}" to the Trash.`,
        action: {
          label: "Undo",
          run: () => {
            void (async () => {
              if (isDesktop) await track(() => api.trashRestore("concept_map", m.id));
              else previewTrashMap(m.id, false);
              await reload();
            })().catch((e) => showToast({ message: errorMessage(e) }));
          },
        },
      });
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  return (
    <div className="mx-auto max-w-[1180px] px-6 py-6">
      <PageHeader
        eyebrow="Module · preview"
        title="Concept Map Builder"
        subtitle="Draw how the ideas of a topic connect: concepts, the links between them and what each link means. Start empty or from a course plan."
        actions={<>
          {maps && !maps.some((m) => m.isSample) && <Button icon={BookOpenCheck} onClick={() => void addSample()}>Add sample map</Button>}
          <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>New map</Button>
        </>}
      />
      <div className="mb-4 flex items-end gap-3">
        <Field label="Course">
          <select className={inputCls("w-64")} value={courseId} onChange={(e) => setCourseId(e.target.value)}>
            <option value="">All maps</option>
            {courses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
            <option value="none">Maps with no course</option>
          </select>
        </Field>
      </div>
      {error && <p className="mb-3 text-[13px] text-danger">{error}</p>}
      {maps && shown.length === 0 ? (
        <EmptyState icon={Workflow} title={maps.length ? "No maps for this course" : "No concept maps yet"}
          action={<Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>New map</Button>}>
          A map can start empty, or from a course's units, chapters and lessons.
        </EmptyState>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((m) => (
            <li key={m.id} className="flex flex-col rounded-xl border border-line bg-surface p-4">
              <button type="button" className="min-w-0 text-left" onClick={() => navigate("concept-maps", { mapId: m.id })}>
                <div className="flex items-center gap-2">
                  <Workflow size={15} className="shrink-0 text-accent" />
                  <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-fg hover:underline">{m.title}</span>
                  {m.isSample && <Badge>Sample</Badge>}
                </div>
                <div className="mt-1 truncate text-xs text-muted">{courseName(m.courseId)}</div>
                {m.description && <div className="mt-1.5 line-clamp-2 text-xs text-subtle">{m.description}</div>}
              </button>
              <div className="mt-auto flex items-center gap-1 pt-3 text-[11px] text-subtle">
                <span className="flex-1">{m.nodeCount} concept{m.nodeCount === 1 ? "" : "s"} · {new Date(m.updatedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
                <Button size="sm" variant="ghost" icon={Copy} onClick={() => void duplicate(m)}>Duplicate</Button>
                <Button size="sm" variant="ghost" icon={Trash2} aria-label={`Move ${m.title} to the Trash`} onClick={() => void trash(m)} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {creating && <NewMapDialog initialCourse={courseId && courseId !== "none" ? courseId : courses[0]?.id ?? ""} onClose={() => setCreating(false)} />}
    </div>
  );
}

function NewMapDialog({ initialCourse, onClose }: { initialCourse: string; onClose: () => void }) {
  const navigate = useUI((s) => s.navigate);
  const courses = useActiveCourses();
  const units = useWorkspace((s) => s.units);
  const chapters = useWorkspace((s) => s.chapters);
  const lessons = useWorkspace((s) => s.lessons);
  const [title, setTitle] = useState("");
  const [courseId, setCourseId] = useState(initialCourse);
  const [start, setStart] = useState<"empty" | "plan">("empty");
  const [withLessons, setWithLessons] = useState(true);
  const [busy, setBusy] = useState(false);
  const course = courses.find((c) => c.id === courseId);
  const planSize = course ? units.filter((u) => u.courseId === course.id).length : 0;

  const create = async () => {
    setBusy(true);
    try {
      const graph = start === "plan" && course ? fromCoursePlan(course, { units, chapters, lessons }, { lessons: withLessons }) : { nodes: [], edges: [] };
      const m = await track(() => conceptMapsApi.create({
        title: title.trim() || (start === "plan" && course ? `${course.code || course.name} course plan` : "Untitled map"),
        description: "", courseId: courseId || null, curriculumNodeId: null, ...graph,
      }));
      onClose();
      navigate("concept-maps", { mapId: m.id });
    } catch (e) {
      showToast({ message: errorMessage(e) });
      setBusy(false);
    }
  };

  return (
    <Dialog title="New concept map" onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy || (start === "plan" && !course)} onClick={() => void create()}>Create</Button></>}>
      <div className="space-y-4">
        <Field label="Title">
          <input className={inputCls()} value={title} maxLength={200} placeholder={start === "plan" ? "Course plan" : "Untitled map"} onChange={(e) => setTitle(e.target.value)} autoFocus />
        </Field>
        <Field label="Course">
          <select className={inputCls()} value={courseId} onChange={(e) => setCourseId(e.target.value)}>
            <option value="">No course</option>
            {courses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
          </select>
        </Field>
        <div>
          <div className="mb-1.5 text-xs font-medium text-muted">Start</div>
          <div className="space-y-1.5 text-[13px] text-fg">
            <label className="flex items-center gap-2"><input type="radio" checked={start === "empty"} onChange={() => setStart("empty")} />Empty</label>
            <label className="flex items-center gap-2"><input type="radio" checked={start === "plan"} disabled={!course} onChange={() => setStart("plan")} />From the course plan (units and chapters{course ? `, ${planSize} unit${planSize === 1 ? "" : "s"}` : ""})</label>
          </div>
          {start === "plan" && <div className="mt-2"><Toggle checked={withLessons} onChange={setWithLessons} label="Include the lessons" /></div>}
        </div>
      </div>
    </Dialog>
  );
}
