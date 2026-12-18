import clsx from "clsx";
import { AlertTriangle, ArrowDown, ArrowUp, LoaderCircle, Pin, Plus, Sparkles, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Badge, Button, Field, IconButton, inputCls, textareaClass } from "@/components/ui";
import type { Bloom, Difficulty, Question, QuestionBody, QuestionKind } from "@/core/assessments/api";
import { BLOOM_LABELS, changeKind, DIFFICULTY_LABELS, KIND_LABELS, KINDS, ORIGIN_LABELS, tempId } from "@/core/assessments/model";
import { useAssessments } from "@/core/assessments/store";
import { errorMessage } from "@/core/data/backend";
import { useWorkspace } from "@/core/data/store";
import { CourseSelect, NumberInput, TagsInput } from "./shared";

/** Create or edit one question. Everything is checked again when it is saved. */
export function QuestionEditor({ initial, onClose, onSaved }: { initial: Question; onClose: () => void; onSaved?: (q: Question) => void }) {
  const [q, setQ] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saveQuestion = useAssessments((s) => s.saveQuestion);
  const rubrics = useAssessments((s) => s.rubrics);
  const course = useWorkspace((s) => s.courses.find((c) => c.id === q.courseId));
  const lessonsAll = useWorkspace((s) => s.lessons);
  const lessons = useMemo(() => lessonsAll.filter((l) => l.courseId === q.courseId), [lessonsAll, q.courseId]);
  const set = (patch: Partial<Question>) => setQ((x) => ({ ...x, ...patch }));
  const setBody = (patch: Partial<QuestionBody>) => setQ((x) => ({ ...x, body: { ...x.body, ...patch } }));
  const usableRubrics = rubrics.filter((r) => r.courseId == null || r.courseId === q.courseId);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const saved = await saveQuestion(q);
      onSaved?.(saved);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={initial.id ? "Edit question" : "New question"}
      onClose={onClose}
      width={760}
      dismissible={!busy}
      footer={<>
        {error && <span role="alert" className="mr-auto flex items-center gap-1.5 text-[12.5px] text-danger"><AlertTriangle size={14} />{error}</span>}
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="primary" icon={busy ? LoaderCircle : undefined} disabled={busy} onClick={() => void save()}>Save question</Button>
      </>}
    >
      <div className="space-y-4">
        {(q.origin === "ai" || q.origin === "ai_edited") && (
          <div className="flex items-center gap-2 rounded-lg border border-spark/30 bg-spark/6 px-3 py-2 text-xs text-muted">
            <Sparkles size={13} className="text-spark" />
            {ORIGIN_LABELS[q.origin]}. Check the answer before you use it; changing the wording marks it as edited by you.
          </div>
        )}
        <div className="flex flex-wrap gap-3">
          <Field label="Course">
            <CourseSelect value={q.courseId ?? ""} allowShared onChange={(v) => set({ courseId: v || null, lessonId: null, outcomeIds: [], rubricId: null })} />
          </Field>
          <Field label="Type">
            <select className={inputCls("w-48")} value={q.kind} onChange={(e) => setQ(changeKind(q, e.target.value as QuestionKind))}>
              {KINDS.map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
            </select>
          </Field>
          <Field label="Points">
            <NumberInput label="Points" value={q.points} min={0} onChange={(v) => set({ points: v ?? 0 })} className="w-20" />
          </Field>
        </div>
        <Field label="Question">
          <textarea className={textareaClass} rows={3} value={q.stem} onChange={(e) => set({ stem: e.target.value })}
            placeholder={q.kind === "short" ? "Use _____ for a blank, e.g. “The powerhouse of the cell is the _____.”" : "What students read"} autoFocus />
        </Field>

        <BodyEditor q={q} setBody={setBody} />

        {q.kind === "essay" && (
          <div className="grid grid-cols-[1fr_auto] gap-3">
            <Field label="Marking guidance" hint="What a good answer covers. Printed only on the answer key.">
              <textarea className={textareaClass} rows={2} value={q.body.guidance} onChange={(e) => setBody({ guidance: e.target.value })} />
            </Field>
            <Field label="Rubric">
              <select className={inputCls("w-56")} value={q.rubricId ?? ""} onChange={(e) => set({ rubricId: e.target.value || null })}>
                <option value="">None</option>
                {usableRubrics.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
              </select>
            </Field>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <Field label="Difficulty">
            <select className={inputCls()} value={q.difficulty} onChange={(e) => set({ difficulty: e.target.value as Difficulty })}>
              {(Object.keys(DIFFICULTY_LABELS) as Difficulty[]).map((d) => <option key={d} value={d}>{DIFFICULTY_LABELS[d]}</option>)}
            </select>
          </Field>
          <Field label="Thinking level (Bloom)">
            <select className={inputCls()} value={q.bloom} onChange={(e) => set({ bloom: e.target.value as Bloom })}>
              <option value="">Not set</option>
              {(Object.keys(BLOOM_LABELS) as Array<Exclude<Bloom, "">>).map((b) => <option key={b} value={b}>{BLOOM_LABELS[b]}</option>)}
            </select>
          </Field>
          <Field label="Tags" hint="Pools in an exam can draw questions by tag.">
            <TagsInput value={q.tags} onChange={(tags) => set({ tags })} />
          </Field>
          <Field label="Lesson">
            <select className={inputCls()} value={q.lessonId ?? ""} onChange={(e) => set({ lessonId: e.target.value || null })} disabled={!q.courseId}>
              <option value="">{q.courseId ? "None" : "Shared questions link to no lesson"}</option>
              {lessons.map((l) => <option key={l.id} value={l.id}>{l.title || "Untitled lesson"}</option>)}
            </select>
          </Field>
        </div>
        {course && course.outcomes.length > 0 && (
          <Field label="Outcomes it assesses">
            <div className="flex flex-wrap gap-1.5">
              {course.outcomes.map((o) => {
                const on = q.outcomeIds.includes(o.id);
                return (
                  <button key={o.id} type="button" title={o.text} aria-pressed={on}
                    onClick={() => set({ outcomeIds: on ? q.outcomeIds.filter((x) => x !== o.id) : [...q.outcomeIds, o.id] })}
                    className={clsx("rounded-full border px-2.5 py-0.5 text-xs", on ? "border-accent bg-accent-soft text-fg" : "border-line text-muted hover:border-line-strong")}>
                    {o.code || o.text.slice(0, 24)}
                  </button>
                );
              })}
            </div>
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Explanation" hint="Why the answer is right; shown on the answer key.">
            <textarea className={textareaClass} rows={2} value={q.explanation} onChange={(e) => set({ explanation: e.target.value })} />
          </Field>
          <Field label="Source" hint="Where it comes from, e.g. a textbook page.">
            <textarea className={textareaClass} rows={2} value={q.source} onChange={(e) => set({ source: e.target.value })} />
          </Field>
        </div>
        {initial.usedIn > 0 && (
          <p className="text-[11.5px] text-subtle">Used in {initial.usedIn} {initial.usedIn === 1 ? "assessment" : "assessments"}. Versions already made keep the wording they were printed with and are marked out of date.</p>
        )}
      </div>
    </Dialog>
  );
}

function BodyEditor({ q, setBody }: { q: Question; setBody: (patch: Partial<QuestionBody>) => void }) {
  const b = q.body;
  switch (q.kind) {
    case "single":
    case "multiple": {
      const move = (i: number, d: number) => {
        const o = [...b.options];
        const [x] = o.splice(i, 1);
        o.splice(i + d, 0, x!);
        setBody({ options: o });
      };
      return (
        <Field label={q.kind === "single" ? "Options (mark the one right answer)" : "Options (mark every right answer)"}>
          <div className="space-y-1.5">
            {b.options.map((o, i) => (
              <div key={o.id} className="flex items-center gap-1.5">
                <input
                  type={q.kind === "single" ? "radio" : "checkbox"} name="correct" checked={o.correct} aria-label={`Option ${i + 1} is correct`}
                  onChange={() => setBody({ options: b.options.map((x, j) => (q.kind === "single" ? { ...x, correct: j === i } : j === i ? { ...x, correct: !x.correct } : x)) })}
                />
                <input className={inputCls("flex-1")} value={o.text} placeholder={`Option ${i + 1}`} aria-label={`Option ${i + 1}`}
                  onChange={(e) => setBody({ options: b.options.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)) })} />
                <IconButton icon={Pin} label={o.fixed ? "Stays in place when shuffled" : "Keep in place when shuffled"} active={o.fixed}
                  onClick={() => setBody({ options: b.options.map((x, j) => (j === i ? { ...x, fixed: !x.fixed } : x)) })} />
                <IconButton icon={ArrowUp} label="Move up" disabled={i === 0} onClick={() => move(i, -1)} />
                <IconButton icon={ArrowDown} label="Move down" disabled={i === b.options.length - 1} onClick={() => move(i, 1)} />
                <IconButton icon={X} label="Remove option" disabled={b.options.length <= 2} onClick={() => setBody({ options: b.options.filter((_, j) => j !== i) })} />
              </div>
            ))}
            <Button size="sm" variant="ghost" icon={Plus} disabled={b.options.length >= 12}
              onClick={() => setBody({ options: [...b.options, { id: tempId("opt"), text: "", correct: false, fixed: false }] })}>Add option</Button>
            <p className="text-[11.5px] text-subtle">“None of the above” and “All of the above” always stay last.</p>
          </div>
        </Field>
      );
    }
    case "true_false":
      return (
        <Field label="Correct answer">
          <div className="flex gap-4 text-[13px]">
            <label className="flex items-center gap-1.5"><input type="radio" name="tf" checked={b.answer === true} onChange={() => setBody({ answer: true })} />True</label>
            <label className="flex items-center gap-1.5"><input type="radio" name="tf" checked={b.answer === false} onChange={() => setBody({ answer: false })} />False</label>
          </div>
        </Field>
      );
    case "short":
      return (
        <div className="grid grid-cols-[1fr_auto] gap-3">
          <Field label="Accepted answers" hint="One per line. All of them are printed on the answer key.">
            <textarea className={textareaClass} rows={3} value={b.answers.join("\n")} onChange={(e) => setBody({ answers: e.target.value.split("\n") })} />
          </Field>
          <Field label="Answer lines on paper"><NumberInput label="Answer lines" value={b.lines} min={1} onChange={(v) => setBody({ lines: v ?? 1 })} /></Field>
        </div>
      );
    case "numeric":
      return (
        <div className="flex flex-wrap gap-3">
          <Field label="Correct number"><NumberInput label="Correct number" value={b.value} onChange={(v) => setBody({ value: v })} className="w-32" /></Field>
          <Field label="Accepted margin ±"><NumberInput label="Margin" value={b.tolerance} min={0} onChange={(v) => setBody({ tolerance: v ?? 0 })} /></Field>
          <Field label="Unit"><input className={inputCls("w-28")} value={b.unit} onChange={(e) => setBody({ unit: e.target.value })} placeholder="e.g. mol" /></Field>
        </div>
      );
    case "matching":
      return (
        <Field label="Pairs" hint="The right-hand column is printed in a mixed order with letters.">
          <div className="space-y-1.5">
            {b.pairs.map((p, i) => (
              <div key={i} className="flex items-center gap-1.5">
                <span className="w-5 text-right text-xs text-subtle">{i + 1}</span>
                <input className={inputCls("flex-1")} value={p.left} placeholder="Item" aria-label={`Item ${i + 1}`}
                  onChange={(e) => setBody({ pairs: b.pairs.map((x, j) => (j === i ? { ...x, left: e.target.value } : x)) })} />
                <span className="text-subtle">→</span>
                <input className={inputCls("flex-1")} value={p.right} placeholder="Its match" aria-label={`Match ${i + 1}`}
                  onChange={(e) => setBody({ pairs: b.pairs.map((x, j) => (j === i ? { ...x, right: e.target.value } : x)) })} />
                <IconButton icon={X} label="Remove pair" disabled={b.pairs.length <= 2} onClick={() => setBody({ pairs: b.pairs.filter((_, j) => j !== i) })} />
              </div>
            ))}
            <Button size="sm" variant="ghost" icon={Plus} disabled={b.pairs.length >= 26} onClick={() => setBody({ pairs: [...b.pairs, { left: "", right: "" }] })}>Add pair</Button>
          </div>
        </Field>
      );
    case "essay":
      return (
        <Field label="Answer lines on paper">
          <div className="flex items-center gap-2">
            <NumberInput label="Answer lines" value={b.lines} min={1} onChange={(v) => setBody({ lines: v ?? 1 })} />
            <Badge>Marked by you</Badge>
          </div>
        </Field>
      );
  }
}
