import clsx from "clsx";
import {
  CalendarCheck, Download, Hand, ListChecks, MessageSquarePlus, Pencil, Plus, Shuffle, Trash2, Upload, UserMinus, UserPlus, Users, UsersRound,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Badge, Button, Card, EmptyState, Field, IconButton, inputCls } from "@/components/ui";
import { errorMessage } from "@/core/data/backend";
import { newId } from "@/core/data/ids";
import { track } from "@/core/data/persist";
import type { Course } from "@/core/data/types";
import {
  inCourse, sortName, studentName, studentsApi,
  type AttendanceRecord, type AttendanceSession, type AttendanceStatus, type Group, type Participation, type ParticipationKind,
  type SessionSummary, type Student, type StudentAttendance,
} from "@/core/students/api";
import { today, useStudents } from "@/core/students/store";
import { useUI } from "@/core/state/ui";
import { formatDate } from "@/core/util/format";
import { showToast } from "@/shell/Toasts";
import { ExportClassListDialog, ImportDialog } from "./dialogs";
import { STATUS_META, attendanceRate, makeGroups } from "./logic";
import { Avatar, Segmented, StudentData } from "./shared";

type Sub = "roster" | "attendance" | "groups" | "participation";

/** The Students tab of a course: its class list, registers, groupings and participation. */
export function CourseStudentsTab({ course }: { course: Course }) {
  const [sub, setSub] = useState<Sub>("roster");
  return (
    <StudentData>
      <div className="mb-4 flex items-center gap-3">
        <Segmented<Sub>
          value={sub}
          onChange={setSub}
          options={[
            { id: "roster", label: "Class list" },
            { id: "attendance", label: "Attendance" },
            { id: "groups", label: "Groups" },
            { id: "participation", label: "Participation" },
          ]}
        />
      </div>
      {sub === "roster" && <Roster course={course} />}
      {sub === "attendance" && <Attendance course={course} />}
      {sub === "groups" && <Groups course={course} />}
      {sub === "participation" && <ParticipationLog course={course} />}
    </StudentData>
  );
}

function useCourseStudents(courseId: string): Student[] {
  const students = useStudents((s) => s.students);
  return useMemo(() => inCourse(students, courseId).sort((a, b) => sortName(a).localeCompare(sortName(b))), [students, courseId]);
}

// ───────────────────────────── class list ─────────────────────────────

function Roster({ course }: { course: Course }) {
  const all = useStudents((s) => s.students);
  const roster = useCourseStudents(course.id);
  const navigate = useUI((s) => s.navigate);
  const [summary, setSummary] = useState<StudentAttendance[]>([]);
  const [points, setPoints] = useState<Map<string, number>>(new Map());
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    let live = true;
    void Promise.all([studentsApi.attendanceSummary(course.id), studentsApi.participation(course.id)]).then(([a, p]) => {
      if (!live) return;
      setSummary(a);
      const m = new Map<string, number>();
      for (const e of p) m.set(e.studentId, (m.get(e.studentId) ?? 0) + e.points);
      setPoints(m);
    }).catch((e) => showToast({ message: errorMessage(e) }));
    return () => { live = false; };
  }, [course.id, all]);

  const remove = async (s: Student) => {
    try {
      await track(() => studentsApi.unenroll(course.id, [s.id], today()));
      await useStudents.getState().load(true);
      showToast({
        message: `${studentName(s)} left ${course.code}. Their marks are kept.`,
        action: { label: "Undo", run: () => void studentsApi.enroll(course.id, [s.id], null).then(() => useStudents.getState().load(true)) },
      });
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  if (roster.length === 0) {
    return (
      <>
        <EmptyState
          icon={Users}
          title="No students in this course yet"
          action={
            <div className="flex gap-2">
              <Button variant="primary" icon={Upload} onClick={() => setImporting(true)}>Import a class list</Button>
              {all.length > 0 && <Button icon={UserPlus} onClick={() => setAdding(true)}>Add students already in EduDesk</Button>}
            </div>
          }
        >
          Import a spreadsheet, or add students from your other courses.
        </EmptyState>
        {importing && <ImportDialog courseId={course.id} onClose={() => setImporting(false)} />}
        {adding && <AddToCourseDialog course={course} onClose={() => setAdding(false)} />}
      </>
    );
  }

  return (
    <Card
      title={`Class list · ${roster.length}`}
      icon={Users}
      actions={
        <>
          <Button size="sm" icon={Download} onClick={() => setExporting(true)}>Export</Button>
          <Button size="sm" icon={Upload} onClick={() => setImporting(true)}>Import</Button>
          <Button size="sm" icon={UserPlus} onClick={() => setAdding(true)}>Add</Button>
        </>
      }
    >
      <table className="w-full text-[13px]">
        <thead className="text-left text-xs text-muted">
          <tr className="border-b border-line">
            <th className="py-2 font-medium">Name</th>
            <th className="py-2 font-medium">Number</th>
            <th className="py-2 font-medium">Attendance</th>
            <th className="py-2 font-medium">Participation</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {roster.map((s) => {
            const c = summary.find((x) => x.studentId === s.id)?.counts;
            const rate = c ? attendanceRate(c) : null;
            return (
              <tr key={s.id} className="group border-b border-line last:border-0">
                <td className="py-2">
                  <button className="flex items-center gap-2.5 text-left hover:text-accent" onClick={() => navigate("students")}>
                    <Avatar student={s} size={26} />
                    <span className="font-medium">{sortName(s)}</span>
                    {s.pronouns && <span className="text-xs text-subtle">{s.pronouns}</span>}
                    {s.supportNotes.trim() && <Badge tone="info">Support plan</Badge>}
                  </button>
                </td>
                <td className="py-2 font-mono text-xs text-muted">{s.studentNumber || "—"}</td>
                <td className="py-2">
                  {rate === null ? <span className="text-subtle">—</span> : (
                    <span className={clsx(rate < 0.8 && "font-medium text-warning")} title={`${c!.present} present, ${c!.late} late, ${c!.absent} absent, ${c!.excused} excused`}>
                      {Math.round(rate * 100)}%{c!.absent > 0 && <span className="ml-1.5 text-xs text-muted">{c!.absent} absent</span>}
                    </span>
                  )}
                </td>
                <td className="py-2">{points.get(s.id) ?? <span className="text-subtle">—</span>}</td>
                <td className="py-2 text-right">
                  <span className="opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                    <IconButton icon={UserMinus} label={`Remove from ${course.code}`} onClick={() => void remove(s)} />
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {importing && <ImportDialog courseId={course.id} onClose={() => setImporting(false)} />}
      {adding && <AddToCourseDialog course={course} onClose={() => setAdding(false)} />}
      {exporting && <ExportClassListDialog students={roster} courseId={course.id} onClose={() => setExporting(false)} />}
    </Card>
  );
}

function AddToCourseDialog({ course, onClose }: { course: Course; onClose: () => void }) {
  const all = useStudents((s) => s.students);
  const roster = useCourseStudents(course.id);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const others = useMemo(() => {
    const term = q.trim().toLowerCase();
    return all
      .filter((s) => s.status === "active" && !roster.some((r) => r.id === s.id))
      .filter((s) => !term || `${s.givenName} ${s.familyName} ${s.preferredName} ${s.studentNumber}`.toLowerCase().includes(term))
      .sort((a, b) => sortName(a).localeCompare(sortName(b)));
  }, [all, roster, q]);

  const run = async () => {
    try {
      const n = await track(() => studentsApi.enroll(course.id, picked, today()));
      await useStudents.getState().load(true);
      showToast({ message: `Enrolled ${n} ${n === 1 ? "student" : "students"} in ${course.code}.` });
      onClose();
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  return (
    <Dialog
      title={`Add students to ${course.code}`}
      onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!picked.length} onClick={() => void run()}>Add {picked.length || ""}</Button></>}
    >
      <input className={inputCls("mb-3")} placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} autoFocus aria-label="Search students" />
      {others.length === 0 ? (
        <p className="py-4 text-center text-[13px] text-muted">Every current student is already in this course.</p>
      ) : (
        <ul className="max-h-[50vh] space-y-0.5 overflow-y-auto">
          {others.map((s) => (
            <li key={s.id}>
              <label className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] hover:bg-hover">
                <input type="checkbox" checked={picked.includes(s.id)} onChange={() => setPicked((p) => (p.includes(s.id) ? p.filter((x) => x !== s.id) : [...p, s.id]))} />
                <Avatar student={s} size={22} />
                {sortName(s)}
                <span className="ml-auto font-mono text-xs text-subtle">{s.studentNumber}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

// ───────────────────────────── attendance ─────────────────────────────

function Attendance({ course }: { course: Course }) {
  const roster = useCourseStudents(course.id);
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  const [open, setOpen] = useState<AttendanceSession | null>(null);
  const reload = useCallback(() => {
    studentsApi.sessions(course.id).then(setSessions, (e) => showToast({ message: errorMessage(e) }));
  }, [course.id]);
  useEffect(reload, [reload]);

  const start = () => {
    const date = today();
    const taken = sessions?.filter((s) => s.date === date).length ?? 0;
    setOpen({
      id: newId("att"), courseId: course.id, date, title: taken ? `Session ${taken + 1}` : "",
      records: roster.map((s) => ({ studentId: s.id, status: "present", minutesLate: null, note: "" })),
    });
  };
  const edit = async (id: string) => {
    try {
      const s = await studentsApi.session(id);
      // Students who joined after this register was taken are added unmarked-as-present.
      const missing = roster.filter((r) => !s.records.some((x) => x.studentId === r.id));
      setOpen({ ...s, records: [...s.records, ...missing.map((m) => ({ studentId: m.id, status: "present" as const, minutesLate: null, note: "" }))] });
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };
  const remove = async (s: SessionSummary) => {
    if (!window.confirm(`Delete the register for ${formatDate(s.date)}${s.title ? ` (${s.title})` : ""}? Its marks are removed for good.`)) return;
    try {
      await track(() => studentsApi.deleteSession(s.id));
      reload();
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  if (open) return <Register course={course} session={open} onDone={() => { setOpen(null); reload(); }} />;
  if (roster.length === 0) return <EmptyState icon={CalendarCheck} title="No class list yet">Add students in the Class list view to take registers.</EmptyState>;

  return (
    <Card title="Registers" icon={CalendarCheck} actions={<Button size="sm" variant="primary" icon={ListChecks} onClick={start}>Take today's register</Button>}>
      {!sessions ? <p className="text-[13px] text-muted">Loading…</p> : sessions.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-muted">No registers yet. Everyone starts as present; mark only who is absent, late or excused.</p>
      ) : (
        <table className="w-full text-[13px]">
          <thead className="text-left text-xs text-muted">
            <tr className="border-b border-line">
              <th className="py-2 font-medium">Date</th>
              {(["present", "late", "absent", "excused"] as const).map((k) => <th key={k} className="py-2 font-medium">{STATUS_META[k].label}</th>)}
              <th />
            </tr>
          </thead>
          <tbody>
            {sessions.map((s) => (
              <tr key={s.id} className="group border-b border-line last:border-0">
                <td className="py-2">
                  <button className="font-medium hover:text-accent" onClick={() => void edit(s.id)}>{formatDate(s.date)}</button>
                  {s.title && <span className="ml-2 text-xs text-muted">{s.title}</span>}
                </td>
                <td className="py-2">{s.counts.present}</td>
                <td className={clsx("py-2", s.counts.late && "text-warning")}>{s.counts.late}</td>
                <td className={clsx("py-2", s.counts.absent && "text-danger")}>{s.counts.absent}</td>
                <td className="py-2">{s.counts.excused}</td>
                <td className="py-2 text-right">
                  <span className="opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                    <IconButton icon={Pencil} label="Edit register" onClick={() => void edit(s.id)} />
                    <IconButton icon={Trash2} label="Delete register" onClick={() => void remove(s)} />
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function Register({ course, session, onDone }: { course: Course; session: AttendanceSession; onDone: () => void }) {
  const students = useStudents((s) => s.students);
  const [s, setS] = useState(session);
  const [busy, setBusy] = useState(false);
  const byId = (id: string) => students.find((x) => x.id === id);
  const rows = s.records.filter((r) => byId(r.studentId)).sort((a, b) => sortName(byId(a.studentId)!).localeCompare(sortName(byId(b.studentId)!)));
  const set = (id: string, patch: Partial<AttendanceRecord>) =>
    setS((x) => ({ ...x, records: x.records.map((r) => (r.studentId === id ? { ...r, ...patch } : r)) }));
  const counts = (k: AttendanceStatus) => s.records.filter((r) => r.status === k).length;

  const save = async () => {
    setBusy(true);
    try {
      await track(() => studentsApi.saveSession(s));
      showToast({ message: `Register saved for ${course.code}, ${formatDate(s.date)}.` });
      onDone();
    } catch (e) {
      showToast({ message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title="Register"
      icon={ListChecks}
      actions={<><Button size="sm" variant="ghost" onClick={onDone}>Cancel</Button><Button size="sm" variant="primary" disabled={busy} onClick={() => void save()}>Save register</Button></>}
    >
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <Field label="Date"><input type="date" className={inputCls("w-40")} value={s.date} onChange={(e) => setS({ ...s, date: e.target.value })} /></Field>
        <Field label="Title (optional)"><input className={inputCls("w-48")} value={s.title} placeholder="e.g. Lab" onChange={(e) => setS({ ...s, title: e.target.value })} /></Field>
        <div className="flex gap-1.5 pb-1.5">
          {(Object.keys(STATUS_META) as AttendanceStatus[]).map((k) => <Badge key={k} tone={STATUS_META[k].tone}>{STATUS_META[k].label} {counts(k)}</Badge>)}
        </div>
        <Button size="sm" className="mb-0.5 ml-auto" onClick={() => setS({ ...s, records: s.records.map((r) => ({ ...r, status: "present", minutesLate: null })) })}>All present</Button>
      </div>
      <ul className="divide-y divide-line">
        {rows.map((r) => {
          const st = byId(r.studentId)!;
          return (
            <li key={r.studentId} className="flex flex-wrap items-center gap-3 py-1.5">
              <Avatar student={st} size={24} />
              <span className="w-48 truncate text-[13px] font-medium">{sortName(st)}</span>
              <div role="radiogroup" aria-label={`Mark for ${studentName(st)}`} className="flex gap-1">
                {(Object.keys(STATUS_META) as AttendanceStatus[]).map((k) => (
                  <button
                    key={k}
                    role="radio"
                    aria-checked={r.status === k}
                    title={STATUS_META[k].label}
                    onClick={() => set(r.studentId, { status: k, minutesLate: k === "late" ? r.minutesLate : null })}
                    className={clsx(
                      "h-7 w-8 rounded-md border text-xs font-semibold transition-colors",
                      r.status === k
                        ? { present: "border-success bg-success/15 text-success", absent: "border-danger bg-danger/15 text-danger", late: "border-warning bg-warning/15 text-warning", excused: "border-info bg-info/15 text-info" }[k]
                        : "border-line text-subtle hover:text-fg",
                    )}
                  >
                    {STATUS_META[k].short}
                  </button>
                ))}
              </div>
              {r.status === "late" && (
                <input type="number" min={0} max={600} className={inputCls("w-20")} placeholder="min" aria-label="Minutes late"
                  value={r.minutesLate ?? ""} onChange={(e) => set(r.studentId, { minutesLate: e.target.value === "" ? null : Number(e.target.value) })} />
              )}
              <input className={inputCls("min-w-40 flex-1")} placeholder="Note" aria-label={`Note for ${studentName(st)}`} value={r.note} onChange={(e) => set(r.studentId, { note: e.target.value })} />
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

// ───────────────────────────── groups ─────────────────────────────

interface Draft { setName: string; original: string | null; groups: Group[] }

function Groups({ course }: { course: Course }) {
  const roster = useCourseStudents(course.id);
  const students = useStudents((s) => s.students);
  const [saved, setSaved] = useState<Group[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [by, setBy] = useState<"size" | "count">("size");
  const [n, setN] = useState(4);
  const [seed, setSeed] = useState(() => Date.now() % 100000);
  const reload = useCallback(() => {
    studentsApi.groups(course.id).then(setSaved, (e) => showToast({ message: errorMessage(e) }));
  }, [course.id]);
  useEffect(reload, [reload]);

  const sets = useMemo(() => {
    const m = new Map<string, Group[]>();
    for (const g of saved ?? []) m.set(g.setName, [...(m.get(g.setName) ?? []), g]);
    return [...m.entries()];
  }, [saved]);
  const name = (id: string) => { const s = students.find((x) => x.id === id); return s ? studentName(s) : "?"; };

  const generate = (nextSeed: number, base?: Draft) => {
    const lists = makeGroups(roster.map((s) => s.id), by, n, nextSeed);
    setSeed(nextSeed);
    setDraft({
      setName: base?.setName ?? `Groups ${formatDate(today())}`,
      original: base?.original ?? null,
      groups: lists.map((members, i) => ({ id: newId("grp"), courseId: course.id, setName: "", name: `Group ${i + 1}`, position: i, members })),
    });
  };
  const move = (studentId: string, to: string) =>
    setDraft((d) => d && ({ ...d, groups: d.groups.map((g) => ({ ...g, members: g.id === to ? [...g.members.filter((m) => m !== studentId), studentId] : g.members.filter((m) => m !== studentId) })) }));

  const save = async () => {
    if (!draft) return;
    const setName = draft.setName.trim();
    if (!setName) {
      showToast({ message: "Name the grouping first." });
      return;
    }
    if (draft.original === null && sets.some(([s]) => s.toLowerCase() === setName.toLowerCase())) {
      showToast({ message: `There is already a grouping called “${setName}”.` });
      return;
    }
    try {
      if (draft.original !== null && draft.original !== setName) await studentsApi.saveGroupSet(course.id, draft.original, []);
      await track(() => studentsApi.saveGroupSet(course.id, setName, draft.groups.map((g, i) => ({ ...g, setName, position: i }))));
      setDraft(null);
      reload();
      showToast({ message: `Saved “${setName}”.` });
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };
  const removeSet = async (setName: string) => {
    if (!window.confirm(`Delete the grouping “${setName}”? Students stay in the course.`)) return;
    try {
      await track(() => studentsApi.saveGroupSet(course.id, setName, []));
      reload();
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  if (roster.length < 2) return <EmptyState icon={UsersRound} title="Groups need a class list">Add at least two students to this course first.</EmptyState>;

  if (draft) {
    const placed = new Set(draft.groups.flatMap((g) => g.members));
    const unplaced = roster.filter((s) => !placed.has(s.id));
    return (
      <Card
        title={draft.original ? "Edit grouping" : "New grouping"}
        icon={UsersRound}
        actions={
          <>
            <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>Cancel</Button>
            <Button size="sm" icon={Shuffle} onClick={() => generate(seed + 1, draft)}>Shuffle again</Button>
            <Button size="sm" variant="primary" onClick={() => void save()}>Save grouping</Button>
          </>
        }
      >
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <Field label="Name"><input className={inputCls("w-64")} value={draft.setName} onChange={(e) => setDraft({ ...draft, setName: e.target.value })} /></Field>
          <Button size="sm" icon={Plus} className="mb-0.5" onClick={() => setDraft({ ...draft, groups: [...draft.groups, { id: newId("grp"), courseId: course.id, setName: "", name: `Group ${draft.groups.length + 1}`, position: draft.groups.length, members: [] }] })}>Add group</Button>
          {unplaced.length > 0 && <span className="pb-1.5 text-xs text-warning">{unplaced.length} not in a group: {unplaced.map(studentName).join(", ")}</span>}
        </div>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
          {draft.groups.map((g) => (
            <div key={g.id} className="rounded-lg border border-line p-2.5">
              <div className="mb-1.5 flex items-center gap-1">
                <input className={inputCls("h-7 flex-1 text-[13px] font-medium")} value={g.name} aria-label="Group name"
                  onChange={(e) => setDraft({ ...draft, groups: draft.groups.map((x) => (x.id === g.id ? { ...x, name: e.target.value } : x)) })} />
                <IconButton icon={Trash2} label="Remove group" onClick={() => setDraft({ ...draft, groups: draft.groups.filter((x) => x.id !== g.id) })} />
              </div>
              <ul className="space-y-0.5">
                {g.members.map((m) => (
                  <li key={m} className="flex items-center gap-1.5 text-[13px]">
                    <span className="flex-1 truncate">{name(m)}</span>
                    <select className="h-6 rounded border border-line bg-input px-1 text-[11px] text-muted" value={g.id} aria-label={`Move ${name(m)}`} onChange={(e) => move(m, e.target.value)}>
                      {draft.groups.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </select>
                  </li>
                ))}
                {g.members.length === 0 && <li className="text-xs text-subtle">Empty</li>}
              </ul>
            </div>
          ))}
          {unplaced.length > 0 && (
            <div className="rounded-lg border border-dashed border-warning/50 p-2.5">
              <div className="mb-1.5 text-[13px] font-medium text-warning">Not in a group</div>
              {unplaced.map((s) => (
                <div key={s.id} className="flex items-center gap-1.5 text-[13px]">
                  <span className="flex-1 truncate">{studentName(s)}</span>
                  <select className="h-6 rounded border border-line bg-input px-1 text-[11px]" value="" aria-label={`Place ${studentName(s)}`} onChange={(e) => e.target.value && move(s.id, e.target.value)}>
                    <option value="">Place in…</option>
                    {draft.groups.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </select>
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card title="Random groups" icon={Shuffle}>
        <div className="flex flex-wrap items-end gap-3">
          <Segmented<"size" | "count"> value={by} onChange={setBy} options={[{ id: "size", label: "Students per group" }, { id: "count", label: "Number of groups" }]} />
          <input type="number" min={1} max={roster.length} className={inputCls("w-20")} value={n} aria-label={by === "size" ? "Students per group" : "Number of groups"}
            onChange={(e) => setN(Math.max(1, Math.min(roster.length, Number(e.target.value) || 1)))} />
          <Button variant="primary" icon={Shuffle} onClick={() => generate(seed + 1)}>Make groups from {roster.length} students</Button>
        </div>
      </Card>
      {saved === null ? null : sets.length === 0 ? (
        <p className="text-center text-[13px] text-muted">No saved groupings yet.</p>
      ) : sets.map(([setName, groups]) => (
        <Card
          key={setName}
          title={setName}
          icon={UsersRound}
          actions={
            <>
              <IconButton icon={Pencil} label="Edit grouping" onClick={() => setDraft({ setName, original: setName, groups: groups.map((g) => ({ ...g, members: g.members.filter((m) => roster.some((r) => r.id === m)) })) })} />
              <IconButton icon={Trash2} label="Delete grouping" onClick={() => void removeSet(setName)} />
            </>
          }
        >
          <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-3">
            {groups.map((g) => (
              <div key={g.id} className="rounded-lg bg-surface-2 px-3 py-2">
                <div className="mb-1 text-[13px] font-semibold">{g.name}</div>
                <div className="text-xs leading-relaxed text-muted">{g.members.map(name).join(", ") || "Empty"}</div>
              </div>
            ))}
          </div>
        </Card>
      ))}
    </div>
  );
}

// ───────────────────────────── participation ─────────────────────────────

const KINDS: Array<{ id: ParticipationKind; label: string }> = [
  { id: "contribution", label: "Contribution" },
  { id: "question", label: "Question" },
  { id: "helped", label: "Helped a peer" },
  { id: "presented", label: "Presented" },
  { id: "other", label: "Other" },
];

function ParticipationLog({ course }: { course: Course }) {
  const roster = useCourseStudents(course.id);
  const students = useStudents((s) => s.students);
  const [entries, setEntries] = useState<Participation[] | null>(null);
  const [studentId, setStudentId] = useState("");
  const [kind, setKind] = useState<ParticipationKind>("contribution");
  const [points, setPoints] = useState(1);
  const [note, setNote] = useState("");
  const reload = useCallback(() => {
    studentsApi.participation(course.id).then(setEntries, (e) => showToast({ message: errorMessage(e) }));
  }, [course.id]);
  useEffect(reload, [reload]);
  const totals = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of entries ?? []) m.set(e.studentId, (m.get(e.studentId) ?? 0) + e.points);
    return m;
  }, [entries]);
  const name = (id: string) => { const s = students.find((x) => x.id === id); return s ? studentName(s) : "Student no longer in EduDesk"; };

  const add = async (who = studentId) => {
    if (!who) return;
    try {
      await track(() => studentsApi.addParticipation({ id: newId("par"), studentId: who, courseId: course.id, date: today(), kind, points, note: note.trim(), createdAt: "" }));
      setNote("");
      reload();
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };
  const remove = async (id: string) => {
    try {
      await track(() => studentsApi.deleteParticipation(id));
      reload();
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  if (roster.length === 0) return <EmptyState icon={Hand} title="No class list yet">Add students to this course to record participation.</EmptyState>;

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
      <Card title="Record participation" icon={MessageSquarePlus}>
        <div className="mb-3 flex flex-wrap items-end gap-2">
          <Field label="Kind">
            <select className={inputCls("w-40")} value={kind} onChange={(e) => setKind(e.target.value as ParticipationKind)}>
              {KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
            </select>
          </Field>
          <Field label="Points">
            <input type="number" min={-5} max={5} className={inputCls("w-20")} value={points} onChange={(e) => setPoints(Math.max(-5, Math.min(5, Number(e.target.value) || 0)))} />
          </Field>
          <Field label="Note (optional)"><input className={inputCls("w-56")} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </div>
        <p className="mb-2 text-xs text-muted">Click a student to record it for today.</p>
        <div className="flex flex-wrap gap-1.5">
          {roster.map((s) => (
            <button key={s.id} onClick={() => { setStudentId(s.id); void add(s.id); }}
              className="inline-flex items-center gap-1.5 rounded-full border border-line py-0.5 pl-0.5 pr-2.5 text-[13px] hover:border-accent hover:bg-accent-soft">
              <Avatar student={s} size={22} />
              {studentName(s)}
              {totals.get(s.id) ? <span className="text-xs font-semibold text-accent">{totals.get(s.id)}</span> : null}
            </button>
          ))}
        </div>
      </Card>
      <Card title="Recent" icon={Hand}>
        {!entries ? <p className="text-[13px] text-muted">Loading…</p> : entries.length === 0 ? <p className="text-[13px] text-muted">Nothing recorded yet.</p> : (
          <ul className="max-h-[420px] space-y-1 overflow-y-auto">
            {entries.slice(0, 100).map((e) => (
              <li key={e.id} className="group flex items-center gap-2 text-[13px]">
                <span className={clsx("w-7 text-right font-semibold", e.points < 0 ? "text-danger" : "text-success")}>{e.points > 0 ? `+${e.points}` : e.points}</span>
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{name(e.studentId)}</span>
                  <span className="text-muted"> · {KINDS.find((k) => k.id === e.kind)?.label}{e.note ? ` · ${e.note}` : ""}</span>
                  <span className="block text-[11px] text-subtle">{formatDate(e.date)}</span>
                </span>
                <span className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"><IconButton icon={Trash2} label="Delete entry" onClick={() => void remove(e.id)} /></span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
