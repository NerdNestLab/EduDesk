import { AlertTriangle, CircleHelp, FileUp, LoaderCircle, Plus, Search, Sparkles, Trash2 } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Badge, Button, EmptyState, Field, IconButton, inputCls, textareaClass } from "@/components/ui";
import type { Question, QuestionKind } from "@/core/assessments/api";
import { answerSummary, blankQuestion, DIFFICULTY_LABELS, KIND_LABELS, KINDS, ORIGIN_LABELS, parseGift } from "@/core/assessments/model";
import { useAssessments } from "@/core/assessments/store";
import { errorMessage } from "@/core/data/backend";
import { useWorkspace } from "@/core/data/store";
import { showToast } from "@/shell/Toasts";
import { AiQuestionsDialog } from "./AiDrafts";
import { QuestionEditor } from "./QuestionEditor";
import { CourseSelect } from "./shared";

/** The question bank of one course (plus the shared bank), or of every course. */
export function QuestionBank({ courseId }: { courseId: string }) {
  const questions = useAssessments((s) => s.questions);
  const trash = useAssessments((s) => s.trash);
  const courses = useWorkspace((s) => s.courses);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<QuestionKind | "">("");
  const [tag, setTag] = useState("");
  const [editing, setEditing] = useState<Question | null>(null);
  const [newKind, setNewKind] = useState<QuestionKind>("single");
  const [importing, setImporting] = useState(false);
  const [drafting, setDrafting] = useState(false);

  const inScope = useMemo(
    () => questions.filter((q) => !courseId || q.courseId === courseId || q.courseId == null),
    [questions, courseId],
  );
  const tags = useMemo(() => [...new Set(inScope.flatMap((q) => q.tags))].sort((a, b) => a.localeCompare(b)), [inScope]);
  const shown = useMemo(() => {
    const s = query.trim().toLowerCase();
    return inScope
      .filter((q) => !kind || q.kind === kind)
      .filter((q) => !tag || q.tags.some((t) => t.toLowerCase() === tag.toLowerCase()))
      .filter((q) => !s || q.stem.toLowerCase().includes(s) || q.tags.some((t) => t.toLowerCase().includes(s)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [inScope, query, kind, tag]);
  const courseCode = (id: string | null) => (id ? courses.find((c) => c.id === id)?.code ?? "Course" : "Shared");

  const toolbar = (
    <div className="flex flex-wrap items-center gap-1.5">
      <select className={inputCls("w-44")} value={newKind} onChange={(e) => setNewKind(e.target.value as QuestionKind)} aria-label="Type of new question">
        {KINDS.map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
      </select>
      <Button variant="primary" icon={Plus} onClick={() => setEditing(blankQuestion(newKind, courseId || null))}>New question</Button>
      <Button icon={FileUp} onClick={() => setImporting(true)}>Import</Button>
      <Button icon={Sparkles} onClick={() => setDrafting(true)}>Draft with AI</Button>
    </div>
  );

  return (
    <div className="space-y-3">
      {inScope.length === 0 ? (
        <EmptyState icon={CircleHelp} title="No questions yet" action={toolbar}>
          Write questions one by one, import them from Moodle or another bank (GIFT format), or let the AI draft some from a lesson or library pages for you to check.
        </EmptyState>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-60">
              <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-subtle" />
              <input className={inputCls("w-60 pl-8")} placeholder="Search questions and tags" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search questions" />
            </div>
            <select className={inputCls("w-44")} value={kind} onChange={(e) => setKind(e.target.value as QuestionKind | "")} aria-label="Type">
              <option value="">All types</option>
              {KINDS.map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
            </select>
            {tags.length > 0 && (
              <select className={inputCls("w-40")} value={tag} onChange={(e) => setTag(e.target.value)} aria-label="Tag">
                <option value="">All tags</option>
                {tags.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            )}
            <span className="text-xs text-muted">{shown.length} of {inScope.length}</span>
            <div className="ml-auto">{toolbar}</div>
          </div>
          <div className="overflow-hidden rounded-xl border border-line bg-surface">
            {shown.length === 0 ? (
              <p className="px-4 py-8 text-center text-[13px] text-muted">No questions match.</p>
            ) : (
              <ul className="divide-y divide-line">
                {shown.map((q) => (
                  <li key={q.id} className="group flex items-start gap-3 px-4 py-2.5 hover:bg-hover/50">
                    <button className="min-w-0 flex-1 text-left" onClick={() => setEditing(q)}>
                      <div className="line-clamp-2 text-[13px] text-fg">{q.stem}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted">
                        <Badge>{KIND_LABELS[q.kind]}</Badge>
                        {!courseId && <Badge tone={q.courseId ? "neutral" : "info"}>{courseCode(q.courseId)}</Badge>}
                        {courseId && q.courseId == null && <Badge tone="info">Shared</Badge>}
                        <span>{q.points} pt · {DIFFICULTY_LABELS[q.difficulty]}</span>
                        {answerSummary(q) && <span className="max-w-[320px] truncate">· {answerSummary(q)}</span>}
                        {q.tags.map((t) => <span key={t} className="text-subtle">#{t}</span>)}
                        {q.origin !== "manual" && <Badge tone={q.origin === "imported" ? "neutral" : "spark"}>{ORIGIN_LABELS[q.origin]}</Badge>}
                        {q.usedIn > 0 && <span className="text-subtle">· in {q.usedIn} {q.usedIn === 1 ? "assessment" : "assessments"}</span>}
                      </div>
                    </button>
                    <span className="opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                      <IconButton icon={Trash2} label="Move to Trash" onClick={() => void trash("question", q.id, q.stem.slice(0, 40))} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
      {editing && <QuestionEditor initial={editing} onClose={() => setEditing(null)} />}
      {importing && <ImportDialog courseId={courseId} onClose={() => setImporting(false)} />}
      {drafting && <AiQuestionsDialog courseId={courseId} onClose={() => setDrafting(false)} />}
    </div>
  );
}

function ImportDialog({ courseId: initialCourse, onClose }: { courseId: string; onClose: () => void }) {
  const importQuestions = useAssessments((s) => s.importQuestions);
  const [courseId, setCourseId] = useState(initialCourse);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const parsed = useMemo(() => (text.trim() ? parseGift(text, courseId || null) : null), [text, courseId]);

  const run = async () => {
    if (!parsed?.questions.length) return;
    setBusy(true);
    setError(null);
    try {
      const ids = await importQuestions(courseId || null, "imported", parsed.questions);
      showToast({ message: `Added ${ids.length} ${ids.length === 1 ? "question" : "questions"} to the bank.` });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const byKind = parsed ? KINDS.map((k) => [k, parsed.questions.filter((q) => q.kind === k).length] as const).filter(([, n]) => n) : [];

  return (
    <Dialog title="Import questions" onClose={onClose} width={680} dismissible={!busy}
      footer={<>
        {error && <span role="alert" className="mr-auto flex items-center gap-1.5 text-[12.5px] text-danger"><AlertTriangle size={14} />{error}</span>}
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="primary" icon={busy ? LoaderCircle : undefined} disabled={busy || !parsed?.questions.length} onClick={() => void run()}>
          {parsed?.questions.length ? `Add ${parsed.questions.length} ${parsed.questions.length === 1 ? "question" : "questions"}` : "Add questions"}
        </Button>
      </>}>
      <div className="space-y-3">
        <p className="text-[13px] text-muted">
          Paste questions in GIFT format — the plain-text format Moodle and other question banks export — or open a .gift or .txt file.
          Multiple choice, multiple answers, true/false, short answer, numeric, matching and essay questions are read; titles and categories become tags.
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Add to"><CourseSelect value={courseId} allowShared onChange={setCourseId} /></Field>
          <Button icon={FileUp} onClick={() => file.current?.click()}>Open file…</Button>
          <input ref={file} type="file" accept=".gift,.txt,text/plain" className="hidden" onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            if (f.size > 5_000_000) return setError("That file is larger than 5 MB; split it into smaller files.");
            setText(await f.text());
          }} />
        </div>
        <textarea className={`${textareaClass} font-mono text-[12px]`} rows={10} value={text} onChange={(e) => setText(e.target.value)} aria-label="GIFT text"
          placeholder={"::Organelles::Which organelle makes ATP? {\n  =Mitochondrion\n  ~Ribosome\n  ~Nucleus\n}\n\nThe cell membrane is a lipid bilayer. {T}"} />
        {parsed && (
          <div className="rounded-lg border border-line px-3 py-2 text-[13px]">
            <div className="font-medium text-fg">
              {parsed.questions.length} {parsed.questions.length === 1 ? "question" : "questions"} read
              {byKind.length > 0 && <span className="font-normal text-muted"> · {byKind.map(([k, n]) => `${n} ${KIND_LABELS[k].toLowerCase()}`).join(", ")}</span>}
            </div>
            {parsed.problems.length > 0 && (
              <ul className="mt-1.5 space-y-0.5 text-xs text-warning">
                {parsed.problems.slice(0, 8).map((p) => <li key={p} className="flex gap-1.5"><AlertTriangle size={12} className="mt-0.5 shrink-0" />{p} It will be left out.</li>)}
                {parsed.problems.length > 8 && <li>…and {parsed.problems.length - 8} more left out.</li>}
              </ul>
            )}
            <p className="mt-1.5 text-[11.5px] text-subtle">Every question is checked again when added; if one is not complete (say, no correct option), nothing is added and you are told which.</p>
          </div>
        )}
      </div>
    </Dialog>
  );
}
