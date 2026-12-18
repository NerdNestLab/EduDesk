import clsx from "clsx";
import { AlertTriangle, BadgeCheck, CheckCircle2, CircleDashed, NotebookPen, Sparkles, ThumbsUp, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Badge, Button, Card, EmptyState, Field, inputCls, PageHeader, Progress } from "@/components/ui";
import { aiApi, type Analysis, type ReviewResult } from "@/core/ai/api";
import { aiReady, useAi } from "@/core/ai/store";
import { errorMessage, isDesktop } from "@/core/data/backend";
import { useWorkspace } from "@/core/data/store";
import type { Lesson, Objective } from "@/core/data/types";
import { useUI } from "@/core/state/ui";
import { bloomFor } from "@/modules/lessons/AiProposals";
import { showToast } from "@/shell/Toasts";
import { reviewLesson, reviewScore, type CheckLevel } from "./reviewChecks";
import { AiResultNote, AnalysisList, RunStatus, useAnalyses, useAnalysisRun, useActiveCourses } from "./shared";

const LEVEL: Record<CheckLevel, { icon: typeof CheckCircle2; cls: string; label: string }> = {
  good: { icon: CheckCircle2, cls: "text-success", label: "Good" },
  improve: { icon: AlertTriangle, cls: "text-warning", label: "Could improve" },
  missing: { icon: CircleDashed, cls: "text-danger", label: "Missing" },
};

const AREA_LABELS: Record<string, string> = {
  objectives: "Objectives", alignment: "Alignment", timing: "Timing", engagement: "Engagement",
  assessment: "Assessment", differentiation: "Differentiation", content: "Content",
};

export function LessonReviewerPage() {
  const params = useUI((s) => s.route.params);
  const courses = useActiveCourses();
  const lessons = useWorkspace((s) => s.lessons);
  const initial = lessons.find((l) => l.id === params?.lessonId);
  const [courseId, setCourseId] = useState(initial?.courseId ?? courses[0]?.id ?? "");
  const [lessonId, setLessonId] = useState(initial?.id ?? "");
  useEffect(() => {
    if (params?.lessonId && params.lessonId !== lessonId) {
      const l = useWorkspace.getState().lessons.find((x) => x.id === params.lessonId);
      if (l) {
        setCourseId(l.courseId);
        setLessonId(l.id);
      }
    }
  }, [params?.lessonId]); // eslint-disable-line react-hooks/exhaustive-deps
  const courseLessons = useMemo(
    () => lessons.filter((l) => l.courseId === courseId).sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999") || a.title.localeCompare(b.title)),
    [lessons, courseId],
  );
  const lesson = lessons.find((l) => l.id === lessonId && l.courseId === courseId);

  return (
    <div className="mx-auto max-w-[1180px] px-6 py-6">
      <PageHeader
        eyebrow="Module · preview"
        title="Lesson Quality Reviewer"
        subtitle="Constructive checks of objectives, alignment, timing and assessment. Recommendations only: your lesson changes only when you accept a suggestion."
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
            {courseLessons.map((l) => <option key={l.id} value={l.id}>{l.title || "Untitled lesson"}{l.date ? ` · ${l.date}` : ""}</option>)}
          </select>
        </Field>
      </div>
      {lesson ? <Review key={lesson.id} lesson={lesson} /> : (
        <EmptyState icon={BadgeCheck} title="Choose a lesson to review">The quick checks run on this computer at once; an AI review is optional.</EmptyState>
      )}
    </div>
  );
}

function Review({ lesson }: { lesson: Lesson }) {
  const navigate = useUI((s) => s.navigate);
  const ai = useAi((s) => s.state);
  const load = useAi((s) => s.load);
  const aiOn = useUI((s) => s.enabledModules.includes("ai-assistant")) && isDesktop;
  const checks = useMemo(() => reviewLesson(lesson), [lesson]);
  const score = reviewScore(checks);
  const [current, setCurrent] = useState<Analysis<ReviewResult> | null>(null);
  const [version, setVersion] = useState(0);
  const history = useAnalyses<ReviewResult>("review", { lessonId: lesson.id }, version);

  useEffect(() => {
    if (aiOn && !ai) void load();
  }, [aiOn, ai, load]);
  useEffect(() => {
    if (!current && history[0]) setCurrent(history[0]);
  }, [history]); // eslint-disable-line react-hooks/exhaustive-deps

  const { run, start, stop, retry, dialog } = useAnalysisRun(async (id) => {
    try {
      setCurrent(await aiApi.analysis<ReviewResult>(id));
      setVersion((v) => v + 1);
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  });

  const askAi = () => void start({
    task: "lesson.review",
    prompt: "Review this lesson plan.",
    analysis: { kind: "review", lessonId: lesson.id, courseId: lesson.courseId },
  });

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Card
        title="Quick checks"
        icon={BadgeCheck}
        actions={<Button size="sm" variant="ghost" icon={NotebookPen} onClick={() => navigate("lessons", { lessonId: lesson.id })}>Open lesson</Button>}
      >
        <div className="mb-3 flex items-center gap-3">
          <div className="text-[26px] font-semibold tabular-nums text-fg">{score}</div>
          <div className="min-w-0 flex-1">
            <Progress value={score} />
            <div className="mt-1 text-[11px] text-subtle">Worked out on this computer from the lesson as saved; no AI involved.</div>
          </div>
        </div>
        <ul className="divide-y divide-line">
          {checks.map((c) => {
            const L = LEVEL[c.level];
            return (
              <li key={c.id} className="flex items-start gap-2.5 py-2.5">
                <L.icon size={16} className={clsx("mt-0.5 shrink-0", L.cls)} aria-label={L.label} />
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-fg">{c.title} <span className="font-normal text-subtle">· {AREA_LABELS[c.area]}</span></div>
                  <div className="text-xs text-muted">{c.detail}</div>
                </div>
              </li>
            );
          })}
        </ul>
      </Card>

      <div className="min-w-0 space-y-4">
        <Card title="AI review" icon={Sparkles}>
          {!aiOn ? (
            <p className="text-[13px] text-muted">Turn on the AI Assistant module (desktop app) for a written review.</p>
          ) : ai && !aiReady(ai) ? (
            <div className="text-[13px] text-muted">
              Set up an AI provider for a written review.
              <div className="mt-2"><Button size="sm" onClick={() => navigate("settings", { section: "ai" })}>Open AI settings</Button></div>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-[13px] text-muted">Sends this lesson (title, objectives, timeline and sections, with private names replaced) and the course's level to your AI provider.</p>
              <Button variant="primary" icon={Sparkles} disabled={run.phase === "running"} onClick={askAi}>{current ? "Review again" : "Get an AI review"}</Button>
              <AnalysisList list={history} current={current?.id ?? null} onOpen={(a) => setCurrent(a)} />
            </div>
          )}
        </Card>
        <RunStatus run={run} onStop={stop} onRetry={retry} working="Reviewing the lesson…" />
        {current && <AiReview key={current.id} analysis={current} lesson={lesson} onDiscarded={() => { setCurrent(null); setVersion((v) => v + 1); }} />}
      </div>
      {dialog}
    </div>
  );
}

function AiReview({ analysis, lesson, onDiscarded }: { analysis: Analysis<ReviewResult>; lesson: Lesson; onDiscarded: () => void }) {
  const r = analysis.content;
  const updateLesson = useWorkspace((s) => s.updateLesson);
  const [pending, setPending] = useState<{ objective: Objective; rewrite: string } | null>(null);

  const findObjective = (text: string) => lesson.objectives.find((o) => o.text.trim() === text.trim());

  const accept = () => {
    if (!pending) return;
    const before = lesson.objectives;
    updateLesson(lesson.id, {
      objectives: before.map((o) => (o.id === pending.objective.id ? { ...o, text: pending.rewrite, bloom: bloomFor(pending.rewrite), origin: "ai" } : o)),
    });
    setPending(null);
    showToast({
      message: "Objective reworded.",
      action: { label: "Undo", run: () => updateLesson(lesson.id, { objectives: before }) },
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
    <Card title="AI review" icon={Sparkles} actions={<Button size="sm" variant="ghost" icon={Trash2} onClick={() => void discard()}>Discard</Button>}>
      <div className="space-y-4">
        <AiResultNote lead="AI review.">Recommendations only. Nothing changes in the lesson unless you accept a suggested wording.</AiResultNote>
        {r.summary && <p className="text-[13px] leading-relaxed text-fg">{r.summary}</p>}
        {r.strengths.length > 0 && (
          <div>
            <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted"><ThumbsUp size={12} />What works</div>
            <ul className="ml-4 list-disc text-[13px] text-fg">{r.strengths.map((s, i) => <li key={i}>{s}</li>)}</ul>
          </div>
        )}
        <ul className="divide-y divide-line">
          {r.checks.map((c, i) => {
            const L = LEVEL[c.rating];
            return (
              <li key={i} className="flex items-start gap-2.5 py-2.5">
                <L.icon size={16} className={clsx("mt-0.5 shrink-0", L.cls)} aria-label={L.label} />
                <div className="min-w-0 text-[13px]">
                  <div className="font-medium text-fg">{AREA_LABELS[c.area] ?? c.area} <span className="font-normal text-subtle">· {L.label}</span></div>
                  {c.comment && <div className="text-muted">{c.comment}</div>}
                  {c.suggestion && <div className="mt-0.5 text-fg">→ {c.suggestion}</div>}
                </div>
              </li>
            );
          })}
        </ul>
        {r.objectives.length > 0 && (
          <div>
            <div className="mb-1.5 text-xs font-medium text-muted">Objectives</div>
            <ul className="space-y-2">
              {r.objectives.map((o, i) => {
                const mine = findObjective(o.text);
                const used = !!o.rewrite && !!findObjective(o.rewrite);
                return (
                  <li key={i} className="rounded-lg border border-line p-2.5 text-[13px]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-fg">{o.text}</span>
                      {o.bloom && <Badge>{o.bloom}</Badge>}
                      <Badge tone={o.measurable ? "success" : "warning"}>{o.measurable ? "Measurable" : "Hard to measure"}</Badge>
                    </div>
                    {o.rewrite && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <span className="text-muted">Suggested: <span className="text-fg">{o.rewrite}</span></span>
                        {mine && mine.text.trim() !== o.rewrite.trim() && (
                          <Button size="sm" onClick={() => setPending({ objective: mine, rewrite: o.rewrite })}>Use this wording</Button>
                        )}
                        {used && <Badge tone="success">In your lesson</Badge>}
                        {!mine && !used && <span className="text-[11px] text-subtle">(the lesson's objective has changed since the review)</span>}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        <div className="text-[11px] text-subtle">Reviewed {new Date(analysis.createdAt).toLocaleString()}. AI can be wrong: use your judgement.</div>
      </div>
      {pending && (
        <Dialog
          title="Reword this objective?"
          onClose={() => setPending(null)}
          footer={<><Button onClick={() => setPending(null)}>Cancel</Button><Button variant="primary" onClick={accept}>Reword</Button></>}
        >
          <div className="space-y-2 text-[13px]">
            <div><span className="text-xs text-muted">Now</span><div className="text-fg line-through decoration-danger/60">{pending.objective.text}</div></div>
            <div><span className="text-xs text-muted">New (labelled AI)</span><div className="text-fg">{pending.rewrite}</div></div>
          </div>
        </Dialog>
      )}
    </Card>
  );
}
