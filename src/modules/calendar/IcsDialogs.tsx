import { AlertTriangle, CheckCircle2, FileDown, FileUp } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Button, Field, Toggle, inputClass } from "@/components/ui";
import { api, errorMessage, isDesktop } from "@/core/data/backend";
import { useWorkspace } from "@/core/data/store";
import type { EventKind, ID } from "@/core/data/types";
import { showToast } from "@/shell/Toasts";
import { parseICS, planImport, toICS, type ParsedCalendar } from "@/core/calendar/ics";
import { EVENT_KINDS, teachingCourses } from "./meta";

/* ───────────── Export ───────────── */

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const ws = useWorkspace();
  const [courseId, setCourseId] = useState<ID | "">("");
  const [parts, setParts] = useState({ events: true, holidays: true, deadlines: true, lessons: true });
  const [busy, setBusy] = useState(false);

  const picked = useMemo(() => {
    const inCourse = <T extends { courseId: ID | null }>(xs: T[]) => (courseId ? xs.filter((x) => x.courseId === courseId) : xs);
    return {
      events: parts.events ? inCourse(ws.events) : [],
      holidays: parts.holidays ? ws.holidays : [],
      deadlines: parts.deadlines ? inCourse(ws.deadlines) : [],
      lessons: parts.lessons ? inCourse(ws.lessons).filter((l) => l.date) : [],
      courses: ws.courses,
    };
  }, [ws.events, ws.holidays, ws.deadlines, ws.lessons, ws.courses, courseId, parts]);
  const total = picked.events.length + picked.holidays.length + picked.deadlines.length + picked.lessons.length;
  const course = ws.courses.find((c) => c.id === courseId);
  const fileName = `${course ? course.code.replace(/[^\w-]+/g, "-") : "EduDesk"} calendar.ics`;

  const run = async () => {
    const text = toICS(picked);
    setBusy(true);
    try {
      if (isDesktop) {
        const saved = await api.saveTextFile(fileName, "iCalendar", "ics", text, true);
        if (!saved) return; // cancelled
        showToast({ message: `Saved ${total} items to “${saved}”.` });
      } else {
        // Browser preview: hand the file to the browser's download.
        const url = URL.createObjectURL(new Blob([text], { type: "text/calendar" }));
        const a = Object.assign(document.createElement("a"), { href: url, download: fileName });
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      onClose();
    } catch (e) {
      showToast({ message: `Could not export: ${errorMessage(e)}` });
    } finally {
      setBusy(false);
    }
  };

  const available = {
    events: (courseId ? ws.events.filter((e) => e.courseId === courseId) : ws.events).length,
    lessons: (courseId ? ws.lessons.filter((l) => l.courseId === courseId) : ws.lessons).filter((l) => l.date).length,
    deadlines: (courseId ? ws.deadlines.filter((d) => d.courseId === courseId) : ws.deadlines).length,
    holidays: ws.holidays.length,
  };
  const toggle = (k: keyof typeof parts, label: string) => (
    <label className="flex items-center gap-2 text-[13px] text-fg">
      <Toggle checked={parts[k]} onChange={(v) => setParts({ ...parts, [k]: v })} label={label} />
      {label} <span className="text-muted">({available[k]})</span>
    </label>
  );

  return (
    <Dialog
      title="Export calendar (.ics)"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={FileDown} disabled={!total || busy} onClick={() => void run()}>Export {total} items</Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-[13px] text-muted">
          An iCalendar file opens in Google Calendar, Outlook and Apple Calendar. Repeating classes stay repeating. Nothing leaves this
          computer until you share the file yourself.
        </p>
        <Field label="Courses">
          <select className={inputClass} value={courseId} onChange={(e) => setCourseId(e.target.value)}>
            <option value="">All courses</option>
            {teachingCourses(ws.courses).map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-2.5">
          {toggle("events", "Events")}
          {toggle("lessons", "Scheduled lessons")}
          {toggle("deadlines", "Deadlines")}
          {toggle("holidays", "Holidays and breaks")}
        </div>
      </div>
    </Dialog>
  );
}

/* ───────────── Import ───────────── */

/** Ask for an .ics file (desktop: system dialog; browser preview: file input) and open the import preview. */
export function useIcsPicker(onPicked: (name: string, text: string) => void) {
  const input = useRef<HTMLInputElement>(null);
  const pick = async () => {
    if (isDesktop) {
      try {
        const f = await api.openTextFile("iCalendar", "ics");
        if (f) onPicked(f.name, f.contents);
      } catch (e) {
        showToast({ message: `Could not open the file: ${errorMessage(e)}` });
      }
    } else input.current?.click();
  };
  const element = (
    <input
      ref={input}
      type="file"
      accept=".ics,text/calendar"
      hidden
      onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (f) void f.text().then((t) => onPicked(f.name, t));
      }}
    />
  );
  return { pick, element };
}

export function ImportDialog({ fileName, text, onClose }: { fileName: string; text: string; onClose: () => void }) {
  const ws = useWorkspace();
  const parsed: ParsedCalendar = useMemo(() => parseICS(text), [text]);
  const fromEduDesk = /PRODID:-\/\/EduDesk/i.test(text);
  const allDayShare = parsed.events.length ? parsed.events.filter((e) => e.start.time === null).length / parsed.events.length : 0;
  const [courseId, setCourseId] = useState<ID | "">("");
  const [kind, setKind] = useState<EventKind>("other");
  const [allDayAsHolidays, setAllDayAsHolidays] = useState(!fromEduDesk && allDayShare > 0.6);

  const plan = useMemo(
    () => planImport(parsed, ws, { courseId: courseId || null, kind, allDayAsHolidays }),
    // a fresh plan (new ids) only when the options change
    [parsed, courseId, kind, allDayAsHolidays],
  );
  const adds = plan.events.length + plan.holidays.length + plan.deadlines.length;
  const repeating = plan.events.filter((e) => e.rrule).length;

  const run = () => {
    if (plan.holidays.length) ws.saveHolidays(plan.holidays);
    for (const d of plan.deadlines) ws.saveDeadline(d);
    if (plan.events.length) ws.saveEvents(plan.events);
    showToast({ message: `Imported ${adds} items from “${fileName}”.` });
    onClose();
  };

  const notCalendar = parsed.events.length === 0;
  return (
    <Dialog
      title="Import calendar"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={FileUp} disabled={!adds} onClick={run}>{adds ? `Import ${adds} items` : "Nothing to import"}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="truncate text-[13px] text-muted">From <span className="font-medium text-fg">{fileName}</span></p>
        {notCalendar ? (
          <p className="flex items-center gap-2 rounded-lg bg-danger/10 px-3 py-2 text-[13px] text-fg">
            <AlertTriangle size={15} className="text-danger" /> {parsed.warnings[0] ?? "No events found in this file."}
          </p>
        ) : (
          <>
            {!fromEduDesk && (
              <div className="grid grid-cols-2 gap-3">
                <Field label="Course for these events">
                  <select className={inputClass} value={courseId} onChange={(e) => setCourseId(e.target.value)}>
                    <option value="">No course</option>
                    {teachingCourses(ws.courses).map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
                  </select>
                </Field>
                <Field label="Type">
                  <select className={inputClass} value={kind} onChange={(e) => setKind(e.target.value as EventKind)}>
                    {EVENT_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
                  </select>
                </Field>
                <label className="col-span-2 flex items-center gap-2 text-[13px] text-fg">
                  <Toggle checked={allDayAsHolidays} onChange={setAllDayAsHolidays} label="All-day events are holidays" />
                  All-day events are holidays or days off (for a school calendar)
                </label>
              </div>
            )}
            <ul className="space-y-1 rounded-xl border border-line p-3 text-[13px]">
              <li className="flex justify-between"><span>Events</span><span className="tabular-nums">{plan.events.length}{repeating ? ` (${repeating} repeating)` : ""}</span></li>
              <li className="flex justify-between"><span>Holidays and breaks</span><span className="tabular-nums">{plan.holidays.length}</span></li>
              <li className="flex justify-between"><span>Deadlines</span><span className="tabular-nums">{plan.deadlines.length}</span></li>
              {plan.duplicates > 0 && (
                <li className="flex justify-between text-muted"><span>Already in EduDesk (left as they are)</span><span className="tabular-nums">{plan.duplicates}</span></li>
              )}
            </ul>
            {plan.warnings.map((w) => (
              <p key={w} className="flex items-start gap-2 text-xs text-muted"><AlertTriangle size={13} className="mt-0.5 shrink-0 text-warning" /> {w}</p>
            ))}
            {adds === 0 && plan.duplicates > 0 && (
              <p className="flex items-center gap-2 text-[13px] text-fg"><CheckCircle2 size={15} className="text-success" /> Everything in this file is already in your calendar.</p>
            )}
            <p className="text-[11px] text-subtle">Importing only adds. Nothing you already have is changed; scheduled lessons in the file come in as events.</p>
          </>
        )}
      </div>
    </Dialog>
  );
}
