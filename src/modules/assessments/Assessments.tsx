import clsx from "clsx";
import {
  AlertTriangle, ArrowDown, ArrowLeft, ArrowUp, ClipboardCheck, Copy, Eye, FileDown, Heading, Layers, LoaderCircle, Plus, Printer, RefreshCw,
  Search, Shuffle, Trash2, X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Badge, Button, Card, EmptyState, Field, IconButton, inputCls, textareaClass } from "@/components/ui";
import { assessmentsApi, type Assessment, type AssessmentKind, type Difficulty, type Item, type Question, type QuestionKind, type Version } from "@/core/assessments/api";
import {
  ASSESSMENT_KINDS, assessmentTotals, blankAssessment, blankQuestion, DIFFICULTY_LABELS, fmtPoints, KIND_LABELS, KINDS, newItem,
  poolMatches, versionsDocument, type PrintOptions,
} from "@/core/assessments/model";
import { useAssessments } from "@/core/assessments/store";
import { api, errorMessage } from "@/core/data/backend";
import { useWorkspace } from "@/core/data/store";
import { defaultPaper, safeFileName, type ExportFormat, type Paper } from "@/core/export/document";
import { formatDate } from "@/core/util/format";
import { showToast } from "@/shell/Toasts";
import { QuestionEditor } from "./QuestionEditor";
import { courseLabel, CourseSelect, LabeledToggle, NumberInput, TagsInput } from "./shared";

export function AssessmentList({ courseId }: { courseId: string }) {
  const assessments = useAssessments((s) => s.assessments);
  const questions = useAssessments((s) => s.questions);
  const trash = useAssessments((s) => s.trash);
  const courses = useWorkspace((s) => s.courses);
  const [open, setOpen] = useState<Assessment | null>(null);
  const [newFor, setNewFor] = useState(courseId);
  const shown = assessments
    .filter((a) => !courseId || a.courseId === courseId)
    .sort((a, b) => (b.dueOn ?? "").localeCompare(a.dueOn ?? "") || b.updatedAt.localeCompare(a.updatedAt));

  if (open) {
    const live = assessments.find((a) => a.id === open.id) ?? open;
    return <AssessmentEditor key={live.id || "new"} initial={live} onBack={() => setOpen(null)} onCreated={(a) => setOpen(a)} />;
  }

  const create = (
    <div className="flex items-center gap-1.5">
      {!courseId && <CourseSelect value={newFor} onChange={setNewFor} className="w-56" label="Course of the new assessment" />}
      <Button variant="primary" icon={Plus} disabled={!(courseId || newFor)} onClick={() => setOpen(blankAssessment(courseId || newFor))}>New assessment</Button>
    </div>
  );

  return (
    <div className="space-y-3">
      {shown.length === 0 ? (
        <EmptyState icon={ClipboardCheck} title="No assessments yet" action={create}>
          Build a quiz, test or exam from questions in the bank, add pools that draw questions at random, then make versions A, B, C to print with their answer keys.
        </EmptyState>
      ) : (
        <>
          <div className="flex justify-end">{create}</div>
          <div className="overflow-hidden rounded-xl border border-line bg-surface">
            <table className="w-full text-[13px]">
              <thead className="bg-surface-2 text-left text-xs text-muted">
                <tr>
                  <th className="px-4 py-2 font-medium">Title</th>
                  {!courseId && <th className="px-2 py-2 font-medium">Course</th>}
                  <th className="px-2 py-2 font-medium">Type</th>
                  <th className="px-2 py-2 font-medium">Due</th>
                  <th className="px-2 py-2 text-right font-medium">Questions</th>
                  <th className="px-2 py-2 font-medium">Versions</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {shown.map((a) => {
                  const t = assessmentTotals(a, questions);
                  const stale = a.versions.some((v) => v.stale);
                  return (
                    <tr key={a.id} className="group cursor-pointer border-t border-line hover:bg-hover/50" onClick={() => setOpen(a)}>
                      <td className="px-4 py-2 font-medium text-fg">{a.title}</td>
                      {!courseId && <td className="px-2 py-2 text-muted">{courses.find((c) => c.id === a.courseId)?.code}</td>}
                      <td className="px-2 py-2 text-muted">{ASSESSMENT_KINDS[a.kind]}</td>
                      <td className="px-2 py-2 text-muted">{a.dueOn ? formatDate(a.dueOn) : "—"}</td>
                      <td className="px-2 py-2 text-right tabular-nums text-muted">{t.count} · {t.points} pt</td>
                      <td className="px-2 py-2">
                        {a.versions.length ? <span className="text-muted">{a.versions.map((v) => v.label).join(", ")}</span> : <span className="text-subtle">None yet</span>}
                        {stale && <Badge tone="warning" className="ml-1.5">Out of date</Badge>}
                      </td>
                      <td className="px-2" onClick={(e) => e.stopPropagation()}>
                        <span className="opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                          <IconButton icon={Trash2} label="Move to Trash" onClick={() => void trash("assessment", a.id, a.title)} />
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

const ITEM_ICON = { question: ClipboardCheck, pool: Shuffle, section: Heading } as const;

function AssessmentEditor({ initial, onBack, onCreated }: { initial: Assessment; onBack: () => void; onCreated: (a: Assessment) => void }) {
  const questions = useAssessments((s) => s.questions);
  const rubrics = useAssessments((s) => s.rubrics);
  const saveAssessment = useAssessments((s) => s.saveAssessment);
  const course = useWorkspace((s) => s.courses.find((c) => c.id === initial.courseId));
  const [a, setA] = useState(initial);
  const [dirty, setDirty] = useState(!initial.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [writing, setWriting] = useState<Question | null>(null);
  // Versions are made by Rust and arrive with the saved assessment; keep them current here.
  useEffect(() => setA((x) => ({ ...x, versions: initial.versions })), [initial.versions]);

  const set = (patch: Partial<Assessment>) => { setA((x) => ({ ...x, ...patch })); setDirty(true); };
  const setItem = (i: number, patch: Partial<Item>) => set({ items: a.items.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const move = (i: number, d: number) => { const items = [...a.items]; const [x] = items.splice(i, 1); items.splice(i + d, 0, x!); set({ items }); };
  const byId = useMemo(() => new Map(questions.map((q) => [q.id, q])), [questions]);
  const fixed = useMemo(() => new Set(a.items.filter((i) => i.kind === "question" && i.questionId).map((i) => i.questionId!)), [a.items]);
  const totals = assessmentTotals(a, questions);
  const usableRubrics = rubrics.filter((r) => r.courseId == null || r.courseId === a.courseId);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const saved = await saveAssessment(a);
      setA(saved);
      setDirty(false);
      if (!initial.id) onCreated(saved);
      showToast({ message: `Saved “${saved.title}”.` });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" icon={ArrowLeft} onClick={onBack}>{dirty ? "Back without saving" : "All assessments"}</Button>
        <div className="min-w-0 flex-1 truncate text-[15px] font-semibold">{a.title || "New assessment"} <span className="text-[13px] font-normal text-muted">· {courseLabel(course)}</span></div>
        {error && <span role="alert" className="flex items-center gap-1.5 text-[12.5px] text-danger"><AlertTriangle size={14} />{error}</span>}
        <Button variant="primary" icon={busy ? LoaderCircle : undefined} disabled={busy || !dirty} onClick={() => void save()}>{dirty ? "Save" : "Saved"}</Button>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-4">
          <Card title="Details">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <div className="col-span-2"><Field label="Title"><input className={inputCls()} value={a.title} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Unit 3 quiz" autoFocus={!a.id} /></Field></div>
              <Field label="Type">
                <select className={inputCls()} value={a.kind} onChange={(e) => set({ kind: e.target.value as AssessmentKind })}>
                  {(Object.keys(ASSESSMENT_KINDS) as AssessmentKind[]).map((k) => <option key={k} value={k}>{ASSESSMENT_KINDS[k]}</option>)}
                </select>
              </Field>
              <Field label="Due"><input type="date" className={inputCls()} value={a.dueOn ?? ""} onChange={(e) => set({ dueOn: e.target.value || null })} /></Field>
              <Field label="Time (minutes)"><NumberInput label="Time in minutes" value={a.durationMinutes} min={1} onChange={(v) => set({ durationMinutes: v == null ? null : Math.round(v) })} className="w-full" /></Field>
              <Field label="Rubric for the whole task">
                <select className={inputCls()} value={a.rubricId ?? ""} onChange={(e) => set({ rubricId: e.target.value || null })}>
                  <option value="">None</option>
                  {usableRubrics.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
                </select>
              </Field>
              <div className="col-span-2 flex flex-col justify-end gap-1.5 pb-1">
                <LabeledToggle checked={a.shuffleQuestions} onChange={(v) => set({ shuffleQuestions: v })} label="Shuffle questions in each version (within each part)" />
                <LabeledToggle checked={a.shuffleOptions} onChange={(v) => set({ shuffleOptions: v })} label="Shuffle answer options" />
              </div>
            </div>
            <div className="mt-3">
              <Field label="Instructions for students"><textarea className={textareaClass} rows={2} value={a.instructions} onChange={(e) => set({ instructions: e.target.value })} placeholder="e.g. Answer all questions. Calculators are allowed." /></Field>
            </div>
          </Card>

          <Card title={`Questions · ${totals.count} on each paper · ${fmtPoints(totals.points)}`}
            actions={<div className="flex gap-1.5">
              <Button size="sm" icon={Plus} onClick={() => setPicking(true)}>From the bank</Button>
              <Button size="sm" icon={Plus} onClick={() => setWriting(blankQuestion("single", a.courseId))}>Write new</Button>
              <Button size="sm" icon={Shuffle} onClick={() => set({ items: [...a.items, newItem("pool")] })}>Random pool</Button>
              <Button size="sm" icon={Heading} onClick={() => set({ items: [...a.items, newItem("section")] })}>Part heading</Button>
            </div>}>
            {totals.short.length > 0 && (
              <div className="mb-2 space-y-0.5 rounded-lg border border-warning/30 bg-warning/8 px-3 py-2 text-xs text-warning">
                {totals.short.map((s) => <div key={s} className="flex items-center gap-1.5"><AlertTriangle size={12} />{s}. Versions cannot be made until there are enough.</div>)}
              </div>
            )}
            {a.items.length === 0 ? (
              <p className="py-6 text-center text-[13px] text-muted">Add questions from the bank, a pool that draws questions at random, or a heading to split the paper into parts.</p>
            ) : (
              <ol className="space-y-1.5">
                {a.items.map((it, i) => {
                  const Icon = ITEM_ICON[it.kind];
                  const q = it.questionId ? byId.get(it.questionId) : undefined;
                  return (
                    <li key={it.id} className={clsx("flex items-start gap-2 rounded-lg border px-2.5 py-2", it.kind === "section" ? "border-accent/30 bg-accent-soft/40" : "border-line")}>
                      <Icon size={15} className="mt-1.5 shrink-0 text-muted" />
                      <div className="min-w-0 flex-1">
                        {it.kind === "question" && (
                          q ? (
                            <div className="flex items-start gap-2">
                              <button className="min-w-0 flex-1 text-left text-[13px] text-fg hover:underline" onClick={() => setWriting(q)}>{q.stem}</button>
                              <Badge>{KIND_LABELS[q.kind]}</Badge>
                              <NumberInput label="Points" value={it.points} placeholder={String(q.points)} min={0} className="w-16 h-7" onChange={(v) => setItem(i, { points: v })} />
                            </div>
                          ) : <span className="text-[13px] text-danger">This question is in the Trash or was deleted.</span>
                        )}
                        {it.kind === "section" && (
                          <div className="space-y-1">
                            <input className={inputCls("h-7 font-medium")} value={it.title} onChange={(e) => setItem(i, { title: e.target.value })} placeholder="Part heading" aria-label="Part heading" />
                            <input className={inputCls("h-7 text-[12px]")} value={it.body} onChange={(e) => setItem(i, { body: e.target.value })} placeholder="Instructions for this part (optional)" aria-label="Part instructions" />
                          </div>
                        )}
                        {it.kind === "pool" && <PoolEditor item={it} onChange={(patch) => setItem(i, patch)} available={poolMatches(it.pool, a.courseId, questions, fixed).length} />}
                      </div>
                      <IconButton icon={ArrowUp} label="Move up" disabled={i === 0} onClick={() => move(i, -1)} />
                      <IconButton icon={ArrowDown} label="Move down" disabled={i === a.items.length - 1} onClick={() => move(i, 1)} />
                      <IconButton icon={X} label="Remove from this assessment" onClick={() => set({ items: a.items.filter((_, j) => j !== i) })} />
                    </li>
                  );
                })}
              </ol>
            )}
          </Card>
        </div>
        <VersionsCard a={a} dirty={dirty} />
      </div>

      {picking && (
        <BankPicker courseId={a.courseId} exclude={fixed} onClose={() => setPicking(false)}
          onPick={(ids) => set({ items: [...a.items, ...ids.map((id) => newItem("question", id))] })} />
      )}
      {writing && (
        <QuestionEditor initial={writing} onClose={() => setWriting(null)}
          onSaved={(q) => { if (!fixed.has(q.id) && !writing.id) set({ items: [...a.items, newItem("question", q.id)] }); }} />
      )}
    </div>
  );
}

function PoolEditor({ item, onChange, available }: { item: Item; onChange: (patch: Partial<Item>) => void; available: number }) {
  const p = item.pool;
  const setPool = (patch: Partial<Item["pool"]>) => onChange({ pool: { ...p, ...patch } });
  const chip = <T extends string>(list: T[], v: T, label: string, key: "kinds" | "difficulties") => {
    const on = list.includes(v);
    return (
      <button key={v} type="button" aria-pressed={on} onClick={() => setPool({ [key]: on ? list.filter((x) => x !== v) : [...list, v] } as Partial<Item["pool"]>)}
        className={clsx("rounded-full border px-2 py-0.5 text-[11px]", on ? "border-accent bg-accent-soft text-fg" : "border-line text-muted hover:border-line-strong")}>{label}</button>
    );
  };
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
        <span>Draw</span>
        <NumberInput label="How many to draw" value={p.count} min={1} className="w-14 h-7" onChange={(v) => setPool({ count: Math.max(1, Math.round(v ?? 1)) })} />
        <span>at random from questions tagged</span>
        <TagsInput value={p.tags} onChange={(tags) => setPool({ tags })} placeholder="any tag" className="h-7 w-44" />
        <span className={clsx("text-xs", available < p.count ? "text-warning" : "text-muted")}>{available} available</span>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {KINDS.map((k) => chip<QuestionKind>(p.kinds, k, KIND_LABELS[k], "kinds"))}
        <span className="mx-1 text-line-strong">|</span>
        {(Object.keys(DIFFICULTY_LABELS) as Difficulty[]).map((d) => chip<Difficulty>(p.difficulties, d, DIFFICULTY_LABELS[d], "difficulties"))}
      </div>
      <div className="flex flex-wrap items-center gap-3 text-[12px] text-muted">
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={p.includeShared} onChange={() => setPool({ includeShared: !p.includeShared })} />Include shared questions</label>
        <input className={inputCls("h-7 w-44 text-[12px]")} value={item.title} onChange={(e) => onChange({ title: e.target.value })} placeholder="Name (for messages)" aria-label="Pool name" />
        <span className="flex items-center gap-1">Points each <NumberInput label="Points for each drawn question" value={item.points} placeholder="own" min={0} className="w-14 h-7" onChange={(v) => onChange({ points: v })} /></span>
      </div>
    </div>
  );
}

function BankPicker({ courseId, exclude, onPick, onClose }: { courseId: string; exclude: Set<string>; onPick: (ids: string[]) => void; onClose: () => void }) {
  const questions = useAssessments((s) => s.questions);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const list = questions
    .filter((q) => (q.courseId === courseId || q.courseId == null) && !exclude.has(q.id))
    .filter((q) => !query.trim() || q.stem.toLowerCase().includes(query.trim().toLowerCase()) || q.tags.some((t) => t.toLowerCase().includes(query.trim().toLowerCase())));
  return (
    <Dialog title="Add questions from the bank" onClose={onClose} width={720}
      footer={<>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!picked.length} onClick={() => { onPick(picked); onClose(); }}>Add {picked.length || ""} {picked.length === 1 ? "question" : "questions"}</Button>
      </>}>
      <div className="relative mb-2">
        <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-subtle" />
        <input className={inputCls("pl-8")} placeholder="Search questions and tags" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus aria-label="Search questions" />
      </div>
      {list.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-muted">No more questions in this course's bank or the shared bank. Write one with “Write new”.</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {list.map((q) => (
            <li key={q.id}>
              <label className="flex cursor-pointer items-start gap-2.5 px-3 py-2 hover:bg-hover/50">
                <input type="checkbox" className="mt-1" checked={picked.includes(q.id)} onChange={() => setPicked((p) => (p.includes(q.id) ? p.filter((x) => x !== q.id) : [...p, q.id]))} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] text-fg">{q.stem}</span>
                  <span className="text-[11.5px] text-muted">{KIND_LABELS[q.kind]} · {q.points} pt{q.tags.length ? ` · ${q.tags.map((t) => `#${t}`).join(" ")}` : ""}{q.courseId == null ? " · shared" : ""}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

function VersionsCard({ a, dirty }: { a: Assessment; dirty: boolean }) {
  const makeVersions = useAssessments((s) => s.makeVersions);
  const deleteVersion = useAssessments((s) => s.deleteVersion);
  const [count, setCount] = useState<number | null>(2);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  const stale = a.versions.some((v) => v.stale);

  const make = async (replace: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const n = Math.min(Math.max(Math.round(count ?? 1), 1), 26);
      await makeVersions(a.id, n, replace);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Versions" icon={Layers}>
      {!a.id ? (
        <p className="text-[13px] text-muted">Save the assessment first; then make versions to print.</p>
      ) : (
        <div className="space-y-3">
          <p className="text-xs text-muted">
            Each version is a fixed paper: questions drawn from pools, order and options shuffled, with its own answer key.
            {" "}It does not change when you edit questions later.
          </p>
          {a.versions.length > 0 && (
            <ul className="divide-y divide-line rounded-lg border border-line">
              {a.versions.map((v) => (
                <li key={v.id} className="flex items-center gap-2 px-3 py-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-md bg-accent-soft text-[13px] font-semibold text-accent">{v.label}</span>
                  <div className="min-w-0 flex-1 text-xs text-muted">
                    {v.questions} questions · {v.totalPoints} pt
                    <div className="text-[11px] text-subtle">Made {formatDate(v.createdAt.slice(0, 10))}</div>
                  </div>
                  {v.stale && <Badge tone="warning">Out of date</Badge>}
                  <IconButton icon={Eye} label="Preview" onClick={() => setPreview(v.id)} />
                  <IconButton icon={Trash2} label={`Delete version ${v.label}`} onClick={() => void deleteVersion(a.id, v.id).catch((e) => setError(errorMessage(e)))} />
                </li>
              ))}
            </ul>
          )}
          {stale && <p className="text-xs text-warning">Questions or settings changed after some versions were made. Remake them if you have not printed them yet.</p>}
          {error && <p role="alert" className="flex items-start gap-1.5 text-xs text-danger"><AlertTriangle size={13} className="mt-0.5 shrink-0" />{error}</p>}
          <div className="flex flex-wrap items-center gap-1.5">
            <NumberInput label="Number of versions" value={count} min={1} className="w-14" onChange={setCount} />
            {a.versions.length === 0 ? (
              <Button variant="primary" icon={busy ? LoaderCircle : Copy} disabled={busy || dirty} onClick={() => void make(false)}>Make versions</Button>
            ) : (
              <>
                <Button icon={busy ? LoaderCircle : RefreshCw} disabled={busy || dirty} onClick={() => void make(true)}>Remake all</Button>
                <Button icon={Plus} disabled={busy || dirty || a.versions.length >= 26} onClick={() => void make(false)}>Add more</Button>
              </>
            )}
          </div>
          {dirty && <p className="text-[11.5px] text-subtle">Save your changes before making versions.</p>}
          {a.versions.length > 0 && <Button className="w-full" icon={Printer} onClick={() => setPrinting(true)}>Print or export…</Button>}
        </div>
      )}
      {preview && <VersionPreview id={preview} onClose={() => setPreview(null)} />}
      {printing && <PrintDialog a={a} onClose={() => setPrinting(false)} />}
    </Card>
  );
}

function VersionPreview({ id, onClose }: { id: string; onClose: () => void }) {
  const [v, setV] = useState<Version | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [answers, setAnswers] = useState(false);
  useEffect(() => {
    assessmentsApi.version(id).then(setV, (e) => setError(errorMessage(e)));
  }, [id]);
  return (
    <Dialog title={v ? `${v.paper.title} · Version ${v.label}` : "Version"} onClose={onClose} width={780}>
      {error && <p className="text-[13px] text-danger">{error}</p>}
      {!v && !error && <p className="text-[13px] text-muted">Loading…</p>}
      {v && (
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <LabeledToggle checked={answers} onChange={setAnswers} label="Show answers" />
            <span className="ml-auto text-xs text-muted">{v.paper.questionCount} questions · {fmtPoints(v.paper.totalPoints)}</span>
            {v.stale && <Badge tone="warning">Out of date</Badge>}
          </div>
          {v.paper.instructions && <p className="whitespace-pre-wrap text-[13px] italic text-muted">{v.paper.instructions}</p>}
          {v.paper.sections.map((s, si) => (
            <section key={si} className="space-y-3">
              {s.title && <h3 className="border-b border-line pb-1 text-[14px] font-semibold">{s.title}</h3>}
              {s.body && <p className="text-[12.5px] text-muted">{s.body}</p>}
              {s.questions.map((q) => (
                <div key={q.number} className="text-[13px]">
                  <div className="flex gap-2"><span className="font-semibold">{q.number}.</span><span className="min-w-0 flex-1 whitespace-pre-wrap">{q.stem}</span><span className="text-xs text-subtle">{q.points} pt</span></div>
                  {q.options.length > 0 && (
                    <ol className="mt-1 list-[upper-alpha] pl-10 text-muted">
                      {q.options.map((o, i) => <li key={i}>{o}</li>)}
                    </ol>
                  )}
                  {q.left.length > 0 && (
                    <div className="mt-1 grid grid-cols-2 gap-x-6 pl-6 text-muted">
                      <ol className="list-decimal pl-4">{q.left.map((l, i) => <li key={i}>{l}</li>)}</ol>
                      <ol className="list-[upper-alpha] pl-4">{q.right.map((r, i) => <li key={i}>{r}</li>)}</ol>
                    </div>
                  )}
                  {(q.kind === "short" || q.kind === "essay") && <div className="ml-6 mt-1 text-xs text-subtle">[{q.lines} answer {q.lines === 1 ? "line" : "lines"}]</div>}
                  {q.kind === "numeric" && <div className="ml-6 mt-1 text-xs text-subtle">Answer: ________ {q.unit}</div>}
                  {answers && (q.key || q.guidance) && <div className="ml-6 mt-1 rounded bg-success/10 px-2 py-1 text-[12.5px] text-success">{q.key || q.guidance}</div>}
                </div>
              ))}
            </section>
          ))}
        </div>
      )}
    </Dialog>
  );
}

const PRINT_KEY = "edudesk.assessmentPrint";

function PrintDialog({ a, onClose }: { a: Assessment; onClose: () => void }) {
  const rubrics = useAssessments((s) => s.rubrics);
  const course = useWorkspace((s) => s.courses.find((c) => c.id === a.courseId));
  const [o, setO] = useState<PrintOptions & { format: ExportFormat }>(() => {
    const base = { content: "both" as const, paper: defaultPaper() as Paper, nameLine: true, showPoints: true, format: "pdf" as ExportFormat };
    try { return { ...base, ...(JSON.parse(localStorage.getItem(PRINT_KEY) ?? "null") ?? {}) }; } catch { return base; }
  });
  const [chosen, setChosen] = useState<string[]>(a.versions.map((v) => v.id));
  const [hideStudents, setHideStudents] = useState(true);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof o>) => setO((x) => ({ ...x, ...patch }));

  const run = async () => {
    setBusy(true);
    try {
      localStorage.setItem(PRINT_KEY, JSON.stringify(o));
      const versions = await Promise.all(a.versions.filter((v) => chosen.includes(v.id)).map((v) => assessmentsApi.version(v.id)));
      const doc = versionsDocument(versions, { courseLabel: courseLabel(course), rubrics }, o);
      const labels = versions.map((v) => v.label).join("");
      const what = o.content === "key" ? " answer key" : o.content === "both" ? " with key" : "";
      const name = safeFileName(`${course?.code ?? ""} ${a.title} ${labels.length > 1 ? `versions ${labels}` : `version ${labels}`}${what}`.trim(), o.format);
      const saved = await api.exportDocument(doc, o.format, name, hideStudents);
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

  const Choice = <T extends string>({ value, options, onChange, label }: { value: T; options: Array<{ id: T; label: string; hint?: string }>; onChange: (v: T) => void; label: string }) => (
    <div role="radiogroup" aria-label={label} className="flex gap-2">
      {options.map((x) => (
        <button key={x.id} role="radio" aria-checked={value === x.id} onClick={() => onChange(x.id)}
          className={clsx("flex-1 rounded-lg border px-3 py-2 text-left text-[13px]", value === x.id ? "border-accent bg-accent-soft" : "border-line hover:border-line-strong")}>
          <div className="font-medium">{x.label}</div>
          {x.hint && <div className="text-[11.5px] text-muted">{x.hint}</div>}
        </button>
      ))}
    </div>
  );

  return (
    <Dialog title="Print or export" onClose={onClose} width={560}
      footer={<>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon={busy ? LoaderCircle : FileDown} disabled={busy || chosen.length === 0} onClick={() => void run()}>
          {busy ? "Preparing…" : `Export ${o.format === "pdf" ? "PDF" : "Word file"}…`}
        </Button>
      </>}>
      <div className="space-y-4">
        <Field label="Versions">
          <div className="flex flex-wrap gap-3 text-[13px]">
            {a.versions.map((v) => (
              <label key={v.id} className="flex items-center gap-1.5">
                <input type="checkbox" checked={chosen.includes(v.id)} onChange={() => setChosen((c) => (c.includes(v.id) ? c.filter((x) => x !== v.id) : [...c, v.id]))} />
                Version {v.label}{v.stale && <span className="text-warning"> (out of date)</span>}
              </label>
            ))}
          </div>
        </Field>
        <Field label="Contents">
          <Choice label="Contents" value={o.content} onChange={(content) => set({ content })} options={[
            { id: "paper", label: "Papers", hint: "For students" },
            { id: "key", label: "Answer keys", hint: "For you" },
            { id: "both", label: "Both", hint: "Keys on their own pages" },
          ]} />
        </Field>
        <Field label="Format">
          <Choice label="Format" value={o.format} onChange={(format) => set({ format })} options={[
            { id: "pdf", label: "PDF", hint: "To print as is" },
            { id: "docx", label: "Word (.docx)", hint: "To adjust the layout" },
          ]} />
        </Field>
        <Field label="Paper">
          <Choice<Paper> label="Paper" value={o.paper} onChange={(paper) => set({ paper })} options={[{ id: "a4", label: "A4" }, { id: "us-letter", label: "US Letter" }]} />
        </Field>
        <div className="space-y-1.5 text-[13px]">
          <label className="flex items-center gap-2"><input type="checkbox" checked={o.nameLine} onChange={() => set({ nameLine: !o.nameLine })} />Name and date line at the top</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={o.showPoints} onChange={() => set({ showPoints: !o.showPoints })} />Points next to each question</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={hideStudents} onChange={() => setHideStudents(!hideStudents)} />Hide any student names that appear in the text</label>
        </div>
      </div>
    </Dialog>
  );
}
