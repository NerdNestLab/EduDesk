import clsx from "clsx";
import { AlertTriangle, BookOpen, LoaderCircle, NotebookPen, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Badge, Button, Field, inputCls, textareaClass } from "@/components/ui";
import { aiApi, type Analysis, type QuestionsResult, type RubricResult, type SourceInfo } from "@/core/ai/api";
import type { QuestionKind, Rubric } from "@/core/assessments/api";
import { draftToQuestion, draftToRubric, KIND_LABELS, KINDS } from "@/core/assessments/model";
import { useAssessments } from "@/core/assessments/store";
import { errorMessage } from "@/core/data/backend";
import { useWorkspace } from "@/core/data/store";
import {
  AiGate, AiResultNote, AnalysisList, citedPage, QuoteBadge, quoteVerified, RunStatus, SourcePicker, useAnalyses, useAnalysisRun,
  type PageRange,
} from "@/modules/ai-modules/shared";
import { Segmented } from "@/modules/students/shared";
import { showToast } from "@/shell/Toasts";
import { CourseSelect, NumberInput } from "./shared";

type From = "lesson" | "pages";

/**
 * Questions drafted by the AI from a lesson or from library pages. Nothing goes into the bank
 * until the teacher picks the drafts to add; each one passed the same checks as a saved question,
 * and questions from pages carry a quotation EduDesk looked for on those pages.
 */
export function AiQuestionsDialog({ courseId: initialCourse, onClose }: { courseId: string; onClose: () => void }) {
  return (
    <Dialog title="Draft questions with AI" onClose={onClose} width={820}>
      <AiGate what="Drafting questions">
        <QuestionsDraft initialCourse={initialCourse} onClose={onClose} />
      </AiGate>
    </Dialog>
  );
}

function QuestionsDraft({ initialCourse, onClose }: { initialCourse: string; onClose: () => void }) {
  const lessonsAll = useWorkspace((s) => s.lessons);
  const importQuestions = useAssessments((s) => s.importQuestions);
  const [courseId, setCourseId] = useState(initialCourse);
  const [from, setFrom] = useState<From>("lesson");
  const [lessonId, setLessonId] = useState("");
  const [resourceId, setResourceId] = useState<string | null>(null);
  const [info, setInfo] = useState<SourceInfo | null>(null);
  const [range, setRange] = useState<PageRange | null>(null);
  const [count, setCount] = useState<number | null>(8);
  const [kinds, setKinds] = useState<QuestionKind[]>(["single", "true_false", "short"]);
  const [notes, setNotes] = useState("");
  const [current, setCurrent] = useState<Analysis<QuestionsResult> | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [adding, setAdding] = useState(false);
  const [version, setVersion] = useState(0);
  const lessons = useMemo(() => lessonsAll.filter((l) => !courseId || l.courseId === courseId), [lessonsAll, courseId]);
  const history = useAnalyses<QuestionsResult>("questions", from === "lesson" ? { lessonId: lessonId || null } : { resourceId }, version);

  const open = (a: Analysis<QuestionsResult>) => {
    setCurrent(a);
    setPicked(new Set(a.content.questions.map((q, i) => (q.problems.length === 0 && (!q.check || quoteVerified(q.check)) ? i : -1)).filter((i) => i >= 0)));
  };

  const { run, start, stop, retry, dialog } = useAnalysisRun(async (id) => {
    try {
      open(await aiApi.analysis<QuestionsResult>(id));
      setVersion((v) => v + 1);
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  });

  const ready = from === "lesson" ? !!lessonId : !!resourceId && !!range;
  const ask = () => {
    const n = Math.min(Math.max(count ?? 8, 1), 30);
    const lesson = lessonsAll.find((l) => l.id === lessonId);
    void start({
      task: "questions.generate",
      prompt: `Draft ${n} questions of these types: ${kinds.map((k) => KIND_LABELS[k].toLowerCase()).join(", ")}.${notes.trim() ? `\nThe teacher adds: ${notes.trim()}` : ""}`,
      analysis: from === "lesson"
        ? { kind: "questions", lessonId, courseId: lesson?.courseId ?? (courseId || null) }
        : { kind: "questions", resourceId, courseId: courseId || null, fromPage: range!.from, toPage: range!.to },
    });
  };

  const add = async () => {
    if (!current) return;
    setAdding(true);
    try {
      const qs = current.content.questions
        .map((d, i) => ({ d, i }))
        .filter(({ i }) => picked.has(i))
        .map(({ d }) => draftToQuestion(d, courseId || null, {
          lessonId: courseId && current.lessonId ? current.lessonId : null,
          source: current.source ? `${current.source.title}, p. ${citedPage(d)}` : "",
        }));
      const ids = await importQuestions(courseId || null, "ai", qs);
      await aiApi.setAnalysisStatus(current.id, "applied").catch(() => undefined);
      showToast({ message: `Added ${ids.length} AI-drafted ${ids.length === 1 ? "question" : "questions"} to the bank, labelled as AI drafts.` });
      onClose();
    } catch (e) {
      showToast({ message: errorMessage(e) });
    } finally {
      setAdding(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Course"><CourseSelect value={courseId} allowShared onChange={(v) => { setCourseId(v); setLessonId(""); }} /></Field>
        <Field label="From">
          <Segmented<From> value={from} onChange={setFrom} options={[{ id: "lesson", label: "A lesson" }, { id: "pages", label: "Library pages" }]} />
        </Field>
      </div>
      {from === "lesson" ? (
        <Field label="Lesson">
          <select className={inputCls()} value={lessonId} onChange={(e) => setLessonId(e.target.value)}>
            <option value="">Choose a lesson…</option>
            {lessons.map((l) => <option key={l.id} value={l.id}>{l.title || "Untitled lesson"}{l.date ? ` · ${l.date.slice(0, 10)}` : ""}</option>)}
          </select>
        </Field>
      ) : (
        <SourcePicker resourceId={resourceId} onResource={setResourceId} info={info} onInfo={setInfo} range={range} onRange={setRange} kindHint="a textbook chapter or article" />
      )}
      <div className="flex flex-wrap items-start gap-3">
        <Field label="How many"><NumberInput label="How many questions" value={count} min={1} onChange={setCount} className="w-20" /></Field>
        <Field label="Types">
          <div className="flex flex-wrap gap-1.5">
            {KINDS.map((k) => {
              const on = kinds.includes(k);
              return (
                <button key={k} type="button" aria-pressed={on} onClick={() => setKinds(on && kinds.length > 1 ? kinds.filter((x) => x !== k) : on ? kinds : [...kinds, k])}
                  className={clsx("rounded-full border px-2.5 py-0.5 text-xs", on ? "border-accent bg-accent-soft text-fg" : "border-line text-muted hover:border-line-strong")}>
                  {KIND_LABELS[k]}
                </button>
              );
            })}
          </div>
        </Field>
      </div>
      <Field label="Anything to add (optional)">
        <textarea className={textareaClass} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Grade 10 level; focus on the light-dependent reactions; avoid trick questions." />
      </Field>
      <div className="flex items-center gap-2">
        <Button variant="primary" icon={Sparkles} disabled={!ready || run.phase === "running"} onClick={ask}>Draft questions</Button>
        <span className="text-xs text-subtle">You see what will be sent first. Student names are never part of it.</span>
      </div>
      <RunStatus run={run} onStop={stop} onRetry={retry} working="Drafting questions…" />
      <AnalysisList list={history} current={current?.id ?? null} onOpen={open} />

      {current && (
        <div className="space-y-2">
          <AiResultNote lead="AI drafts, not yet in your question bank.">
            {current.unverified > 0 ? ` ${current.unverified} need a closer look and are not ticked.` : " Each one passed EduDesk's checks; read them before adding."}
          </AiResultNote>
          {current.content.questions.length === 0 && <p className="text-[13px] text-muted">The reply held no questions EduDesk could read.</p>}
          <ul className="divide-y divide-line rounded-xl border border-line">
            {current.content.questions.map((d, i) => {
              const bad = d.problems.length > 0;
              const kindLabel = (KIND_LABELS as Record<string, string>)[d.kind] ?? d.kind;
              return (
                <li key={i} className={clsx("flex gap-3 px-3 py-2.5", bad && "bg-danger/4")}>
                  <input type="checkbox" className="mt-1" checked={picked.has(i)} disabled={bad} aria-label={`Add question ${i + 1}`}
                    onChange={() => setPicked((s) => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n; })} />
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] text-fg">{d.stem}</div>
                    {d.options.length > 0 && (
                      <ol className="mt-1 list-[upper-alpha] pl-5 text-[12.5px] text-muted">
                        {d.options.map((o, j) => <li key={j} className={o.correct ? "font-medium text-success" : undefined}>{o.text}</li>)}
                      </ol>
                    )}
                    {d.kind === "true_false" && d.answer != null && <div className="text-[12.5px] text-success">{d.answer ? "True" : "False"}</div>}
                    {d.answers.length > 0 && <div className="text-[12.5px] text-success">{d.answers.join(" / ")}</div>}
                    {d.value != null && <div className="text-[12.5px] text-success">{d.value}{d.tolerance ? ` ± ${d.tolerance}` : ""} {d.unit}</div>}
                    {d.pairs.length > 0 && <div className="text-[12.5px] text-muted">{d.pairs.map((p) => `${p.left} → ${p.right}`).join("; ")}</div>}
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <Badge>{kindLabel}</Badge>
                      {d.difficulty && <Badge>{d.difficulty}</Badge>}
                      {current.source && <QuoteBadge check={d.check} page={d.page} />}
                      {bad && d.problems.map((p) => <Badge key={p} tone="danger"><AlertTriangle size={11} />{p}</Badge>)}
                    </div>
                    {d.quote && <blockquote className="mt-1 border-l-2 border-line-strong pl-2 text-[12px] italic text-muted">“{d.quote}”</blockquote>}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="flex items-center justify-end gap-2">
            <span className="text-xs text-muted">{picked.size} selected</span>
            <Button variant="primary" icon={adding ? LoaderCircle : NotebookPen} disabled={adding || picked.size === 0} onClick={() => void add()}>
              Add {picked.size} to the bank
            </Button>
          </div>
        </div>
      )}
      {dialog}
    </div>
  );
}

/** A rubric drafted by the AI, to fill the rubric editor with (the teacher still saves it). */
export function AiRubricDialog({ courseId, onUse, onClose }: { courseId: string | null; onUse: (r: Rubric) => void; onClose: () => void }) {
  return (
    <Dialog title="Draft a rubric with AI" onClose={onClose} width={760}>
      <AiGate what="Drafting rubrics">
        <RubricDraft courseId={courseId} onUse={onUse} onClose={onClose} />
      </AiGate>
    </Dialog>
  );
}

function RubricDraft({ courseId, onUse, onClose }: { courseId: string | null; onUse: (r: Rubric) => void; onClose: () => void }) {
  const assessments = useAssessments((s) => s.assessments);
  const course = useWorkspace((s) => s.courses.find((c) => c.id === courseId));
  const [assessmentId, setAssessmentId] = useState("");
  const [task, setTask] = useState("");
  const [levels, setLevels] = useState<number | null>(4);
  const [current, setCurrent] = useState<Analysis<RubricResult> | null>(null);
  const forCourse = assessments.filter((a) => !courseId || a.courseId === courseId);

  const { run, start, stop, retry, dialog } = useAnalysisRun(async (id) => {
    try {
      setCurrent(await aiApi.analysis<RubricResult>(id));
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  });

  const ask = () => {
    const n = Math.min(Math.max(levels ?? 4, 2), 6);
    const a = forCourse.find((x) => x.id === assessmentId);
    void start({
      task: "rubric.generate",
      prompt: `Draft an analytic rubric with ${n} performance levels${a ? "" : " for this task"}.${task.trim() ? `\nThe task: ${task.trim()}` : ""}`,
      analysis: { kind: "rubric", courseId: a?.courseId ?? courseId, assessmentId: a?.id ?? null },
    });
  };

  const r = current?.content;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="For an assessment (optional)">
          <select className={inputCls("w-72")} value={assessmentId} onChange={(e) => setAssessmentId(e.target.value)}>
            <option value="">None — describe the task below</option>
            {forCourse.map((a) => <option key={a.id} value={a.id}>{a.title || "Untitled"}</option>)}
          </select>
        </Field>
        <Field label="Levels"><NumberInput label="Levels" value={levels} min={2} onChange={setLevels} className="w-20" /></Field>
      </div>
      <Field label={assessmentId ? "Anything to add (optional)" : "The task"}>
        <textarea className={textareaClass} rows={3} value={task} onChange={(e) => setTask(e.target.value)} placeholder="e.g. A two-page lab report on the osmosis experiment: method, results table, discussion." />
      </Field>
      <div className="flex items-center gap-2">
        <Button variant="primary" icon={Sparkles} disabled={(!assessmentId && !task.trim()) || run.phase === "running"} onClick={ask}>Draft rubric</Button>
        {course && course.outcomes.length > 0 && <span className="text-xs text-subtle">The course's outcomes are sent so criteria can refer to them.</span>}
      </div>
      <RunStatus run={run} onStop={stop} onRetry={retry} working="Drafting a rubric…" />
      {r && (
        <div className="space-y-2">
          <AiResultNote lead="AI draft, not yet saved.">{r.problems.length ? ` ${r.problems.length} problems to fix in the editor.` : " Edit anything before saving."}</AiResultNote>
          {r.problems.map((p) => <div key={p} className="flex items-center gap-1.5 text-xs text-warning"><AlertTriangle size={12} />{p}</div>)}
          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="w-full text-[12px]">
              <thead className="bg-surface-2 text-muted">
                <tr><th className="px-2 py-1.5 text-left font-medium">Criterion</th>{r.levels.map((l, i) => <th key={i} className="px-2 py-1.5 text-left font-medium">{l.label} ({l.points})</th>)}</tr>
              </thead>
              <tbody>
                {r.criteria.map((c, i) => (
                  <tr key={i} className="border-t border-line align-top">
                    <td className="px-2 py-1.5 font-medium text-fg">{c.title}</td>
                    {r.levels.map((_, j) => <td key={j} className={clsx("px-2 py-1.5 text-muted", !c.descriptors[j] && "bg-warning/8")}>{c.descriptors[j] || "—"}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex justify-end">
            <Button variant="primary" icon={BookOpen} disabled={r.levels.length < 2 || r.criteria.length === 0}
              onClick={() => { onUse(draftToRubric(r, courseId, course?.outcomes ?? [])); void aiApi.setAnalysisStatus(current!.id, "applied").catch(() => undefined); onClose(); }}>
              Open in the editor
            </Button>
          </div>
        </div>
      )}
      {dialog}
    </div>
  );
}
