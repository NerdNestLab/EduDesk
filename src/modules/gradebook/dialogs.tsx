import { AlertTriangle, ArrowLeft, ArrowRight, FileDown, LoaderCircle, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Badge, Button, Field, IconButton, Toggle, inputCls } from "@/components/ui";
import { assessmentTotals } from "@/core/assessments/model";
import { useAssessments } from "@/core/assessments/store";
import type { Rubric } from "@/core/assessments/api";
import { errorMessage } from "@/core/data/backend";
import { track } from "@/core/data/persist";
import type { Course } from "@/core/data/types";
import {
  SCALE_PRESETS, gradebookApi, type Band, type ExportOptions, type GradeCategory, type GradeColumn, type GradeSettings, type Gradebook, type Identify,
} from "@/core/gradebook/api";
import { fmtPoints } from "@/core/gradebook/input";
import { cellKey, useGradebook } from "@/core/gradebook/store";
import { showToast } from "@/shell/Toasts";
import { categoryColor } from "./colors";
import { studentLabel } from "./labels";

type Meta = Omit<Gradebook, "scores" | "results">;

async function run(fn: () => Promise<Gradebook>, done: () => void, setBusy: (b: boolean) => void) {
  setBusy(true);
  try {
    await useGradebook.getState().flush();
    const book = await track(fn);
    useGradebook.getState().replace(book);
    done();
  } catch (e) {
    showToast({ message: errorMessage(e) });
  } finally {
    setBusy(false);
  }
}

const KIND_WORDS: Record<string, string[]> = {
  quiz: ["quiz"], test: ["test", "exam"], exam: ["exam", "test"], assignment: ["assign", "homework"], project: ["project"], other: [],
};

// ───────────────────────────── column ─────────────────────────────

export function ColumnDialog({ initial, book, course, onClose }: { initial: GradeColumn; book: Meta; course: Course; onClose: () => void }) {
  const [c, setC] = useState<GradeColumn>(initial);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const bank = useAssessments();
  useEffect(() => { void bank.load(); }, [bank]);
  const isNew = !initial.id;
  const index = book.columns.findIndex((x) => x.id === initial.id);
  const set = (patch: Partial<GradeColumn>) => setC((x) => ({ ...x, ...patch }));
  const cells = useGradebook((s) => s.cells);
  const scoreCount = useMemo(() => (isNew ? 0 : book.students.filter((st) => cells[cellKey(st.id, initial.id)]).length), [cells, book.students, initial.id, isNew]);

  const linked = new Set(book.columns.filter((x) => x.assessmentId && x.id !== initial.id).map((x) => x.assessmentId!));
  const assessments = bank.assessments.filter((a) => a.courseId === course.id && !linked.has(a.id));
  const rubrics = bank.rubrics.filter((r) => r.courseId === course.id || r.courseId == null);
  const rubric = rubrics.find((r) => r.id === c.rubricId);

  const pickAssessment = (id: string) => {
    const a = bank.assessments.find((x) => x.id === id);
    if (!a) { set({ assessmentId: null }); return; }
    const total = a.versions[0]?.totalPoints || assessmentTotals(a, bank.questions).points || bank.rubrics.find((r) => r.id === a.rubricId)?.maxPoints || 10;
    const words = KIND_WORDS[a.kind] ?? [];
    const cat = book.categories.find((k) => words.some((w) => k.name.toLowerCase().includes(w)));
    set({ assessmentId: a.id, title: a.title, maxPoints: total, dueOn: a.dueOn, rubricId: a.rubricId, categoryId: c.categoryId ?? cat?.id ?? null });
  };

  const save = () => void run(() => gradebookApi.saveColumn(c), onClose, setBusy);
  const moveTo = (to: number) => void run(() => gradebookApi.moveColumn(initial.id, to), onClose, setBusy);
  const remove = () => void run(() => gradebookApi.deleteColumn(initial.id), () => {
    showToast({ message: `Deleted “${initial.title}” and its ${scoreCount} ${scoreCount === 1 ? "grade" : "grades"}.` });
    onClose();
  }, setBusy);

  return (
    <Dialog
      title={isNew ? "Add a grade column" : `Column: ${initial.title}`}
      onClose={onClose}
      width={560}
      footer={
        <>
          {!isNew && !confirmDelete && <Button variant="danger" icon={Trash2} className="mr-auto" onClick={() => setConfirmDelete(true)}>Delete…</Button>}
          {confirmDelete && (
            <span className="mr-auto flex items-center gap-2 text-[13px] text-danger">
              Delete it and {scoreCount} {scoreCount === 1 ? "grade" : "grades"}?
              <Button variant="danger" size="sm" disabled={busy} onClick={remove}>Delete for good</Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>Keep</Button>
            </span>
          )}
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={busy ? LoaderCircle : undefined} disabled={busy || !c.title.trim() || !(c.maxPoints > 0)} onClick={save}>{isNew ? "Add column" : "Save"}</Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3 text-[13px]">
        {(isNew || c.assessmentId) && (
          <div className="col-span-2">
            <Field label="From an assessment" hint={isNew ? "Takes its title, points, due date and rubric; you can change them." : "Linked: deleting the assessment keeps this column and its grades."}>
              <select className={inputCls()} value={c.assessmentId ?? ""} onChange={(e) => pickAssessment(e.target.value)} disabled={!isNew}>
                <option value="">None: a free-standing column</option>
                {(isNew ? assessments : bank.assessments.filter((a) => a.id === c.assessmentId)).map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
              </select>
            </Field>
          </div>
        )}
        <div className="col-span-2">
          <Field label="Title">
            <input className={inputCls()} value={c.title} maxLength={120} autoFocus onChange={(e) => set({ title: e.target.value })} placeholder="Quiz 4, Lab report 2…" />
          </Field>
        </div>
        <Field label="Short title" hint="Shown in the grid header (12 characters).">
          <input className={inputCls()} value={c.shortTitle} maxLength={12} onChange={(e) => set({ shortTitle: e.target.value })} placeholder="Q4" />
        </Field>
        <Field label="Out of (points)">
          <input className={inputCls()} type="number" min={0.5} max={10000} step="any" value={Number.isFinite(c.maxPoints) ? c.maxPoints : ""} onChange={(e) => set({ maxPoints: Number(e.target.value) })} />
        </Field>
        <Field label="Category">
          <select className={inputCls()} value={c.categoryId ?? ""} onChange={(e) => set({ categoryId: e.target.value || null })}>
            <option value="">{book.categories.length ? "None (not counted)" : "None"}</option>
            {book.categories.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
          </select>
        </Field>
        <Field label="Due">
          <input className={inputCls()} type="date" value={c.dueOn ?? ""} onChange={(e) => set({ dueOn: e.target.value || null })} />
        </Field>
        <div className="col-span-2">
          <Field label="Mark with a rubric" hint={rubric ? `Rubric points (out of ${fmtPoints(rubric.maxPoints)}) are scaled to ${fmtPoints(c.maxPoints)}. You can still type a score.` : "Optional: choose a level for each criterion instead of typing a score."}>
            <select className={inputCls()} value={c.rubricId ?? ""} onChange={(e) => set({ rubricId: e.target.value || null })}>
              <option value="">No rubric</option>
              {rubrics.map((r) => <option key={r.id} value={r.id}>{r.title}{r.courseId ? "" : " (shared)"}</option>)}
            </select>
          </Field>
          {!isNew && initial.rubricId && c.rubricId !== initial.rubricId && (
            <p className="mt-1 text-xs text-warning">Levels chosen with the old rubric will be removed; the points stay.</p>
          )}
        </div>
        <label className="col-span-2 flex items-center gap-2">
          <Toggle checked={!c.counts} onChange={(v) => set({ counts: !v, extraCredit: v ? false : c.extraCredit })} label="Practice: not counted" />
          Practice: shown, but not counted in any average
        </label>
        <label className="col-span-2 flex items-center gap-2">
          <Toggle checked={c.extraCredit} disabled={!c.counts} onChange={(v) => set({ extraCredit: v })} label="Extra credit" />
          Extra credit: its points are added without adding to the total
        </label>
        {!isNew && book.columns.length > 1 && (
          <div className="col-span-2 flex items-center gap-2 border-t border-line pt-3 text-xs text-muted">
            Position {index + 1} of {book.columns.length}
            <IconButton icon={ArrowLeft} label="Move left" disabled={busy || index <= 0} onClick={() => moveTo(index - 1)} />
            <IconButton icon={ArrowRight} label="Move right" disabled={busy || index >= book.columns.length - 1} onClick={() => moveTo(index + 1)} />
          </div>
        )}
      </div>
    </Dialog>
  );
}

// ───────────────────────────── categories and scale ─────────────────────────────

export function SetupDialog({ book, onClose }: { book: Meta; onClose: () => void }) {
  const [cats, setCats] = useState<GradeCategory[]>(book.categories);
  const [scale, setScale] = useState<Band[]>(book.settings.scale);
  const [decimals, setDecimals] = useState(book.settings.decimals);
  const [busy, setBusy] = useState(false);
  const total = cats.reduce((a, k) => a + (Number.isFinite(k.weight) ? k.weight : 0), 0);
  const removed = book.categories.filter((k) => !cats.some((x) => x.id === k.id));
  const orphaned = book.columns.filter((c) => removed.some((k) => k.id === c.categoryId)).length;
  const setCat = (i: number, patch: Partial<GradeCategory>) => setCats((x) => x.map((k, j) => (j === i ? { ...k, ...patch } : k)));
  const setBand = (i: number, patch: Partial<Band>) => setScale((x) => x.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  const settings: GradeSettings = { scale, decimals };

  return (
    <Dialog
      title="Categories and grading scale"
      onClose={onClose}
      width={640}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={busy ? LoaderCircle : undefined} disabled={busy} onClick={() => void run(() => gradebookApi.saveSetup(book.courseId, settings, cats), onClose, setBusy)}>Save</Button>
        </>
      }
    >
      <div className="space-y-5 text-[13px]">
        <section>
          <h3 className="mb-1 font-semibold">Weighted categories</h3>
          <p className="mb-2 text-xs text-muted">
            The final grade is the weighted average of the category percentages. Weights are relative (3 and 1 work as well as 75 and 25); a category with nothing graded yet is left out and the others share its weight. Without categories, the final grade is total points.
          </p>
          {cats.length > 0 && (
            <div className="mb-2 grid grid-cols-[1fr_90px_110px_32px] items-center gap-2 text-xs text-muted">
              <span>Name</span><span>Weight</span><span>Drop lowest</span><span />
            </div>
          )}
          <div className="space-y-1.5">
            {cats.map((k, i) => (
              <div key={k.id || i} className="grid grid-cols-[1fr_90px_110px_32px] items-center gap-2">
                <span className="flex items-center gap-2">
                  <span className="size-2.5 shrink-0 rounded-full" style={{ background: categoryColor(k, i) }} />
                  <input aria-label="Category name" className={inputCls()} value={k.name} maxLength={60} onChange={(e) => setCat(i, { name: e.target.value })} />
                </span>
                <input aria-label={`${k.name} weight`} className={inputCls()} type="number" min={0} max={1000} step="any" value={Number.isFinite(k.weight) ? k.weight : ""} onChange={(e) => setCat(i, { weight: Number(e.target.value) })} />
                <select aria-label={`${k.name}: drop lowest`} className={inputCls()} value={k.dropLowest} onChange={(e) => setCat(i, { dropLowest: Number(e.target.value) })}>
                  {[0, 1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n === 0 ? "None" : `${n} lowest`}</option>)}
                </select>
                <IconButton icon={Trash2} label={`Remove ${k.name || "category"}`} onClick={() => setCats((x) => x.filter((_, j) => j !== i))} />
              </div>
            ))}
          </div>
          <div className="mt-2 flex items-center gap-3">
            <Button size="sm" icon={Plus} onClick={() => setCats((x) => [...x, { id: "", name: "", weight: 0, dropLowest: 0, color: "", position: x.length }])}>Add category</Button>
            {cats.length > 0 && (
              <span className={total === 100 ? "text-xs text-muted" : "text-xs text-warning"}>
                Weights add up to {fmtPoints(total)}{total === 100 ? "" : " — fine, they are used as proportions"}
              </span>
            )}
          </div>
          {orphaned > 0 && (
            <p className="mt-2 flex items-start gap-2 rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              {orphaned} {orphaned === 1 ? "column" : "columns"} will have no category and will not count until you give them one. Their grades are kept.
            </p>
          )}
        </section>

        <section>
          <div className="mb-1 flex items-center gap-2">
            <h3 className="font-semibold">Grading scale</h3>
            <select aria-label="Scale preset" className={inputCls("ml-auto w-48")} value="" onChange={(e) => { const p = SCALE_PRESETS.find((x) => x.id === e.target.value); if (p) setScale(p.scale); }}>
              <option value="">Use a preset…</option>
              {SCALE_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </div>
          <p className="mb-2 text-xs text-muted">Each band starts at a percentage; the lowest starts at 0. The letter comes from the final grade as shown, so 89.95 shown as 90.0 is an A.</p>
          <div className="grid grid-cols-2 gap-x-6 gap-y-1.5">
            {scale.map((b, i) => (
              <div key={i} className="flex items-center gap-2">
                <input aria-label="Band label" className={inputCls("w-20")} value={b.label} maxLength={8} onChange={(e) => setBand(i, { label: e.target.value })} />
                <span className="text-xs text-muted">from</span>
                <input aria-label={`${b.label} starts at`} className={inputCls("w-20")} type="number" min={0} max={100} step="any" value={Number.isFinite(b.min) ? b.min : ""} onChange={(e) => setBand(i, { min: Number(e.target.value) })} />
                <span className="text-xs text-muted">%</span>
                <IconButton icon={Trash2} label={`Remove band ${b.label}`} disabled={scale.length <= 1} onClick={() => setScale((x) => x.filter((_, j) => j !== i))} />
              </div>
            ))}
          </div>
          <div className="mt-2 flex items-center gap-3">
            <Button size="sm" icon={Plus} onClick={() => setScale((x) => [...x, { label: "", min: 0 }])}>Add band</Button>
            <label className="ml-auto flex items-center gap-2 text-xs text-muted">
              Show results with
              <select className={inputCls("w-20")} value={decimals} onChange={(e) => setDecimals(Number(e.target.value))}>
                <option value={0}>0</option><option value={1}>1</option><option value={2}>2</option>
              </select>
              decimals
            </label>
          </div>
        </section>
      </div>
    </Dialog>
  );
}

// ───────────────────────────── rubric marking ─────────────────────────────

export function rubricPoints(r: Rubric, max: number, chosen: Record<string, string>): number | null {
  if (!r.maxPoints) return null;
  let sum = 0;
  for (const c of r.criteria) {
    const l = r.levels.find((x) => x.id === chosen[c.id]);
    if (!l) return null;
    sum += c.weight * l.points;
  }
  return (sum / r.maxPoints) * max;
}

export function RubricDialog({ studentId, column, rubric, onClose }: { studentId: string; column: GradeColumn; rubric: Rubric; onClose: () => void }) {
  const book = useGradebook((s) => s.book);
  const current = useGradebook((s) => s.cells[cellKey(studentId, column.id)]);
  const [chosen, setChosen] = useState<Record<string, string>>(current?.rubric ?? {});
  const student = book?.students.find((s) => s.id === studentId);
  const points = rubricPoints(rubric, column.maxPoints, chosen);
  const done = rubric.criteria.every((c) => chosen[c.id]);

  const save = () => {
    useGradebook.getState().commit([{
      studentId, columnId: column.id,
      value: { points, status: "", late: current?.late ?? false, comment: current?.comment ?? "" },
      rubric: chosen,
    }]);
    onClose();
  };

  return (
    <Dialog
      title={`${column.title}${student ? ` · ${studentLabel(student)}` : ""}`}
      onClose={onClose}
      width={Math.min(980, 260 + rubric.levels.length * 150)}
      footer={
        <>
          <span className="mr-auto self-center text-[13px] text-muted">
            {done ? <>Score: <b className="text-fg">{fmtPoints(points ?? 0)}</b> / {fmtPoints(column.maxPoints)}</> : `${rubric.criteria.filter((c) => chosen[c.id]).length} of ${rubric.criteria.length} criteria marked`}
          </span>
          <Button variant="ghost" onClick={() => setChosen({})}>Clear</Button>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save}>Save</Button>
        </>
      }
    >
      <table className="w-full border-collapse text-[12.5px]">
        <thead>
          <tr>
            <th className="w-48 p-1.5 text-left text-xs font-medium text-muted">{rubric.title}</th>
            {rubric.levels.map((l) => <th key={l.id} className="p-1.5 text-left text-xs font-semibold">{l.label} <span className="font-normal text-subtle">({fmtPoints(l.points)})</span></th>)}
          </tr>
        </thead>
        <tbody>
          {rubric.criteria.map((c) => (
            <tr key={c.id} className="border-t border-line align-top">
              <th scope="row" className="p-1.5 text-left font-medium">{c.title}{c.weight !== 1 && <span className="ml-1 text-xs font-normal text-subtle">×{fmtPoints(c.weight)}</span>}</th>
              {rubric.levels.map((l, i) => {
                const on = chosen[c.id] === l.id;
                return (
                  <td key={l.id} className="p-1">
                    <button
                      role="radio"
                      aria-checked={on}
                      aria-label={`${c.title}: ${l.label}`}
                      onClick={() => setChosen((x) => ({ ...x, [c.id]: l.id }))}
                      className={on ? "h-full w-full rounded-lg border-2 border-accent bg-accent-soft p-2 text-left" : "h-full w-full rounded-lg border border-line p-2 text-left text-muted hover:border-line-strong hover:text-fg"}
                    >
                      {c.descriptors[i] || <span className="text-subtle">{l.label}</span>}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {!done && Object.keys(chosen).length > 0 && <p className="mt-2 text-xs text-muted">The work counts as graded once every criterion has a level.</p>}
    </Dialog>
  );
}

// ───────────────────────────── export ─────────────────────────────

const IDENTIFY: Array<{ id: Identify; label: string; hint: string }> = [
  { id: "names", label: "Names", hint: "Last and first name" },
  { id: "names_numbers", label: "Names and student numbers", hint: "For your school's records system" },
  { id: "numbers", label: "Student numbers only", hint: "No names; rows in a mixed order" },
  { id: "anonymous", label: "Anonymous", hint: "Student 1, 2, 3… in a mixed order, for sharing results" },
];

export function ExportGradesDialog({ book, course, onClose }: { book: Meta; course: Course; onClose: () => void }) {
  const [opts, setOpts] = useState<ExportOptions>({ identify: "names", includeLeft: false, includeComments: false });
  const [busy, setBusy] = useState(false);
  const left = book.students.filter((s) => s.leftOn).length;
  const count = book.students.length - (opts.includeLeft ? 0 : left);
  const named = opts.identify === "names" || opts.identify === "names_numbers";

  const go = async (format: "csv" | "xlsx") => {
    setBusy(true);
    try {
      await useGradebook.getState().flush();
      const saved = await gradebookApi.exportGrades(course.id, format, { ...opts, includeComments: format === "xlsx" && opts.includeComments });
      if (saved) {
        showToast({ message: named || opts.includeComments ? `Saved “${saved}”. It holds students' grades: keep it somewhere private.` : `Saved “${saved}”.` });
        onClose();
      }
    } catch (e) {
      showToast({ message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Export grades"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button icon={busy ? LoaderCircle : FileDown} disabled={busy || count === 0} onClick={() => void go("csv")}>CSV…</Button>
          <Button variant="primary" icon={busy ? LoaderCircle : FileDown} disabled={busy || count === 0} onClick={() => void go("xlsx")}>Excel…</Button>
        </>
      }
    >
      <div className="space-y-3 text-[13px]">
        <p className="text-muted">
          {count} {count === 1 ? "student" : "students"} in {course.code}, with every column, the category percentages, the final grade and the letter. Contact details and notes are never included.
        </p>
        <fieldset className="space-y-1.5">
          <legend className="mb-1 text-xs font-medium text-muted">Name students in the file by</legend>
          {IDENTIFY.map((x) => (
            <label key={x.id} className="flex items-start gap-2">
              <input type="radio" name="identify" className="mt-0.5" checked={opts.identify === x.id} onChange={() => setOpts((o) => ({ ...o, identify: x.id }))} />
              <span>{x.label} <span className="text-xs text-subtle">· {x.hint}</span></span>
            </label>
          ))}
        </fieldset>
        {left > 0 && (
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={opts.includeLeft} onChange={(e) => setOpts((o) => ({ ...o, includeLeft: e.target.checked }))} />
            Include {left} {left === 1 ? "student" : "students"} who left the course
          </label>
        )}
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={opts.includeComments} onChange={(e) => setOpts((o) => ({ ...o, includeComments: e.target.checked }))} />
          Late marks and comments, on a sheet of their own (Excel only)
          <Badge tone="warning">Sensitive</Badge>
        </label>
        {opts.includeComments && (
          <p className="flex items-start gap-2 rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            {named ? "Comments are copied as you wrote them." : "Names of your students in comments are replaced with [student]; check the rest before sharing."}
          </p>
        )}
      </div>
    </Dialog>
  );
}
