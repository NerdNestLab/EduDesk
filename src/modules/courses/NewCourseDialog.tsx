import clsx from "clsx";
import { useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Button, Field, inputClass } from "@/components/ui";
import { useWorkspace } from "@/core/data/store";
import type { CourseLevel } from "@/core/data/types";
import { useUI } from "@/core/state/ui";

export const COURSE_COLORS = ["#3B82F6", "#6366F1", "#A855F7", "#EC4899", "#EF4444", "#F97316", "#F59E0B", "#22C55E", "#14B8A6", "#06B6D4"];

const LEVELS: Array<{ id: CourseLevel; label: string }> = [
  { id: "k12", label: "K–12" },
  { id: "undergraduate", label: "Undergraduate" },
  { id: "graduate", label: "Graduate" },
  { id: "professional", label: "Professional" },
];

export function NewCourseDialog({ onClose }: { onClose: () => void }) {
  const createCourse = useWorkspace((s) => s.createCourse);
  const terms = useWorkspace((s) => s.terms);
  const navigate = useUI((s) => s.navigate);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [level, setLevel] = useState<CourseLevel>("undergraduate");
  const [termId, setTermId] = useState(terms[0]?.id ?? "");
  const [sessionMinutes, setSessionMinutes] = useState(50);
  const [meetingPattern, setMeetingPattern] = useState("");
  const [color, setColor] = useState(COURSE_COLORS[1]!);
  const valid = code.trim() && name.trim();

  const submit = () => {
    if (!valid) return;
    const c = createCourse({ code: code.trim(), name: name.trim(), level, color, termId: termId || null, sessionMinutes, meetingPattern });
    onClose();
    navigate("courses", { courseId: c.id });
  };

  return (
    <Dialog
      title="New course"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!valid} onClick={submit}>Create course</Button>
        </>
      }
    >
      <form className="grid grid-cols-2 gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <Field label="Course code"><input autoFocus className={inputClass} value={code} onChange={(e) => setCode(e.target.value)} placeholder="BIO 101" /></Field>
        <Field label="Level">
          <select className={inputClass} value={level} onChange={(e) => setLevel(e.target.value as CourseLevel)}>
            {LEVELS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select>
        </Field>
        <div className="col-span-2"><Field label="Course name"><input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="Introduction to Biology" /></Field></div>
        <Field label="Semester / term">
          <select className={inputClass} value={termId} onChange={(e) => setTermId(e.target.value)}>
            {terms.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>
        <Field label="Class duration (minutes)"><input type="number" min={10} max={300} className={inputClass} value={sessionMinutes} onChange={(e) => setSessionMinutes(Number(e.target.value))} /></Field>
        <div className="col-span-2"><Field label="Meeting pattern"><input className={inputClass} value={meetingPattern} onChange={(e) => setMeetingPattern(e.target.value)} placeholder="Mon · Wed · Fri" /></Field></div>
        <div className="col-span-2">
          <span className="mb-1.5 block text-xs font-medium text-muted">Colour</span>
          <div className="flex gap-2">
            {COURSE_COLORS.map((c) => (
              <button
                type="button"
                key={c}
                aria-label={`Colour ${c}`}
                onClick={() => setColor(c)}
                className={clsx("h-7 w-7 rounded-full ring-offset-2 ring-offset-surface", color === c && "ring-2 ring-fg")}
                style={{ background: c }}
              />
            ))}
          </div>
        </div>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
