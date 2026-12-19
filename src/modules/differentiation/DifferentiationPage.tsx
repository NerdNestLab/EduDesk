import clsx from "clsx";
import { AlertTriangle, BookOpenCheck, Columns2, FileDown, LoaderCircle, NotebookPen, PencilLine, Plus, RefreshCw, SlidersHorizontal, Sparkles, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Badge, Button, Card, EmptyState, Field, inputCls, PageHeader, Tabs } from "@/components/ui";
import { api, errorMessage, isDesktop } from "@/core/data/backend";
import { track } from "@/core/data/persist";
import { useWorkspace } from "@/core/data/store";
import type { Lesson } from "@/core/data/types";
import { differentiationApi, previewTrashAdaptation } from "@/core/differentiation/api";
import { adaptationDocument, emptyContent, fromLesson, lessonHash, LEVELS } from "@/core/differentiation/logic";
import type { Adaptation, AdaptationLevel, AdaptationMeta } from "@/core/differentiation/types";
import { defaultPaper, safeFileName, type ExportFormat, type Paper } from "@/core/export/document";
import { useUI } from "@/core/state/ui";
import { useActiveCourses } from "@/modules/ai-modules/shared";
import { showToast } from "@/shell/Toasts";
import { AiDraftPanel, AiDraftView } from "./AiDraft";
import { CompareView } from "./Compare";
import { AdaptationForm, useAdaptationDraft } from "./Editor";

export const LEVEL_TONE: Record<AdaptationLevel, "info" | "spark" | "success" | "neutral"> = {
  support: "info", extension: "spark", language: "success", custom: "neutral",
};

export function DifferentiationPage() {
  const params = useUI((s) => s.route.params);
  const courses = useActiveCourses();
  const lessons = useWorkspace((s) => s.lessons);
  const initial = lessons.find((l) => l.id === params?.lessonId);
  const [courseId, setCourseId] = useState(initial?.courseId ?? courses[0]?.id ?? "");
  const [lessonId, setLessonId] = useState(initial?.id ?? "");
  useEffect(() => {
    const l = params?.lessonId ? useWorkspace.getState().lessons.find((x) => x.id === params.lessonId) : undefined;
    if (l) {
      setCourseId(l.courseId);
      setLessonId(l.id);
    }
  }, [params?.lessonId]);
  const courseLessons = useMemo(
    () => lessons.filter((l) => l.courseId === courseId).sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999") || a.title.localeCompare(b.title)),
    [lessons, courseId],
  );
  const lesson = lessons.find((l) => l.id === lessonId && l.courseId === courseId);

  return (
    <div className="mx-auto max-w-[1280px] px-6 py-6">
      <PageHeader
        eyebrow="Module · preview"
        title="Differentiated Instruction"
        subtitle="Separate versions of a lesson for students who need more support, an extension, or language support. The original lesson is never changed."
      />
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <Field label="Course">
          <select className={inputCls("w-64")} value={courseId} onChange={(e) => { setCourseId(e.target.value); setLessonId(""); }}>
            {courses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
          </select>
        </Field>
        <Field label="Lesson">
          <select className={inputCls("w-80")} value={lesson?.id ?? ""} onChange={(e) => setLessonId(e.target.value)}>
            <option value="">Choose a lesson…</option>
            {courseLessons.map((l) => <option key={l.id} value={l.id}>{l.title || "Untitled lesson"}{l.date ? ` · ${l.date.slice(0, 10)}` : ""}</option>)}
          </select>
        </Field>
      </div>
      {lesson ? <LessonAdaptations key={lesson.id} lesson={lesson} initialId={params?.adaptationId ?? null} /> : (
        <EmptyState icon={SlidersHorizontal} title="Choose a lesson">
          Its adaptations are listed here. Start one from a copy of the lesson, from scratch, or (in the desktop app, with an AI provider) from an AI draft you check first.
        </EmptyState>
      )}
    </div>
  );
}

type View = { kind: "adaptation"; id: string } | { kind: "draft"; analysisId: string } | null;

function LessonAdaptations({ lesson, initialId }: { lesson: Lesson; initialId: string | null }) {
  const navigate = useUI((s) => s.navigate);
  const [list, setList] = useState<AdaptationMeta[] | null>(null);
  const [view, setView] = useState<View>(initialId ? { kind: "adaptation", id: initialId } : null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const l = await differentiationApi.list({ lessonId: lesson.id });
      setList(l);
      setError(null);
      return l;
    } catch (e) {
      setError(errorMessage(e));
      return null;
    }
  }, [lesson.id]);
  useEffect(() => {
    void reload().then((l) => {
      if (l && !initialId && l[0]) setView((v) => v ?? { kind: "adaptation", id: l[0]!.id });
    });
  }, [reload]); // eslint-disable-line react-hooks/exhaustive-deps

  const addSamples = async () => {
    try {
      const n = await track(() => differentiationApi.addSamples());
      const l = await reload();
      if (n === 0) showToast({ message: "There is no sample lesson with objectives to adapt, or it already has adaptations." });
      else {
        showToast({ message: `Added ${n} sample adaptations to a sample lesson.` });
        const first = l?.[0] ?? (await differentiationApi.list({})).find((a) => a.isSample);
        if (first && first.lessonId !== lesson.id) navigate("differentiation", { lessonId: first.lessonId, adaptationId: first.id });
      }
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  const opened = async (a: Adaptation) => {
    await reload();
    setView({ kind: "adaptation", id: a.id });
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
      <div className="min-w-0 space-y-4">
        <Card title="Versions" icon={SlidersHorizontal}>
          <ul className="space-y-1">
            <li>
              <button type="button" onClick={() => navigate("lessons", { lessonId: lesson.id })}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] text-muted hover:bg-hover hover:text-fg">
                <NotebookPen size={14} className="shrink-0" />
                <span className="min-w-0 flex-1 truncate">The lesson itself</span>
                <span className="text-[11px] text-subtle">Open</span>
              </button>
            </li>
            {(list ?? []).map((a) => (
              <li key={a.id}>
                <button type="button" onClick={() => setView({ kind: "adaptation", id: a.id })}
                  className={clsx("flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] transition-colors",
                    view?.kind === "adaptation" && view.id === a.id ? "bg-accent-soft text-accent" : "text-fg hover:bg-hover")}>
                  <span className="min-w-0 flex-1 truncate">{a.title}</span>
                  {a.source === "ai" && <Sparkles size={12} className="shrink-0 text-spark" aria-label="From an AI draft" />}
                  <Badge tone={LEVEL_TONE[a.level]}>{LEVELS[a.level].short}</Badge>
                </button>
              </li>
            ))}
          </ul>
          {error && <p className="mt-2 text-xs text-danger">{error}</p>}
          {list && list.length === 0 && <p className="mt-2 px-2 text-xs text-muted">No adaptations of this lesson yet.</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="primary" icon={Plus} onClick={() => setCreating(true)}>New adaptation</Button>
            {list && list.length === 0 && <Button size="sm" variant="ghost" icon={BookOpenCheck} onClick={() => void addSamples()}>Add samples</Button>}
          </div>
        </Card>
        <AiDraftPanel lesson={lesson} current={view?.kind === "draft" ? view.analysisId : null} onOpen={(analysisId) => setView({ kind: "draft", analysisId })} />
      </div>
      <div className="min-w-0">
        {view?.kind === "adaptation" ? (
          <AdaptationView key={view.id} id={view.id} lesson={lesson} onChanged={() => void reload()}
            onGone={() => { void reload().then((l) => setView(l?.[0] ? { kind: "adaptation", id: l[0].id } : null)); }} />
        ) : view?.kind === "draft" ? (
          <AiDraftView key={view.analysisId} analysisId={view.analysisId} lesson={lesson} onAccepted={(a) => void opened(a)} onDiscarded={() => setView(null)} />
        ) : (
          <EmptyState icon={SlidersHorizontal} title="No adaptation open"
            action={<Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>New adaptation</Button>}>
            Make a version of “{lesson.title || "this lesson"}” for a group of students.
          </EmptyState>
        )}
      </div>
      {creating && <NewAdaptationDialog lesson={lesson} onClose={() => setCreating(false)} onCreated={(a) => { setCreating(false); void opened(a); }} />}
    </div>
  );
}

function NewAdaptationDialog({ lesson, onClose, onCreated }: { lesson: Lesson; onClose: () => void; onCreated: (a: Adaptation) => void }) {
  const [level, setLevel] = useState<AdaptationLevel>("support");
  const [title, setTitle] = useState<string | null>(null);
  const [start, setStart] = useState<"lesson" | "empty">("lesson");
  const [busy, setBusy] = useState(false);
  const shownTitle = title ?? LEVELS[level].label;

  const create = async () => {
    setBusy(true);
    try {
      const a = await track(() => differentiationApi.create({
        lessonId: lesson.id, level, title: shownTitle, source: start === "lesson" ? "lesson" : "manual",
        lessonHash: lessonHash(lesson), content: start === "lesson" ? fromLesson(lesson) : emptyContent(),
      }));
      onCreated(a);
    } catch (e) {
      showToast({ message: errorMessage(e) });
      setBusy(false);
    }
  };

  return (
    <Dialog title="New adaptation" onClose={onClose} width={560}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy || !shownTitle.trim()} onClick={() => void create()}>Create</Button></>}>
      <div className="space-y-4">
        <div>
          <div className="mb-1.5 text-xs font-medium text-muted">For</div>
          <div className="grid grid-cols-2 gap-2">
            {(Object.keys(LEVELS) as AdaptationLevel[]).map((l) => (
              <button key={l} type="button" onClick={() => setLevel(l)} aria-pressed={level === l}
                className={clsx("rounded-lg border px-3 py-2 text-left transition-colors", level === l ? "border-accent bg-accent-soft" : "border-line hover:bg-hover")}>
                <div className="text-[13px] font-medium text-fg">{LEVELS[l].label}</div>
                <div className="text-[11px] text-muted">{LEVELS[l].hint}</div>
              </button>
            ))}
          </div>
        </div>
        <Field label="Name">
          <input className={inputCls()} value={shownTitle} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
        </Field>
        <div>
          <div className="mb-1.5 text-xs font-medium text-muted">Start from</div>
          <div className="flex gap-4 text-[13px] text-fg">
            <label className="flex items-center gap-2"><input type="radio" checked={start === "lesson"} onChange={() => setStart("lesson")} />A copy of the lesson</label>
            <label className="flex items-center gap-2"><input type="radio" checked={start === "empty"} onChange={() => setStart("empty")} />An empty page</label>
          </div>
          <p className="mt-1.5 text-[11px] text-subtle">Either way the lesson itself stays as it is.</p>
        </div>
      </div>
    </Dialog>
  );
}

function AdaptationView({ id, lesson, onChanged, onGone }: { id: string; lesson: Lesson; onChanged: () => void; onGone: () => void }) {
  const course = useWorkspace((s) => s.courses.find((c) => c.id === lesson.courseId));
  const d = useAdaptationDraft(id, onChanged);
  const [tab, setTab] = useState<"edit" | "compare">("edit");
  const [exporting, setExporting] = useState(false);
  const hash = useMemo(() => lessonHash(lesson), [lesson]);

  if (d.error && !d.saved) return <EmptyState icon={AlertTriangle} title="This adaptation could not be opened">{d.error}</EmptyState>;
  if (!d.saved || !d.draft) return <div className="flex items-center gap-2 p-6 text-[13px] text-muted"><LoaderCircle size={15} className="animate-spin" />Opening…</div>;
  const a = d.saved;
  const changed = !!a.lessonHash && a.lessonHash !== hash;

  const trash = async () => {
    try {
      await d.flush();
      if (isDesktop) await track(() => api.trash("adaptation", a.id));
      else previewTrashAdaptation(a.id, true);
      onGone();
      showToast({
        message: `Moved "${a.title}" to the Trash.`,
        action: {
          label: "Undo",
          run: () => {
            void (async () => {
              if (isDesktop) await track(() => api.trashRestore("adaptation", a.id));
              else previewTrashAdaptation(a.id, false);
              onChanged();
            })().catch((e) => showToast({ message: errorMessage(e) }));
          },
        },
      });
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="min-w-0 flex-1 truncate text-[17px] font-semibold text-fg">{d.draft.title || "Untitled adaptation"}</h2>
        <span className="text-[11px] text-subtle" aria-live="polite">{d.status === "saving" ? "Saving…" : d.status === "dirty" ? "Changed" : d.status === "error" ? "Not saved" : "Saved"}</span>
        <Button size="sm" icon={FileDown} onClick={() => setExporting(true)}>Export</Button>
        <Button size="sm" variant="ghost" icon={Trash2} onClick={() => void trash()}>Move to Trash</Button>
      </div>
      {changed && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/40 bg-warning/8 px-3 py-2 text-[13px] text-fg">
          <RefreshCw size={14} className="shrink-0 text-warning" />
          <span className="min-w-0 flex-1">The lesson has changed since this version was made or last checked.</span>
          <Button size="sm" variant="ghost" icon={Columns2} onClick={() => setTab("compare")}>Compare</Button>
          <Button size="sm" onClick={() => d.markUpToDate(hash)}>Mark as up to date</Button>
        </div>
      )}
      <Tabs tabs={[{ id: "edit", label: "Edit", icon: PencilLine }, { id: "compare", label: "Compare with the lesson", icon: Columns2 }]} value={tab} onChange={setTab} />
      {tab === "edit" ? <AdaptationForm draft={d.draft} onChange={d.update} lesson={lesson} /> : <CompareView draft={d.draft} lesson={lesson} />}
      {exporting && <ExportDialog title={d.draft.title} onClose={() => setExporting(false)}
        build={(paper) => adaptationDocument(d.draft!, lesson, { course }, paper)}
        name={[course?.code, lesson.title || "Lesson", d.draft.title].filter(Boolean).join(" ")} />}
    </div>
  );
}

function ExportDialog({ title, name, build, onClose }: { title: string; name: string; build: (paper: Paper) => ReturnType<typeof adaptationDocument>; onClose: () => void }) {
  const [format, setFormat] = useState<ExportFormat>("pdf");
  const [paper, setPaper] = useState<Paper>(defaultPaper());
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const saved = await api.exportDocument(build(paper), format, safeFileName(name, format));
      if (saved) {
        onClose();
        showToast({ message: `Saved ${saved.name}.`, action: { label: "Open", run: () => void api.openExported(saved.path).catch((e) => showToast({ message: errorMessage(e) })) } });
      }
    } catch (e) {
      showToast({ message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title={`Export “${title}”`} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" icon={busy ? LoaderCircle : FileDown} disabled={busy || !isDesktop} onClick={() => void run()}>{busy ? "Saving…" : "Save"}</Button></>}>
      <div className="flex flex-wrap gap-3">
        <Field label="Format">
          <select className={inputCls("w-40")} value={format} onChange={(e) => setFormat(e.target.value as ExportFormat)}>
            <option value="pdf">PDF</option>
            <option value="docx">Word (.docx)</option>
          </select>
        </Field>
        <Field label="Paper">
          <select className={inputCls("w-40")} value={paper} onChange={(e) => setPaper(e.target.value as Paper)}>
            <option value="a4">A4</option>
            <option value="us-letter">US Letter</option>
          </select>
        </Field>
      </div>
      <p className="mt-3 text-[12px] text-muted">Objectives, timeline, sections and strategies of this version. Student names are not part of it.</p>
      {!isDesktop && <p className="mt-2 text-[12px] text-subtle">Exporting works in the desktop app.</p>}
    </Dialog>
  );
}

