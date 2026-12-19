import { AlertTriangle, ArrowLeft, ArrowRight, LoaderCircle, Plus, Sparkles, Table2, Trash2, X } from "lucide-react";
import { useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Badge, Button, EmptyState, Field, IconButton, inputCls, textareaClass } from "@/components/ui";
import type { Rubric } from "@/core/assessments/api";
import { blankRubric, fmtPoints, rubricMax, tempId } from "@/core/assessments/model";
import { useAssessments } from "@/core/assessments/store";
import { errorMessage } from "@/core/data/backend";
import { useWorkspace } from "@/core/data/store";
import { AiRubricDialog } from "./AiDrafts";
import { CourseSelect, NumberInput } from "./shared";

export function RubricList({ courseId }: { courseId: string }) {
  const rubrics = useAssessments((s) => s.rubrics);
  const trash = useAssessments((s) => s.trash);
  const courses = useWorkspace((s) => s.courses);
  const [editing, setEditing] = useState<Rubric | null>(null);
  const [drafting, setDrafting] = useState(false);
  const shown = rubrics.filter((r) => !courseId || r.courseId === courseId || r.courseId == null).sort((a, b) => a.title.localeCompare(b.title));

  const actions = (
    <div className="flex gap-1.5">
      <Button variant="primary" icon={Plus} onClick={() => setEditing(blankRubric(courseId || null))}>New rubric</Button>
      <Button icon={Sparkles} onClick={() => setDrafting(true)}>Draft with AI</Button>
    </div>
  );

  return (
    <div className="space-y-3">
      {shown.length === 0 ? (
        <EmptyState icon={Table2} title="No rubrics yet" action={actions}>
          A rubric lists what you look for (criteria) and describes each level of quality. Use one for essay questions or a whole assignment.
        </EmptyState>
      ) : (
        <>
          <div className="flex justify-end">{actions}</div>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {shown.map((r) => (
              <div key={r.id} className="group rounded-xl border border-line bg-surface p-3.5 hover:border-line-strong">
                <button className="block w-full text-left" onClick={() => setEditing(r)}>
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1 text-[13.5px] font-medium text-fg">{r.title}</div>
                    {r.courseId == null && <Badge tone="info">Shared</Badge>}
                    {(r.origin === "ai" || r.origin === "ai_edited") && <Badge tone="spark">AI draft</Badge>}
                  </div>
                  <div className="mt-1 text-xs text-muted">
                    {r.criteria.length} criteria · {r.levels.length} levels · out of {fmtPoints(r.maxPoints)}
                    {!courseId && r.courseId && ` · ${courses.find((c) => c.id === r.courseId)?.code ?? ""}`}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {r.criteria.slice(0, 5).map((c) => <span key={c.id} className="rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted">{c.title}</span>)}
                  </div>
                  {r.usedIn > 0 && <div className="mt-2 text-[11px] text-subtle">Used by {r.usedIn} {r.usedIn === 1 ? "question or assessment" : "questions and assessments"}</div>}
                </button>
                <div className="mt-1 flex justify-end opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                  <IconButton icon={Trash2} label="Move to Trash" onClick={() => void trash("rubric", r.id, r.title)} />
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      {editing && <RubricEditor initial={editing} onClose={() => setEditing(null)} />}
      {drafting && <AiRubricDialog courseId={courseId || null} onClose={() => setDrafting(false)} onUse={(r) => setEditing(r)} />}
    </div>
  );
}

/** Levels across the top (best first), criteria down the side, a description in every cell. */
export function RubricEditor({ initial, onClose, onSaved }: { initial: Rubric; onClose: () => void; onSaved?: (r: Rubric) => void }) {
  const saveRubric = useAssessments((s) => s.saveRubric);
  const [r, setR] = useState(initial);
  const course = useWorkspace((s) => s.courses.find((c) => c.id === r.courseId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<Rubric>) => setR((x) => ({ ...x, ...patch }));

  const addLevel = () =>
    setR((x) => ({
      ...x,
      levels: [...x.levels, { id: tempId("lvl"), label: "", points: Math.max(0, (x.levels.at(-1)?.points ?? 1) - 1) }],
      criteria: x.criteria.map((c) => ({ ...c, descriptors: [...c.descriptors, ""] })),
    }));
  const removeLevel = (i: number) =>
    setR((x) => ({ ...x, levels: x.levels.filter((_, j) => j !== i), criteria: x.criteria.map((c) => ({ ...c, descriptors: c.descriptors.filter((_, j) => j !== i) })) }));
  const moveLevel = (i: number, d: number) =>
    setR((x) => {
      const swap = <T,>(a: T[]) => { const b = [...a]; [b[i], b[i + d]] = [b[i + d]!, b[i]!]; return b; };
      return { ...x, levels: swap(x.levels), criteria: x.criteria.map((c) => ({ ...c, descriptors: swap(c.descriptors) })) };
    });
  const addCriterion = () =>
    setR((x) => ({ ...x, criteria: [...x.criteria, { id: tempId("crt"), title: "", description: "", weight: 1, outcomeId: null, descriptors: x.levels.map(() => "") }] }));
  const setCrit = (i: number, patch: Partial<Rubric["criteria"][number]>) => setR((x) => ({ ...x, criteria: x.criteria.map((c, j) => (j === i ? { ...c, ...patch } : c)) }));

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const saved = await saveRubric(r);
      onSaved?.(saved);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title={initial.id ? "Edit rubric" : "New rubric"} onClose={onClose} width={1080} dismissible={!busy}
      footer={<>
        {error && <span role="alert" className="mr-auto flex items-center gap-1.5 text-[12.5px] text-danger"><AlertTriangle size={14} />{error}</span>}
        <span className="mr-2 text-xs text-muted">Out of {fmtPoints(rubricMax(r))}</span>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="primary" icon={busy ? LoaderCircle : undefined} disabled={busy} onClick={() => void save()}>Save rubric</Button>
      </>}>
      <div className="space-y-4">
        {r.origin === "ai" && !initial.id && (
          <div className="flex items-center gap-2 rounded-lg border border-spark/30 bg-spark/6 px-3 py-2 text-xs text-muted">
            <Sparkles size={13} className="text-spark" />AI draft. Read every cell and change what does not fit your class before saving.
          </div>
        )}
        <div className="flex flex-wrap gap-3">
          <Field label="Title"><input className={inputCls("w-80")} value={r.title} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Lab report" autoFocus={!r.title} /></Field>
          <Field label="Course"><CourseSelect value={r.courseId ?? ""} allowShared onChange={(v) => setR((x) => ({ ...x, courseId: v || null, criteria: x.criteria.map((c) => ({ ...c, outcomeId: null })) }))} /></Field>
        </div>
        <Field label="Description (optional)">
          <textarea className={textareaClass} rows={2} value={r.description} onChange={(e) => set({ description: e.target.value })} />
        </Field>
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full border-collapse text-[12.5px]">
            <thead>
              <tr className="bg-surface-2">
                <th className="w-56 px-2 py-2 text-left text-xs font-medium text-muted">Criterion · weight</th>
                {r.levels.map((l, i) => (
                  <th key={l.id} className="min-w-44 border-l border-line px-2 py-1.5 align-top">
                    <div className="flex items-center gap-1">
                      <input className={inputCls("flex-1 h-7 font-medium")} value={l.label} placeholder="Level" aria-label={`Level ${i + 1} name`}
                        onChange={(e) => set({ levels: r.levels.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
                      <NumberInput label={`Level ${i + 1} points`} value={l.points} min={0} className="w-14 h-7"
                        onChange={(v) => set({ levels: r.levels.map((x, j) => (j === i ? { ...x, points: v ?? 0 } : x)) })} />
                    </div>
                    <div className="mt-0.5 flex justify-end">
                      <IconButton icon={ArrowLeft} label="Move left" disabled={i === 0} onClick={() => moveLevel(i, -1)} />
                      <IconButton icon={ArrowRight} label="Move right" disabled={i === r.levels.length - 1} onClick={() => moveLevel(i, 1)} />
                      <IconButton icon={X} label="Remove level" disabled={r.levels.length <= 2} onClick={() => removeLevel(i)} />
                    </div>
                  </th>
                ))}
                <th className="w-10 border-l border-line px-1">
                  <IconButton icon={Plus} label="Add level" disabled={r.levels.length >= 8} onClick={addLevel} />
                </th>
              </tr>
            </thead>
            <tbody>
              {r.criteria.map((c, i) => (
                <tr key={c.id} className="border-t border-line align-top">
                  <td className="space-y-1 px-2 py-1.5">
                    <input className={inputCls("h-7 font-medium")} value={c.title} placeholder="Criterion" aria-label={`Criterion ${i + 1}`} onChange={(e) => setCrit(i, { title: e.target.value })} />
                    <div className="flex items-center gap-1">
                      <span className="text-[11px] text-subtle">×</span>
                      <NumberInput label={`Weight of criterion ${i + 1}`} value={c.weight} min={0} className="w-14 h-7" onChange={(v) => setCrit(i, { weight: v ?? 0 })} />
                      {course && course.outcomes.length > 0 && (
                        <select className={inputCls("flex-1 h-7 text-[11.5px]")} value={c.outcomeId ?? ""} onChange={(e) => setCrit(i, { outcomeId: e.target.value || null })} aria-label={`Outcome of criterion ${i + 1}`}>
                          <option value="">No outcome</option>
                          {course.outcomes.map((o) => <option key={o.id} value={o.id}>{o.code || o.text.slice(0, 30)}</option>)}
                        </select>
                      )}
                      <IconButton icon={Trash2} label="Remove criterion" disabled={r.criteria.length <= 1} onClick={() => set({ criteria: r.criteria.filter((_, j) => j !== i) })} />
                    </div>
                  </td>
                  {r.levels.map((l, j) => (
                    <td key={l.id} className="border-l border-line p-1">
                      <textarea className={`${textareaClass} min-h-16 text-[12px]`} rows={3} value={c.descriptors[j] ?? ""} aria-label={`${c.title || `Criterion ${i + 1}`}, ${l.label || `level ${j + 1}`}`}
                        onChange={(e) => setCrit(i, { descriptors: r.levels.map((_, k) => (k === j ? e.target.value : c.descriptors[k] ?? "")) })} />
                    </td>
                  ))}
                  <td className="border-l border-line" />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Button size="sm" variant="ghost" icon={Plus} disabled={r.criteria.length >= 30} onClick={addCriterion}>Add criterion</Button>
      </div>
    </Dialog>
  );
}
