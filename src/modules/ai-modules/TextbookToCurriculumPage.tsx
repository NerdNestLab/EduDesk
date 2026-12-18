import clsx from "clsx";
import { AlertTriangle, BookOpenText, Check, FileSearch, FolderPlus, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Badge, Button, Card, Field, inputCls, PageHeader } from "@/components/ui";
import { aiApi, type Analysis, type PageStatus, type SourceInfo, type TextbookResult } from "@/core/ai/api";
import { errorMessage } from "@/core/data/backend";
import { useWorkspace } from "@/core/data/store";
import { useUI } from "@/core/state/ui";
import { showToast } from "@/shell/Toasts";
import { defaultTextbookSelection, textbookPlan, type TextbookSelection } from "./apply";
import { AiGate, AiResultNote, AnalysisList, RunStatus, SourcePicker, useAnalyses, useAnalysisRun, type PageRange, useActiveCourses } from "./shared";

export function TextbookToCurriculumPage() {
  const params = useUI((s) => s.route.params);
  return (
    <div className="mx-auto max-w-[1180px] px-6 py-6">
      <PageHeader
        eyebrow="AI module · preview"
        title="Textbook → Curriculum"
        subtitle="Propose units and class sessions from a textbook in your library. Page ranges and key concepts are checked against the book; you choose what to create."
      />
      <AiGate what="Textbook → Curriculum">
        <TextbookWorkspace initialResource={params?.resourceId ?? null} />
      </AiGate>
    </div>
  );
}

function TextbookWorkspace({ initialResource }: { initialResource: string | null }) {
  const courses = useActiveCourses();
  const [resourceId, setResourceId] = useState<string | null>(initialResource);
  const [info, setInfo] = useState<SourceInfo | null>(null);
  const [range, setRange] = useState<PageRange | null>(null);
  const [courseId, setCourseId] = useState(courses[0]?.id ?? "");
  const [current, setCurrent] = useState<Analysis<TextbookResult> | null>(null);
  const [version, setVersion] = useState(0);
  const history = useAnalyses<TextbookResult>("textbook", { resourceId }, version);

  useEffect(() => setCurrent(null), [resourceId]);

  const { run, start, stop, retry, dialog } = useAnalysisRun(async (id) => {
    try {
      setCurrent(await aiApi.analysis<TextbookResult>(id));
      setVersion((v) => v + 1);
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  });
  const running = run.phase === "running";

  const analyse = () => {
    if (!resourceId || !range) return;
    void start({
      task: "textbook.extract",
      prompt: "Propose units and class sessions for these textbook pages.",
      analysis: { kind: "textbook", resourceId, courseId: courseId || null, fromPage: range.from, toPage: range.to },
    });
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[360px_minmax(0,1fr)]">
      <div className="space-y-4">
        <Card title="Textbook" icon={BookOpenText}>
          <div className="space-y-4">
            <SourcePicker resourceId={resourceId} onResource={setResourceId} info={info} onInfo={setInfo} range={range} onRange={setRange} kindHint="a textbook" disabled={running} />
            {info && info.pageKind !== "none" && (
              <>
                <Field label="For course" hint="Its level guides the proposal. You pick the course again before anything is created.">
                  <select className={inputCls()} value={courseId} disabled={running} onChange={(e) => setCourseId(e.target.value)}>
                    <option value="">No particular course</option>
                    {courses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
                  </select>
                </Field>
                <Button variant="primary" icon={Sparkles} className="w-full" disabled={running || !range} onClick={analyse}>
                  Propose units {range && info.pageKind === "pages" ? `for pages ${range.from + info.offset}–${range.to + info.offset}` : ""}
                </Button>
                <p className="text-[11px] text-subtle">Tip: one or a few chapters at a time give better proposals than a whole book.</p>
              </>
            )}
            <AnalysisList list={history} current={current?.id ?? null} onOpen={(a) => setCurrent(a)} />
          </div>
        </Card>
      </div>
      <div className="min-w-0 space-y-4">
        <RunStatus run={run} onStop={stop} onRetry={retry} working="Reading the chapters and checking page ranges and concepts…" />
        {current ? (
          <PlanView key={current.id} analysis={current} courseId={courseId} onChanged={() => setVersion((v) => v + 1)} onDiscarded={() => { setCurrent(null); setVersion((v) => v + 1); }} />
        ) : (
          !running && (
            <div className="rounded-xl border border-dashed border-line px-6 py-12 text-center text-[13px] text-muted">
              <FileSearch size={22} className="mx-auto mb-2 text-subtle" />
              Choose a textbook and its pages (a chapter found in the file sets them in one click), then <strong className="text-fg">Propose units</strong>.
            </div>
          )
        )}
      </div>
      {dialog}
    </div>
  );
}

function PageBadge({ status, pages }: { status: PageStatus; pages: string }) {
  if (status === "ok") return <Badge>pp. {pages.replace("-", "–")}</Badge>;
  if (status === "missing") return <Badge tone="warning">No pages given</Badge>;
  return <Badge tone="danger"><AlertTriangle size={11} />pp. {pages}: outside the pages sent</Badge>;
}

function PlanView({ analysis, courseId: initialCourse, onChanged, onDiscarded }: {
  analysis: Analysis<TextbookResult>; courseId: string; onChanged: () => void; onDiscarded: () => void;
}) {
  const r = analysis.content;
  const src = analysis.source;
  const courses = useActiveCourses();
  const createUnit = useWorkspace((s) => s.createUnit);
  const createLesson = useWorkspace((s) => s.createLesson);
  const updateLesson = useWorkspace((s) => s.updateLesson);
  const navigate = useUI((s) => s.navigate);
  const [sel, setSel] = useState<TextbookSelection>(() => defaultTextbookSelection(r));
  const [courseId, setCourseId] = useState(analysis.courseId ?? initialCourse ?? courses[0]?.id ?? "");
  const [confirm, setConfirm] = useState(false);

  const plan = useMemo(
    () => (analysis.resourceId ? textbookPlan(r, sel, analysis.resourceId, src?.pageKind === "parts") : []),
    [r, sel, analysis.resourceId, src?.pageKind],
  );
  const lessonCount = plan.reduce((n, u) => n + u.lessons.length, 0);
  const concepts = r.units.flatMap((u) => u.conceptChecks);
  const missing = concepts.filter((c) => !c.found).length;
  const course = courses.find((c) => c.id === courseId);

  const toggleUnit = (i: number) => setSel((s) => {
    const on = !s.units[i];
    return { units: s.units.map((v, j) => (j === i ? on : v)), lessons: s.lessons.map((ls, j) => (j === i ? ls.map(() => on) : ls)) };
  });
  const toggleLesson = (i: number, k: number) => setSel((s) => {
    const lessons = s.lessons.map((ls, j) => (j === i ? ls.map((v, m) => (m === k ? !v : v)) : ls));
    return { units: s.units.map((v, j) => (j === i ? v || !!lessons[i]?.some(Boolean) : v)), lessons };
  });

  const create = () => {
    if (!course) return;
    for (const u of plan) {
      const unit = createUnit(course.id, u.title);
      for (const l of u.lessons) {
        const lesson = createLesson({ courseId: course.id, title: l.title, unitId: unit.id });
        updateLesson(lesson.id, { objectives: l.objectives, resources: l.resources });
      }
    }
    setConfirm(false);
    void aiApi.setAnalysisStatus(analysis.id, "applied").then(onChanged, () => undefined);
    showToast({
      message: `Created ${plan.length} unit${plan.length === 1 ? "" : "s"} and ${lessonCount} lesson${lessonCount === 1 ? "" : "s"} in ${course.code}.`,
      action: { label: "Open course", run: () => navigate("courses", { courseId: course.id, tab: "curriculum" }) },
    });
  };

  const discard = async () => {
    try {
      await aiApi.setAnalysisStatus(analysis.id, "discarded");
      onDiscarded();
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  return (
    <div className="space-y-4">
      <AiResultNote>
        {r.units.length} unit{r.units.length === 1 ? "" : "s"} proposed from {src?.label ?? "the book"}.
        {concepts.length > 0 && <> {concepts.length - missing} of {concepts.length} key concepts were found on their pages{missing ? `; ${missing} could not be found and may be invented` : ""}.</>}
        {" "}Ranges outside the pages sent start unticked.
      </AiResultNote>

      <Card title={src?.title ?? analysis.title} icon={BookOpenText} actions={<Button size="sm" variant="ghost" icon={Trash2} onClick={() => void discard()}>Discard</Button>}>
        <ul className="space-y-3">
          {r.units.map((u, i) => (
            <li key={i} className={clsx("rounded-xl border p-3", sel.units[i] ? "border-line bg-surface" : "border-line/60 bg-surface-2/50")}>
              <label className="flex cursor-pointer items-start gap-2.5">
                <input type="checkbox" className="mt-1" checked={sel.units[i]} onChange={() => toggleUnit(i)} aria-label={`Keep unit ${u.title}`} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[14px] font-semibold text-fg">{u.title}</span>
                    <PageBadge status={u.pageStatus} pages={u.pages} />
                  </div>
                  {u.summary && <div className="mt-0.5 text-xs text-muted">{u.summary}</div>}
                </div>
              </label>
              {u.conceptChecks.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1 pl-6">
                  {u.conceptChecks.map((c) => (
                    <Badge key={c.term} tone={c.found ? "neutral" : "danger"}>
                      {c.found ? <Check size={11} /> : <AlertTriangle size={11} />}
                      {c.term}{!c.found && ": not on these pages"}
                    </Badge>
                  ))}
                </div>
              )}
              {u.lessons.length > 0 && (
                <ul className="mt-2 space-y-1.5 pl-6">
                  {u.lessons.map((l, k) => (
                    <li key={k}>
                      <label className="flex cursor-pointer items-start gap-2.5 rounded-lg px-2 py-1.5 hover:bg-hover">
                        <input type="checkbox" className="mt-0.5" checked={!!sel.lessons[i]?.[k]} onChange={() => toggleLesson(i, k)} aria-label={`Keep lesson ${l.title}`} />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5 text-[13px] text-fg">
                            {l.title}
                            <PageBadge status={l.pageStatus} pages={l.pages} />
                          </div>
                          {l.objectives.length > 0 && <ul className="mt-0.5 ml-4 list-disc text-xs text-muted">{l.objectives.map((o, m) => <li key={m}>{o}</li>)}</ul>}
                        </div>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
        <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-line pt-4">
          <Field label="Create in course">
            <select className={inputCls("w-60")} value={courseId} onChange={(e) => setCourseId(e.target.value)}>
              {!courseId && <option value="">Choose a course…</option>}
              {courses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
            </select>
          </Field>
          <Button variant="primary" icon={FolderPlus} disabled={!course || plan.length === 0} onClick={() => setConfirm(true)}>
            Create {plan.length} unit{plan.length === 1 ? "" : "s"}, {lessonCount} lesson{lessonCount === 1 ? "" : "s"}
          </Button>
          {analysis.status === "applied" && <Badge tone="success">Already used once</Badge>}
        </div>
      </Card>

      {confirm && course && (
        <Dialog
          title={`Add to ${course.code}?`}
          onClose={() => setConfirm(false)}
          footer={<><Button onClick={() => setConfirm(false)}>Cancel</Button><Button variant="primary" icon={FolderPlus} onClick={create}>Create</Button></>}
        >
          <p className="text-[13px] text-fg">
            This adds {plan.length} new unit{plan.length === 1 ? "" : "s"} and {lessonCount} draft lesson{lessonCount === 1 ? "" : "s"} to {course.name}, after what is there.
            Nothing existing is changed.
          </p>
          <p className="mt-2 text-xs text-muted">
            Each lesson gets its AI-proposed objectives (labelled AI) and a link to the textbook pages. You can move any of them to the Trash later.
          </p>
        </Dialog>
      )}
    </div>
  );
}
