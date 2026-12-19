import clsx from "clsx";
import { FileSearch, FlaskConical, NotebookPen, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Badge, Button, Card, Field, inputCls, PageHeader, textareaClass } from "@/components/ui";
import { aiApi, type Analysis, type PaperMode, type PaperResult, type SourceInfo } from "@/core/ai/api";
import { errorMessage } from "@/core/data/backend";
import { useWorkspace } from "@/core/data/store";
import { useUI } from "@/core/state/ui";
import { showToast } from "@/shell/Toasts";
import { defaultPaperSelection, isVerified, PAPER_SECTIONS, paperLesson, type PaperSelection } from "./apply";
import {
  AiGate, AiResultNote, AnalysisList, PageDialog, QuoteBadge, RunStatus, SourcePicker, useAnalyses, useAnalysisRun, type PageRange,
  useActiveCourses,
} from "./shared";

const MODES: Array<{ id: PaperMode; label: string; desc: string }> = [
  { id: "lesson", label: "Lesson plan", desc: "A class session built on the paper" },
  { id: "journal_club", label: "Journal club", desc: "A guided discussion of the paper" },
  { id: "case_study", label: "Case study", desc: "A case built on the study, with questions" },
];

const SECTION_LABELS: Record<string, string> = {
  introduction: "Introduction", content: "Content", activities: "Activities", assessment: "Assessment", homework: "Homework",
};

const KIND_LABELS: Record<string, string> = {
  question: "Question", methods: "Methods", results: "Result", conclusion: "Conclusion", limitation: "Limitation",
};

export function ResearchToLessonPage() {
  const params = useUI((s) => s.route.params);
  return (
    <div className="mx-auto max-w-[1180px] px-6 py-6">
      <PageHeader
        eyebrow="AI module · preview"
        title="Research → Lesson"
        subtitle="Turn a paper in your library into a lesson, a journal-club guide or a case study. Every quotation is checked against the PDF's pages."
      />
      <AiGate what="Research → Lesson">
        <ResearchWorkspace initialResource={params?.resourceId ?? null} />
      </AiGate>
    </div>
  );
}

function ResearchWorkspace({ initialResource }: { initialResource: string | null }) {
  const courses = useActiveCourses();
  const [resourceId, setResourceId] = useState<string | null>(initialResource);
  const [info, setInfo] = useState<SourceInfo | null>(null);
  const [range, setRange] = useState<PageRange | null>(null);
  const [mode, setMode] = useState<PaperMode>("lesson");
  const [courseId, setCourseId] = useState<string>(courses[0]?.id ?? "");
  const [notes, setNotes] = useState("");
  const [current, setCurrent] = useState<Analysis<PaperResult> | null>(null);
  const [version, setVersion] = useState(0);
  const history = useAnalyses<PaperResult>("paper", { resourceId }, version);

  useEffect(() => setCurrent(null), [resourceId]);

  const open = async (id: string) => {
    try {
      setCurrent(await aiApi.analysis<PaperResult>(id));
      setVersion((v) => v + 1);
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };
  const { run, start, stop, retry, dialog } = useAnalysisRun((id) => void open(id));
  const running = run.phase === "running";

  const analyse = () => {
    if (!resourceId || !range) return;
    const ask = MODES.find((m) => m.id === mode)!.desc.toLowerCase();
    void start({
      task: "research.summarize",
      prompt: `Prepare ${ask} from this paper.${notes.trim() ? `\nThe teacher adds: ${notes.trim()}` : ""}`,
      analysis: { kind: "paper", resourceId, courseId: courseId || null, fromPage: range.from, toPage: range.to, mode },
    });
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[360px_minmax(0,1fr)]">
      <div className="space-y-4">
        <Card title="Paper" icon={FlaskConical}>
          <div className="space-y-4">
            <SourcePicker
              resourceId={resourceId}
              onResource={setResourceId}
              info={info}
              onInfo={setInfo}
              range={range}
              onRange={setRange}
              kindHint="a paper"
              disabled={running}
            />
            {info && info.pageKind !== "none" && (
              <>
                <Field label="Make">
                  <div className="grid gap-1.5">
                    {MODES.map((m) => (
                      <label key={m.id} className={clsx("flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-2 text-[13px]", mode === m.id ? "border-accent bg-accent-soft" : "border-line hover:bg-hover")}>
                        <input type="radio" name="mode" className="mt-0.5" checked={mode === m.id} disabled={running} onChange={() => setMode(m.id)} />
                        <span><span className="font-medium text-fg">{m.label}</span><span className="block text-xs text-muted">{m.desc}</span></span>
                      </label>
                    ))}
                  </div>
                </Field>
                <Field label="For course" hint="Its level guides the wording. Nothing is added to it until you choose.">
                  <select className={inputCls()} value={courseId} disabled={running} onChange={(e) => setCourseId(e.target.value)}>
                    <option value="">No particular course</option>
                    {courses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
                  </select>
                </Field>
                <Field label="Anything to focus on? (optional)">
                  <textarea className={textareaClass} rows={2} value={notes} disabled={running} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. second-year students, focus on the methods" />
                </Field>
                <Button variant="primary" icon={Sparkles} className="w-full" disabled={running || !range} onClick={analyse}>
                  Analyse {range && info.pageKind === "pages" ? `pages ${range.from + info.offset}–${range.to + info.offset}` : "the paper"}
                </Button>
              </>
            )}
            <AnalysisList list={history} current={current?.id ?? null} onOpen={(a) => setCurrent(a)} />
          </div>
        </Card>
      </div>
      <div className="min-w-0 space-y-4">
        <RunStatus run={run} onStop={stop} onRetry={retry} working="Reading the paper and checking every quotation…" />
        {current ? (
          <PaperView key={current.id} analysis={current} courseId={courseId} onChanged={() => setVersion((v) => v + 1)} onDiscarded={() => { setCurrent(null); setVersion((v) => v + 1); }} />
        ) : (
          !running && (
            <div className="rounded-xl border border-dashed border-line px-6 py-12 text-center text-[13px] text-muted">
              <FileSearch size={22} className="mx-auto mb-2 text-subtle" />
              Choose a paper and the pages to use, then <strong className="text-fg">Analyse</strong>. The result is a proposal: the authors' findings with their quotations and pages, an AI explanation kept apart from them, and a lesson you can create.
            </div>
          )
        )}
      </div>
      {dialog}
    </div>
  );
}

function PaperView({ analysis, courseId: initialCourse, onChanged, onDiscarded }: {
  analysis: Analysis<PaperResult>; courseId: string; onChanged: () => void; onDiscarded: () => void;
}) {
  const r = analysis.content;
  const src = analysis.source;
  const courses = useActiveCourses();
  const units = useWorkspace((s) => s.units);
  const createLesson = useWorkspace((s) => s.createLesson);
  const updateLesson = useWorkspace((s) => s.updateLesson);
  const navigate = useUI((s) => s.navigate);
  const [sel, setSel] = useState<PaperSelection>(() => defaultPaperSelection(r));
  const [courseId, setCourseId] = useState(analysis.courseId ?? initialCourse ?? courses[0]?.id ?? "");
  const [unitId, setUnitId] = useState("");
  const [page, setPage] = useState<{ physical: number; quote: string } | null>(null);
  const courseUnits = useMemo(() => units.filter((u) => u.courseId === courseId).sort((a, b) => a.position - b.position), [units, courseId]);

  const verified = r.findings.filter((f) => isVerified(f.check)).length;
  const parts = src?.pageKind === "parts";
  const physical = (label: string) => {
    const n = parseInt(label.replace(/\D+/g, " ").trim().split(" ")[0] ?? "", 10);
    return Number.isFinite(n) ? (parts ? n : n - (src?.offset ?? 0)) : NaN;
  };

  const create = () => {
    if (!courseId || !analysis.resourceId || !src) return;
    const draft = paperLesson(r, sel, { resourceId: analysis.resourceId, locator: src.label, mode: analysis.mode as PaperMode | null, parts });
    const lesson = createLesson({ courseId, title: draft.title, unitId: unitId || null });
    updateLesson(lesson.id, {
      objectives: draft.objectives,
      sections: { ...lesson.sections, ...draft.sections },
      sectionOrigins: draft.sectionOrigins,
      resources: draft.resources,
    });
    void aiApi.setAnalysisStatus(analysis.id, "applied").then(onChanged, () => undefined);
    showToast({ message: `Created “${draft.title}”. Its AI text is labelled in the lesson.` });
    navigate("lessons", { lessonId: lesson.id });
  };

  const discard = async () => {
    try {
      await aiApi.setAnalysisStatus(analysis.id, "discarded");
      onDiscarded();
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  const toggle = <K extends "findings" | "objectives">(k: K, i: number) =>
    setSel((s) => ({ ...s, [k]: s[k].map((v, j) => (j === i ? !v : v)) }));
  const chosen = sel.findings.filter(Boolean).length + sel.objectives.filter(Boolean).length + Object.values(sel.sections).filter(Boolean).length + (sel.explanation ? 1 : 0) + (sel.questions ? 1 : 0);

  return (
    <div className="space-y-4">
      <AiResultNote>
        {r.findings.length > 0 && <>EduDesk found {verified} of {r.findings.length} quotation{r.findings.length === 1 ? "" : "s"} in {src?.label ?? "the paper"}. </>}
        Unconfirmed ones start unticked; tick a box to keep it in the lesson.
      </AiResultNote>

      <Card title={r.title || analysis.title} icon={FlaskConical} actions={<Button size="sm" variant="ghost" icon={Trash2} onClick={() => void discard()}>Discard</Button>}>
        {r.summary && <p className="text-[13px] leading-relaxed text-fg">{r.summary}</p>}
        <div className="mt-1 text-[11px] text-subtle">{src?.title} · {src?.label} · {new Date(analysis.createdAt).toLocaleString()}</div>
      </Card>

      <Card title="What the authors report" icon={FileSearch}>
        {r.findings.length === 0 && <p className="text-[13px] text-muted">No findings with quotations came back.</p>}
        <ul className="space-y-2.5">
          {r.findings.map((f, i) => {
            const pageNo = physical(f.check?.foundOn ?? f.page);
            return (
              <li key={i} className={clsx("rounded-lg border p-3", sel.findings[i] ? "border-line bg-surface" : "border-line/60 bg-surface-2/50")}>
                <label className="flex cursor-pointer items-start gap-2.5">
                  <input type="checkbox" className="mt-1" checked={sel.findings[i]} onChange={() => toggle("findings", i)} aria-label={`Keep finding ${i + 1}`} />
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex flex-wrap items-center gap-1.5">
                      <Badge>{KIND_LABELS[f.kind] ?? f.kind}</Badge>
                      <QuoteBadge check={f.check} page={f.page} />
                    </div>
                    <div className="text-[13px] text-fg">{f.text}</div>
                    {f.quote && <blockquote className="mt-1.5 border-l-2 border-line-strong pl-2.5 text-[13px] italic text-muted">“{f.quote}”</blockquote>}
                  </div>
                </label>
                {Number.isFinite(pageNo) && pageNo >= 1 && analysis.resourceId && (
                  <div className="mt-1.5 pl-6">
                    <Button size="sm" variant="ghost" icon={FileSearch} onClick={() => setPage({ physical: pageNo, quote: f.quote })}>
                      Show {parts ? "part" : "page"} {f.check?.foundOn ?? f.page}
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </Card>

      {r.explanation && (
        <Card title="Explanation for students" icon={Sparkles} actions={<Badge tone="spark">AI-written, not from the authors</Badge>}>
          <label className="flex cursor-pointer items-start gap-2.5">
            <input type="checkbox" className="mt-1" checked={sel.explanation} onChange={() => setSel((s) => ({ ...s, explanation: !s.explanation }))} aria-label="Keep the explanation" />
            <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-fg">{r.explanation}</p>
          </label>
        </Card>
      )}

      <Card title="Proposed lesson" icon={NotebookPen} actions={<Badge tone="spark">AI draft</Badge>}>
        <div className="space-y-4">
          {r.objectives.length > 0 && (
            <div>
              <div className="mb-1.5 text-xs font-medium text-muted">Objectives</div>
              <ul className="space-y-1">
                {r.objectives.map((o, i) => (
                  <li key={i}>
                    <label className="flex cursor-pointer items-start gap-2.5 text-[13px] text-fg">
                      <input type="checkbox" className="mt-0.5" checked={sel.objectives[i]} onChange={() => toggle("objectives", i)} />
                      {o}
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {PAPER_SECTIONS.filter((k) => r.sections[k]?.trim()).map((k) => (
            <label key={k} className="flex cursor-pointer items-start gap-2.5">
              <input type="checkbox" className="mt-1" checked={sel.sections[k]} onChange={() => setSel((s) => ({ ...s, sections: { ...s.sections, [k]: !s.sections[k] } }))} />
              <div className="min-w-0">
                <div className="text-xs font-medium text-muted">{SECTION_LABELS[k]}</div>
                <div className="whitespace-pre-wrap text-[13px] text-fg">{r.sections[k]}</div>
              </div>
            </label>
          ))}
          {r.discussionQuestions.length > 0 && (
            <label className="flex cursor-pointer items-start gap-2.5">
              <input type="checkbox" className="mt-1" checked={sel.questions} onChange={() => setSel((s) => ({ ...s, questions: !s.questions }))} />
              <div>
                <div className="text-xs font-medium text-muted">Discussion questions (added to Activities)</div>
                <ol className="ml-4 list-decimal text-[13px] text-fg">{r.discussionQuestions.map((q, i) => <li key={i}>{q}</li>)}</ol>
              </div>
            </label>
          )}
          <div className="flex flex-wrap items-end gap-3 border-t border-line pt-4">
            <Field label="Create in course">
              <select className={inputCls("w-60")} value={courseId} onChange={(e) => { setCourseId(e.target.value); setUnitId(""); }}>
                {!courseId && <option value="">Choose a course…</option>}
                {courses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
              </select>
            </Field>
            {courseUnits.length > 0 && (
              <Field label="Unit">
                <select className={inputCls("w-48")} value={unitId} onChange={(e) => setUnitId(e.target.value)}>
                  <option value="">No unit</option>
                  {courseUnits.map((u) => <option key={u.id} value={u.id}>{u.title}</option>)}
                </select>
              </Field>
            )}
            <Button variant="primary" icon={NotebookPen} disabled={!courseId || chosen === 0} onClick={create}>Create lesson</Button>
            {analysis.status === "applied" && <Badge tone="success">A lesson was already created from this</Badge>}
          </div>
          <p className="text-[11px] text-subtle">
            Creates a new draft lesson: nothing existing is changed. The paper is linked to it ({src?.label}), and AI text is labelled “AI draft” until you edit it.
          </p>
        </div>
      </Card>

      {page && analysis.resourceId && <PageDialog resourceId={analysis.resourceId} physical={page.physical} quote={page.quote} onClose={() => setPage(null)} />}
    </div>
  );
}
