import { useState } from "react";
import { ArrowDown, ArrowUp, Link2, Plus, Target, Trash2 } from "lucide-react";
import { Badge, Button, EmptyState, IconButton, inputCls } from "@/components/ui";
import { Dialog } from "@/components/Dialog";
import { useWorkspace } from "@/core/data/store";
import { newId } from "@/core/data/ids";
import type { BloomLevel, Course, Outcome } from "@/core/data/types";
import type { FrameworkFull, OutcomeLink } from "@/core/planning/types";
import { showToast } from "@/shell/Toasts";
import { LinkStandardsDialog } from "./Frameworks";

export const BLOOM_LABEL: Record<BloomLevel, { label: string; color: string }> = {
  remember: { label: "Remember", color: "#64748B" },
  understand: { label: "Understand", color: "#3B82F6" },
  apply: { label: "Apply", color: "#14B8A6" },
  analyze: { label: "Analyze", color: "#A855F7" },
  evaluate: { label: "Evaluate", color: "#F59E0B" },
  create: { label: "Create", color: "#EC4899" },
};

/**
 * The course's learning outcomes: code and text, in order. Each change is saved with the course.
 * Removing an outcome that lessons or standards use asks first; its lesson objectives keep their
 * text and lose the link.
 */
export function OutcomesEditor({ course, links, frameworks, onLinks }: {
  course: Course; links: OutcomeLink[]; frameworks: FrameworkFull[]; onLinks: () => Promise<void>;
}) {
  const lessons = useWorkspace((s) => s.lessons);
  const hasStandards = frameworks.some((f) => f.standards.length > 0);
  const [removing, setRemoving] = useState<Outcome | null>(null);
  const [linking, setLinking] = useState<Outcome | null>(null);
  const [draft, setDraft] = useState({ code: "", text: "" });

  const setOutcomes = (outcomes: Outcome[]) => useWorkspace.getState().updateCourse(course.id, { outcomes });
  const patch = (id: string, p: Partial<Outcome>) => setOutcomes(course.outcomes.map((o) => (o.id === id ? { ...o, ...p } : o)));
  const move = (i: number, d: -1 | 1) => {
    const list = [...course.outcomes];
    [list[i], list[i + d]] = [list[i + d]!, list[i]!];
    setOutcomes(list);
  };
  const usedBy = (o: Outcome) => lessons.filter((l) => l.courseId === course.id).reduce((n, l) => n + l.objectives.filter((x) => x.outcomeId === o.id).length, 0);
  const linkCount = (o: Outcome) => links.filter((l) => l.outcomeId === o.id).length;
  const nextCode = () => {
    const nums = course.outcomes.map((o) => /^(\D*)(\d+)$/.exec(o.code)).filter(Boolean) as RegExpExecArray[];
    const prefix = nums[0]?.[1] ?? "LO";
    return `${prefix}${Math.max(0, ...nums.map((m) => +(m[2] ?? 0))) + 1}`;
  };
  const add = () => {
    const text = draft.text.trim();
    if (!text) return;
    setOutcomes([...course.outcomes, { id: newId("oc"), code: draft.code.trim() || nextCode(), text }]);
    setDraft({ code: "", text: "" });
  };
  const remove = (o: Outcome) => {
    const before = course.outcomes;
    // Objectives that used it lose the link (the database does the same).
    const ws = useWorkspace.getState();
    const touched = ws.lessons.filter((l) => l.courseId === course.id && l.objectives.some((x) => x.outcomeId === o.id));
    for (const l of touched) ws.updateLesson(l.id, { objectives: l.objectives.map((x) => (x.outcomeId === o.id ? { ...x, outcomeId: undefined } : x)) });
    setOutcomes(course.outcomes.filter((x) => x.id !== o.id));
    setRemoving(null);
    void onLinks();
    // Undo brings the outcome and its lesson links back; its links to standards were deleted with it.
    showToast({
      message: `Removed ${o.code || "the outcome"}.${linkCount(o) ? " Undo does not bring back its standards." : ""}`,
      action: {
        label: "Undo",
        run: () => {
          const w = useWorkspace.getState();
          w.updateCourse(course.id, { outcomes: before });
          for (const l of touched) w.updateLesson(l.id, { objectives: l.objectives });
        },
      },
    });
  };

  return (
    <div className="max-w-4xl space-y-3">
      <p className="text-[13px] text-muted">
        What students should be able to do by the end of {course.code || course.name}. Lesson objectives link to these in the Lesson Planner;
        assessment questions and rubric criteria link to them in Assessments.
      </p>
      {course.outcomes.length === 0 && <EmptyState icon={Target} title="No outcomes yet">Add the first one below.</EmptyState>}
      <ol className="space-y-2">
        {course.outcomes.map((o, i) => (
          <li key={o.id} className="flex items-start gap-2 rounded-xl border border-line bg-surface p-2">
            <input className={inputCls("w-24 shrink-0")} value={o.code} aria-label={`Code of outcome ${i + 1}`} placeholder="Code"
              onChange={(e) => patch(o.id, { code: e.target.value })} />
            <textarea className={inputCls("min-h-[36px] flex-1 resize-y py-1.5")} rows={1} value={o.text} aria-label={`Outcome ${i + 1}`}
              onChange={(e) => patch(o.id, { text: e.target.value })} onBlur={(e) => !e.target.value.trim() && patch(o.id, { text: "Untitled outcome" })} />
            <div className="flex shrink-0 items-center gap-1 pt-1">
              <span title="Lesson objectives linked to this outcome"><Badge>{usedBy(o)} objective{usedBy(o) === 1 ? "" : "s"}</Badge></span>
              {hasStandards && (
                <button type="button" className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] text-accent hover:bg-hover" onClick={() => setLinking(o)}>
                  <Link2 size={12} /> {linkCount(o) ? `${linkCount(o)} standard${linkCount(o) === 1 ? "" : "s"}` : "Standards"}
                </button>
              )}
              <IconButton icon={ArrowUp} label="Move up" disabled={i === 0} onClick={() => move(i, -1)} />
              <IconButton icon={ArrowDown} label="Move down" disabled={i === course.outcomes.length - 1} onClick={() => move(i, 1)} />
              <IconButton icon={Trash2} label={`Remove ${o.code || "outcome"}`} onClick={() => (usedBy(o) || linkCount(o) ? setRemoving(o) : remove(o))} />
            </div>
          </li>
        ))}
      </ol>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <input className={inputCls("w-24")} value={draft.code} onChange={(e) => setDraft({ ...draft, code: e.target.value })} placeholder={nextCode()} aria-label="New outcome code" />
        <input className={inputCls("flex-1")} value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} placeholder="Students can…" aria-label="New outcome" />
        <Button type="submit" icon={Plus} disabled={!draft.text.trim()}>Add outcome</Button>
      </form>

      {removing && (
        <Dialog title={`Remove ${removing.code || "this outcome"}?`} onClose={() => setRemoving(null)} width={460}
          footer={<><Button variant="ghost" onClick={() => setRemoving(null)}>Cancel</Button><Button variant="danger" icon={Trash2} onClick={() => remove(removing)}>Remove</Button></>}>
          <p className="text-[13px] text-muted">
            {usedBy(removing) > 0 && <>{usedBy(removing)} lesson objective{usedBy(removing) === 1 ? "" : "s"} will no longer be linked to an outcome (their text stays). </>}
            {linkCount(removing) > 0 && <>Its link{linkCount(removing) === 1 ? "" : "s"} to {linkCount(removing)} standard{linkCount(removing) === 1 ? "" : "s"} will be deleted. </>}
            Assessment questions and rubric criteria that test it lose the link too.
          </p>
        </Dialog>
      )}
      {linking && (
        <LinkStandardsDialog outcome={linking} frameworks={frameworks}
          linked={links.filter((l) => l.outcomeId === linking.id).map((l) => l.standardId)}
          onClose={() => setLinking(null)} onSaved={() => { setLinking(null); void onLinks(); }} />
      )}
    </div>
  );
}
