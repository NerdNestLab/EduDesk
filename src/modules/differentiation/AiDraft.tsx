import { AlertTriangle, Check, LoaderCircle, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, Button, Card, EmptyState, Field, inputCls, textareaClass } from "@/components/ui";
import { aiApi, type AdaptMode, type Analysis } from "@/core/ai/api";
import { aiReady, useAi } from "@/core/ai/store";
import { errorMessage, isDesktop } from "@/core/data/backend";
import { track } from "@/core/data/persist";
import type { Lesson } from "@/core/data/types";
import { differentiationApi } from "@/core/differentiation/api";
import { ADAPTED_SECTIONS, fromDraft, lessonHash, LEVELS } from "@/core/differentiation/logic";
import type { Adaptation, AdaptationLevel, DifferentiateResult } from "@/core/differentiation/types";
import { useUI } from "@/core/state/ui";
import { AiResultNote, AnalysisList, RunStatus, useAnalyses, useAnalysisRun } from "@/modules/ai-modules/shared";
import { KIND_META } from "@/modules/lessons/kinds";
import { showToast } from "@/shell/Toasts";

const isLevel = (m: unknown): m is AdaptationLevel => typeof m === "string" && m in LEVELS;

/** Ask for an AI draft of an adaptation. Only the lesson is sent; nothing about students. */
export function AiDraftPanel({ lesson, current, onOpen }: { lesson: Lesson; current: string | null; onOpen: (analysisId: string) => void }) {
  const navigate = useUI((s) => s.navigate);
  const aiOn = useUI((s) => s.enabledModules.includes("ai-assistant"));
  const ai = useAi((s) => s.state);
  const load = useAi((s) => s.load);
  const [level, setLevel] = useState<AdaptationLevel>("support");
  const [prompt, setPrompt] = useState("");
  const [version, setVersion] = useState(0);
  const history = useAnalyses<DifferentiateResult>("differentiate", { lessonId: lesson.id }, version);
  const { run, start, stop, retry, dialog } = useAnalysisRun((id) => {
    setVersion((v) => v + 1);
    onOpen(id);
  });
  useEffect(() => {
    if (isDesktop && aiOn && !ai) void load();
  }, [aiOn, ai, load]);

  const ask = () => void start({
    task: "differentiate",
    prompt: prompt.trim() || `Write the ${LEVELS[level].label.toLowerCase()} version of this lesson.`,
    analysis: { kind: "differentiate", lessonId: lesson.id, courseId: lesson.courseId, mode: level as AdaptMode },
  });

  return (
    <Card title="AI draft" icon={Sparkles}>
      {!isDesktop ? (
        <p className="text-[13px] text-muted">AI drafts work in the desktop app, with an AI provider set up.</p>
      ) : !aiOn ? (
        <div className="text-[13px] text-muted">
          Turn on the AI Assistant to draft adaptations.
          <div className="mt-2"><Button size="sm" onClick={() => navigate("module-manager")}>Open Module Manager</Button></div>
        </div>
      ) : ai && !aiReady(ai) ? (
        <div className="text-[13px] text-muted">
          Set up an AI provider to draft adaptations.
          <div className="mt-2"><Button size="sm" onClick={() => navigate("settings", { section: "ai" })}>Open AI settings</Button></div>
        </div>
      ) : (
        <div className="space-y-3">
          <Field label="For">
            <select className={inputCls()} value={level} onChange={(e) => setLevel(e.target.value as AdaptationLevel)}>
              {(Object.keys(LEVELS) as AdaptationLevel[]).map((l) => <option key={l} value={l}>{LEVELS[l].label}</option>)}
            </select>
          </Field>
          <Field label="What to change (optional)" hint="Describe the group, not individual students.">
            <textarea className={textareaClass} rows={2} value={prompt} maxLength={2000} onChange={(e) => setPrompt(e.target.value)}
              placeholder={level === "custom" ? "For example: a version for a class that has no lab equipment" : "For example: keep it to two activities"} />
          </Field>
          <p className="text-[11px] text-subtle">Sends this lesson (objectives, timeline, sections; private names replaced) and the course level. Nothing about your students is sent.</p>
          <Button variant="primary" icon={Sparkles} disabled={run.phase === "running"} onClick={ask}>Draft with AI</Button>
          <RunStatus run={run} onStop={stop} onRetry={retry} working="Drafting the adaptation…" />
          <AnalysisList list={history} current={current} onOpen={(a) => onOpen(a.id)} />
        </div>
      )}
      {dialog}
    </Card>
  );
}

/** A checked AI draft: what the check found, then accept it as a new adaptation or discard it. */
export function AiDraftView({ analysisId, lesson, onAccepted, onDiscarded }: {
  analysisId: string; lesson: Lesson; onAccepted: (a: Adaptation) => void; onDiscarded: () => void;
}) {
  const [a, setA] = useState<Analysis<DifferentiateResult> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    aiApi.analysis<DifferentiateResult>(analysisId).then((x) => live && setA(x), (e) => live && setError(errorMessage(e)));
    return () => { live = false; };
  }, [analysisId]);

  if (error) return <EmptyState icon={AlertTriangle} title="This draft could not be opened">{error}</EmptyState>;
  if (!a) return <div className="flex items-center gap-2 p-6 text-[13px] text-muted"><LoaderCircle size={15} className="animate-spin" />Opening…</div>;
  const r = a.content;
  const level: AdaptationLevel = isLevel(a.mode) ? a.mode : "custom";
  const total = r.timeline.reduce((n, x) => n + x.minutes, 0);

  const accept = async () => {
    setBusy(true);
    try {
      const created = await track(() => differentiationApi.create({
        lessonId: lesson.id, level, title: r.title.trim() || LEVELS[level].label, source: "ai", lessonHash: lessonHash(lesson), content: fromDraft(r),
      }));
      await aiApi.setAnalysisStatus(a.id, "applied").catch(() => undefined);
      showToast({ message: `Added "${created.title}" as a new adaptation. Check it before you use it.` });
      onAccepted(created);
    } catch (e) {
      showToast({ message: errorMessage(e) });
      setBusy(false);
    }
  };
  const discard = async () => {
    try {
      await aiApi.setAnalysisStatus(a.id, "discarded");
      onDiscarded();
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  return (
    <Card title={<span className="flex items-center gap-2">{r.title || "AI draft"} <Badge tone="spark">{LEVELS[level].label}</Badge>{a.status === "applied" && <Badge tone="success">Added</Badge>}</span>} icon={Sparkles}
      actions={<>
        <Button size="sm" variant="ghost" icon={Trash2} onClick={() => void discard()}>Discard</Button>
        <Button size="sm" variant="primary" icon={Check} disabled={busy} onClick={() => void accept()}>{a.status === "applied" ? "Add again" : "Add as adaptation"}</Button>
      </>}>
      <div className="space-y-4 text-[13px]">
        <AiResultNote lead="AI draft.">The lesson is not changed. Adding it makes a new adaptation you can edit; check every part before you teach it.</AiResultNote>
        {r.summary && <p className="leading-relaxed text-fg">{r.summary}</p>}
        {r.problems.length > 0 && (
          <div className="rounded-lg border border-warning/40 bg-warning/8 px-3 py-2">
            <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-fg"><AlertTriangle size={13} className="text-warning" />EduDesk's check found</div>
            <ul className="ml-4 list-disc text-xs text-muted">{r.problems.map((p) => <li key={p}>{p}</li>)}</ul>
          </div>
        )}
        {r.objectives.length > 0 && (
          <div>
            <div className="mb-1 text-xs font-medium text-muted">Objectives</div>
            <ol className="ml-4 list-decimal space-y-1">
              {r.objectives.map((o, i) => (
                <li key={i} className="text-fg">
                  {o.text} <span className="text-[11px] text-subtle">· {o.bloom}</span>
                  {o.basedOnId ? <div className="text-[11px] text-subtle">adapts: {lesson.objectives.find((x) => x.id === o.basedOnId)?.text ?? o.basedOn}</div>
                    : o.basedOn ? <div className="text-[11px] text-warning">says it adapts “{o.basedOn}”, which the lesson does not have</div>
                      : <div className="text-[11px] text-subtle">new objective</div>}
                </li>
              ))}
            </ol>
          </div>
        )}
        {r.timeline.length > 0 && (
          <div>
            <div className="mb-1 text-xs font-medium text-muted">Timeline · {total} of {r.lessonMinutes || lesson.durationMinutes} min</div>
            <ul className="space-y-0.5">{r.timeline.map((x, i) => <li key={i} className="text-fg"><span className="tabular-nums text-muted">{x.minutes} min</span> · {KIND_META[x.kind]?.label ?? x.kind} · {x.title}</li>)}</ul>
          </div>
        )}
        {ADAPTED_SECTIONS.filter((s) => r.sections[s.key]?.trim()).map((s) => (
          <div key={s.key}>
            <div className="mb-1 text-xs font-medium text-muted">{s.title}</div>
            <div className="whitespace-pre-wrap text-fg">{r.sections[s.key]}</div>
          </div>
        ))}
        {r.strategies.length > 0 && (
          <div>
            <div className="mb-1 text-xs font-medium text-muted">Strategies</div>
            <ul className="ml-4 list-disc text-fg">{r.strategies.map((s) => <li key={s}>{s}</li>)}</ul>
          </div>
        )}
        <div className="text-[11px] text-subtle">Drafted {new Date(a.createdAt).toLocaleString()}. AI can be wrong: use your judgement.</div>
      </div>
    </Card>
  );
}
