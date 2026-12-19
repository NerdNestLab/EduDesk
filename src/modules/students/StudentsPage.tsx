import clsx from "clsx";
import { Download, Eraser, Search, Sparkles, Upload, UserMinus, UserPlus, UserRoundCheck, Users, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge, Button, EmptyState, Field, IconButton, inputCls, PageHeader, textareaClass } from "@/components/ui";
import { errorMessage } from "@/core/data/backend";
import { track } from "@/core/data/persist";
import { useWorkspace } from "@/core/data/store";
import { newId } from "@/core/data/ids";
import { emptyStudent, sortName, studentName, studentsApi, type Student } from "@/core/students/api";
import { today, useStudents } from "@/core/students/store";
import { useUI } from "@/core/state/ui";
import { formatDate } from "@/core/util/format";
import { showToast } from "@/shell/Toasts";
import { EraseDialog, ExportClassListDialog, ImportDialog } from "./dialogs";
import { dueForErasure } from "./logic";
import { Avatar, Segmented, StudentData, useClassCourses } from "./shared";

type StatusFilter = "active" | "left" | "all";

export function StudentsPage() {
  return (
    <div className="mx-auto flex h-full max-w-[1400px] flex-col px-6 py-6">
      <PageHeader
        eyebrow="Module · preview"
        title="Students"
        subtitle="Class lists, kept only on this computer. Attendance, groups and participation are in each course's Students tab."
      />
      <StudentData>
        <StudentsDirectory />
      </StudentData>
    </div>
  );
}

function StudentsDirectory() {
  const students = useStudents((s) => s.students);
  const courses = useClassCourses();
  const sampleCourses = useWorkspace((s) => s.hasSampleData);
  const retentionYears = useUI((s) => s.retentionYears);
  const navigate = useUI((s) => s.navigate);
  const [query, setQuery] = useState("");
  const [courseId, setCourseId] = useState("");
  const [status, setStatus] = useState<StatusFilter>("active");
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState<Student | null>(null);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [erasing, setErasing] = useState<Student[] | null>(null);

  const due = useMemo(() => dueForErasure(students, retentionYears, today()), [students, retentionYears]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return students
      .filter((s) => status === "all" || s.status === status)
      .filter((s) => !courseId || s.enrollments.some((e) => e.courseId === courseId && !e.leftOn))
      .filter((s) => !q || [s.givenName, s.familyName, s.preferredName, s.studentNumber, s.email].some((x) => x.toLowerCase().includes(q)))
      .sort((a, b) => sortName(a).localeCompare(sortName(b)));
  }, [students, query, courseId, status]);
  const current = selected ? students.find((s) => s.id === selected) ?? null : null;
  const courseOf = (id: string) => courses.find((c) => c.id === id) ?? useWorkspace.getState().courses.find((c) => c.id === id);

  const addSamples = async () => {
    try {
      const n = await track(() => studentsApi.addSamples());
      await useStudents.getState().load(true);
      showToast({ message: n ? `Added ${n} invented students to the sample courses.` : "The sample courses already have class lists." });
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  if (students.length === 0 && !creating && !importing) {
    return (
      <EmptyState
        icon={Users}
        title="No students yet"
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="primary" icon={Upload} onClick={() => setImporting(true)}>Import a class list</Button>
            <Button icon={UserPlus} onClick={() => setCreating(emptyStudent(newId("st")))}>Add a student</Button>
            {sampleCourses && <Button icon={Sparkles} onClick={() => void addSamples()}>Add sample class lists</Button>}
          </div>
        }
      >
        Import a class list from a spreadsheet (CSV, Excel or OpenDocument) or add students one by one. Records stay on this computer;
        student names are hidden from AI providers and from exports unless you choose otherwise.
      </EmptyState>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 gap-0 overflow-hidden rounded-xl border border-line bg-surface">
      <div className="flex min-w-0 flex-1 flex-col">
        {due.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-b border-line bg-warning/8 px-4 py-2.5 text-[13px]">
            <Eraser size={15} className="text-warning" />
            <span>
              <strong>{due.length} {due.length === 1 ? "student" : "students"}</strong> left more than {retentionYears} {retentionYears === 1 ? "year" : "years"} ago
              and {due.length === 1 ? "is" : "are"} due for erasure under your retention setting.
            </span>
            <Button size="sm" variant="danger" className="ml-auto" onClick={() => setErasing(due)}>Review and erase…</Button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
          <div className="relative w-64">
            <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-subtle" />
            <input className={inputCls("w-64 pl-8")} placeholder="Search names, numbers, e-mail" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search students" />
          </div>
          <select className={inputCls("w-52")} value={courseId} onChange={(e) => setCourseId(e.target.value)} aria-label="Course">
            <option value="">All courses</option>
            {courses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
          </select>
          <Segmented<StatusFilter> value={status} onChange={setStatus} options={[{ id: "active", label: "Current" }, { id: "left", label: "Left" }, { id: "all", label: "All" }]} />
          <div className="ml-auto flex items-center gap-1.5">
            <Button size="sm" icon={Download} onClick={() => setExporting(true)}>Export</Button>
            <Button size="sm" icon={Upload} onClick={() => setImporting(true)}>Import</Button>
            <Button size="sm" variant="primary" icon={UserPlus} onClick={() => { setSelected(null); setCreating(emptyStudent(newId("st"))); }}>Add student</Button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {shown.length === 0 ? (
            <p className="px-4 py-8 text-center text-[13px] text-muted">No students match.</p>
          ) : (
            <table className="w-full text-[13px]">
              <thead className="sticky top-0 bg-surface text-left text-xs text-muted">
                <tr className="border-b border-line">
                  <th className="px-4 py-2 font-medium">Name</th>
                  <th className="px-2 py-2 font-medium">Number</th>
                  <th className="px-2 py-2 font-medium">Courses</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((s) => (
                  <tr
                    key={s.id}
                    tabIndex={0}
                    onClick={() => { setCreating(null); setSelected(s.id); }}
                    onKeyDown={(e) => e.key === "Enter" && (setCreating(null), setSelected(s.id))}
                    className={clsx("cursor-pointer border-b border-line last:border-0 hover:bg-hover", selected === s.id && "bg-accent-soft")}
                  >
                    <td className="px-4 py-2">
                      <div className="flex items-center gap-2.5">
                        <Avatar student={s} />
                        <div className="min-w-0">
                          <div className="truncate font-medium">{sortName(s)}</div>
                          {s.pronouns && <div className="text-[11px] text-subtle">{s.pronouns}</div>}
                        </div>
                        {s.isSample && <Badge>Sample</Badge>}
                      </div>
                    </td>
                    <td className="px-2 py-2 font-mono text-xs text-muted">{s.studentNumber || "—"}</td>
                    <td className="px-2 py-2">
                      <div className="flex flex-wrap gap-1">
                        {s.enrollments.filter((e) => !e.leftOn).map((e) => {
                          const c = courseOf(e.courseId);
                          return c ? (
                            <span key={e.courseId} className="rounded-md px-1.5 py-0.5 text-[11px] font-medium" style={{ background: `${c.color}22`, color: c.color }}>{c.code}</span>
                          ) : null;
                        })}
                      </div>
                    </td>
                    <td className="px-4 py-2">
                      {s.status === "left" ? <Badge tone="warning">Left {s.leftOn ? formatDate(s.leftOn) : ""}</Badge> : <Badge tone="success">Current</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="border-t border-line px-4 py-2 text-xs text-subtle">
          {shown.length} of {students.length} {students.length === 1 ? "student" : "students"}
        </div>
      </div>
      {(current || creating) && (
        <StudentPanel
          key={(current ?? creating)!.id}
          student={(current ?? creating)!}
          isNew={!!creating}
          onClose={() => { setSelected(null); setCreating(null); }}
          onSaved={(s) => { setCreating(null); setSelected(s.id); }}
          onErase={(s) => setErasing([s])}
          onOpenCourse={(id) => navigate("courses", { courseId: id, tab: "students" })}
        />
      )}
      {importing && <ImportDialog courseId={courseId || null} onClose={() => setImporting(false)} />}
      {exporting && <ExportClassListDialog students={shown} courseId={courseId || null} onClose={() => setExporting(false)} />}
      {erasing && <EraseDialog students={erasing} onClose={() => setErasing(null)} onErased={() => { setSelected(null); setErasing(null); }} />}
    </div>
  );
}

function StudentPanel({ student, isNew, onClose, onSaved, onErase, onOpenCourse }: {
  student: Student; isNew: boolean; onClose: () => void; onSaved: (s: Student) => void; onErase: (s: Student) => void;
  onOpenCourse: (courseId: string) => void;
}) {
  const save = useStudents((s) => s.save);
  const courses = useClassCourses();
  const [draft, setDraft] = useState<Student>(student);
  const [picked, setPicked] = useState<string[]>(isNew ? [] : student.enrollments.filter((e) => !e.leftOn).map((e) => e.courseId));
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<Student>) => setDraft((d) => ({ ...d, ...patch }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(student) || isNew;
  const current = student.enrollments.filter((e) => !e.leftOn).map((e) => e.courseId);

  const submit = async () => {
    if (!draft.givenName.trim()) {
      showToast({ message: "A student needs a first name." });
      return;
    }
    setBusy(true);
    try {
      await save(draft);
      const add = picked.filter((id) => !current.includes(id));
      const drop = current.filter((id) => !picked.includes(id));
      for (const c of add) await track(() => studentsApi.enroll(c, [draft.id], today()));
      for (const c of drop) await track(() => studentsApi.unenroll(c, [draft.id], today()));
      await useStudents.getState().load(true);
      showToast({ message: isNew ? `${studentName(draft)} added.` : "Saved." });
      onSaved(draft);
    } catch (e) {
      showToast({ message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const setLeft = async (left: boolean) => {
    try {
      const saved = await save({ ...student, status: left ? "left" : "active", leftOn: left ? today() : null });
      setDraft(saved);
      showToast({
        message: left ? `${studentName(student)} is marked as having left.` : `${studentName(student)} is a current student again.`,
        action: left ? { label: "Undo", run: () => void save({ ...saved, status: "active", leftOn: null }) } : undefined,
      });
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  const text = (key: keyof Student, label: string, placeholder?: string) => (
    <Field label={label}>
      <input className={inputCls()} value={draft[key] as string} placeholder={placeholder} onChange={(e) => set({ [key]: e.target.value } as Partial<Student>)} />
    </Field>
  );

  return (
    <aside className="flex w-[min(420px,44%)] shrink-0 flex-col border-l border-line bg-surface" aria-label="Student details">
      <div className="flex items-center gap-2.5 border-b border-line px-4 py-2.5">
        {isNew ? <UserPlus size={17} className="text-accent" /> : <Avatar student={draft} size={26} />}
        <span className="truncate text-[13px] font-semibold">{isNew ? "New student" : studentName(student)}</span>
        {!isNew && student.status === "left" && <Badge tone="warning">Left</Badge>}
        <IconButton icon={X} label="Close details" className="ml-auto" onClick={onClose} />
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        <div className="grid grid-cols-2 gap-3">
          {text("givenName", "First name")}
          {text("familyName", "Last name")}
          {text("preferredName", "Preferred name", "Goes by…")}
          {text("pronouns", "Pronouns", "e.g. she/her")}
          {text("studentNumber", "Student number")}
          {text("email", "E-mail")}
        </div>
        <Field label="Courses">
          <div className="flex flex-wrap gap-1.5">
            {courses.length === 0 && <span className="text-xs text-subtle">No courses yet.</span>}
            {courses.map((c) => {
              const on = picked.includes(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setPicked((p) => (on ? p.filter((x) => x !== c.id) : [...p, c.id]))}
                  onDoubleClick={() => on && current.includes(c.id) && onOpenCourse(c.id)}
                  className={clsx("rounded-md border px-2 py-1 text-xs font-medium transition-colors", on ? "border-transparent text-white" : "border-line text-muted hover:text-fg")}
                  style={on ? { background: c.color } : undefined}
                >
                  {c.code}
                </button>
              );
            })}
          </div>
        </Field>
        <details className="rounded-lg border border-line px-3 py-2" open={!!(draft.guardianName || draft.guardianContact)}>
          <summary className="cursor-pointer text-xs font-medium text-muted">Guardian</summary>
          <div className="mt-2 grid grid-cols-2 gap-3">
            {text("guardianName", "Name")}
            {text("guardianContact", "Phone or e-mail")}
          </div>
        </details>
        <Field label="Notes">
          <textarea className={textareaClass} rows={3} value={draft.notes} onChange={(e) => set({ notes: e.target.value })} />
        </Field>
        <Field label="Support and accommodations" hint="Sensitive. Never sent to AI and left out of exports unless you include it.">
          <textarea className={textareaClass} rows={2} value={draft.supportNotes} onChange={(e) => set({ supportNotes: e.target.value })} placeholder="e.g. extra time in tests, seat near the front" />
        </Field>
        {!isNew && student.enrollments.some((e) => e.leftOn) && (
          <p className="text-xs text-subtle">
            Earlier courses: {student.enrollments.filter((e) => e.leftOn).map((e) => `${useWorkspace.getState().courses.find((c) => c.id === e.courseId)?.code ?? "?"} (left ${formatDate(e.leftOn!)})`).join(", ")}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3">
        {!isNew && (
          <>
            {student.status === "active"
              ? <Button size="sm" icon={UserMinus} onClick={() => void setLeft(true)} title="Keeps the record; it counts towards your retention period from today">Mark as left</Button>
              : <Button size="sm" icon={UserRoundCheck} onClick={() => void setLeft(false)}>Back as current</Button>}
            <Button size="sm" variant="danger" icon={Eraser} onClick={() => onErase(student)}>Erase…</Button>
          </>
        )}
        <Button className="ml-auto" variant="primary" disabled={busy || !dirty && picked.join() === current.join()} onClick={() => void submit()}>
          {isNew ? "Add student" : "Save"}
        </Button>
      </div>
    </aside>
  );
}
