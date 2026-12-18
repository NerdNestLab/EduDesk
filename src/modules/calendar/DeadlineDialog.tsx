import { Trash2 } from "lucide-react";
import { useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Button, Field, Toggle, inputClass } from "@/components/ui";
import { newId } from "@/core/data/ids";
import { useWorkspace } from "@/core/data/store";
import { moveToTrash } from "@/core/data/trash";
import type { Deadline, DeadlineKind, ID } from "@/core/data/types";
import { fromLocal, isDay, isTime, localDay, localTime } from "@/core/calendar/dates";
import { DEADLINE_KINDS, teachingCourses } from "./meta";

export function DeadlineDialog({ deadline, date, courseId, onClose }: { deadline?: Deadline; date?: string; courseId?: ID | null; onClose: () => void }) {
  const courses = useWorkspace((s) => s.courses);
  const saveDeadline = useWorkspace((s) => s.saveDeadline);
  const due = deadline ? new Date(deadline.due) : null;
  const [title, setTitle] = useState(deadline?.title ?? "");
  const [cid, setCid] = useState<ID | "">(deadline ? deadline.courseId ?? "" : courseId ?? "");
  const [kind, setKind] = useState<DeadlineKind>(deadline?.kind ?? "assignment");
  const [day, setDay] = useState(due ? localDay(due) : date ?? localDay());
  const [time, setTime] = useState(due ? localTime(due) : "23:59");
  const [done, setDone] = useState(deadline?.done ?? false);
  const valid = title.trim() && isDay(day) && isTime(time);

  const save = () => {
    if (!valid) return;
    saveDeadline({ id: deadline?.id ?? newId("d"), title: title.trim(), courseId: cid || null, kind, due: fromLocal(day, time).toISOString(), done });
    onClose();
  };

  return (
    <Dialog
      title={deadline ? "Edit deadline" : "New deadline"}
      onClose={onClose}
      footer={
        <>
          {deadline && (
            <Button variant="danger" icon={Trash2} className="mr-auto" onClick={() => { void moveToTrash("deadline", deadline.id); onClose(); }}>
              Move to Trash
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!valid} onClick={save}>{deadline ? "Save" : "Add deadline"}</Button>
        </>
      }
    >
      <form className="grid grid-cols-2 gap-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="col-span-2"><Field label="Title"><input autoFocus className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Lab report 3 due" /></Field></div>
        <Field label="Course">
          <select className={inputClass} value={cid} onChange={(e) => setCid(e.target.value)}>
            <option value="">No course</option>
            {teachingCourses(courses).map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
          </select>
        </Field>
        <Field label="Type">
          <select className={inputClass} value={kind} onChange={(e) => setKind(e.target.value as DeadlineKind)}>
            {DEADLINE_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
          </select>
        </Field>
        <Field label="Due date"><input type="date" className={inputClass} value={day} onChange={(e) => setDay(e.target.value)} /></Field>
        <Field label="Time"><input type="time" className={inputClass} value={time} onChange={(e) => setTime(e.target.value)} /></Field>
        <label className="col-span-2 flex items-center gap-2 text-[13px] text-fg">
          <Toggle checked={done} onChange={setDone} label="Done" /> Done
        </label>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
