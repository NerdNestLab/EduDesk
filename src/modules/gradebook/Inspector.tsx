import { ClipboardList, Clock } from "lucide-react";
import { useEffect, useState } from "react";
import clsx from "clsx";
import { Button, inputCls } from "@/components/ui";
import type { GradeColumn, RosterEntry, ScoreStatus } from "@/core/gradebook/api";
import { EMPTY, fmtPoints, fromScore } from "@/core/gradebook/input";
import { cellKey, useGradebook } from "@/core/gradebook/store";
import { useGridUi } from "./gridState";
import { studentLabel } from "./labels";

/**
 * The selected cell in words, with what the keyboard does also reachable by mouse: mark it
 * missing or excused, late, a comment, or open its rubric.
 */
export function Inspector({ students, columns, onRubric }: { students: RosterEntry[]; columns: GradeColumn[]; onRubric: (studentId: string, column: GradeColumn) => void }) {
  const ar = useGridUi((s) => s.sel.ar);
  const ac = useGridUi((s) => s.sel.ac);
  const st = students[ar], col = columns[ac];
  const score = useGradebook((s) => (st && col ? s.cells[cellKey(st.id, col.id)] : undefined));
  const commit = useGradebook((s) => s.commit);
  const v = fromScore(score) ?? EMPTY;
  const [comment, setComment] = useState(v.comment);
  useEffect(() => setComment(v.comment), [v.comment, st?.id, col?.id]);
  if (!st || !col) return null;

  const change = (patch: Partial<typeof v>, keepRubric = true) =>
    commit([{ studentId: st.id, columnId: col.id, value: { ...v, ...patch }, rubric: keepRubric ? score?.rubric : undefined }]);
  const setStatus = (status: ScoreStatus) => change({ status, points: status ? null : v.points }, !status);
  const saveComment = () => { if (comment.trim() !== v.comment) change({ comment: comment.trim() }); };

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface-2/40 px-4 py-2 text-[12.5px]">
      <span className="min-w-0 max-w-64 truncate font-medium" title={`${studentLabel(st)} · ${col.title}`}>
        {studentLabel(st)} <span className="text-muted">· {col.shortTitle || col.title} /{fmtPoints(col.maxPoints)}</span>
      </span>
      <div role="radiogroup" aria-label="Mark" className="inline-flex rounded-lg border border-line bg-surface p-0.5">
        {([["", "Score"], ["missing", "Missing"], ["excused", "Excused"]] as Array<[ScoreStatus, string]>).map(([id, label]) => (
          <button
            key={id || "score"}
            role="radio"
            aria-checked={v.status === id}
            onClick={() => setStatus(id)}
            className={clsx("h-6 rounded-md px-2 text-xs font-medium", v.status === id ? "bg-accent-soft text-accent" : "text-muted hover:text-fg")}
          >
            {label}
          </button>
        ))}
      </div>
      <label className="flex items-center gap-1.5 text-xs">
        <input type="checkbox" checked={v.late} onChange={(e) => change({ late: e.target.checked })} />
        <Clock size={13} className="text-warning" /> Late
      </label>
      {col.rubricId && <Button size="sm" icon={ClipboardList} onClick={() => onRubric(st.id, col)}>Rubric…</Button>}
      <input
        aria-label="Comment"
        className={inputCls("h-7 min-w-48 flex-1")}
        placeholder="Comment (only you see it)"
        value={comment}
        maxLength={2000}
        onChange={(e) => setComment(e.target.value)}
        onBlur={saveComment}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveComment(); } }}
      />
      <span className="hidden text-[11px] text-subtle xl:inline">Type a score, 17/20, 85%, EX or M · Ctrl+L late · Ctrl+Z undo</span>
    </div>
  );
}
