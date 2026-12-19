import clsx from "clsx";
import { AlertTriangle, CheckCircle2, Eraser, FileDown, FileSpreadsheet, FileText, LoaderCircle, Upload } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Badge, Button, Field, inputCls } from "@/components/ui";
import { api, errorMessage } from "@/core/data/backend";
import { track } from "@/core/data/persist";
import { useWorkspace } from "@/core/data/store";
import { parseCSV, toCSV } from "@/core/export/csv";
import { sortName, studentName, studentsApi, type ImportReport, type Mention, type Student } from "@/core/students/api";
import { useStudents } from "@/core/students/store";
import { useUI } from "@/core/state/ui";
import { formatDate } from "@/core/util/format";
import { showToast } from "@/shell/Toasts";
import { FIELD_LABEL, planRoster, type RosterField, type RosterPlan } from "./logic";
import { useClassCourses } from "./shared";

// ───────────────────────────── import ─────────────────────────────

interface Picked { name: string; sheets: Array<{ name: string; rows: string[][] }> }

/** Class list import: pick a file, check what will happen row by row, then add. */
export function ImportDialog({ courseId: initialCourse, onClose }: { courseId: string | null; onClose: () => void }) {
  const courses = useClassCourses();
  const [courseId, setCourseId] = useState(initialCourse ?? courses[0]?.id ?? "");
  const [file, setFile] = useState<Picked | null>(null);
  const [sheet, setSheet] = useState(0);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [busy, setBusy] = useState(false);
  const plan: RosterPlan | null = useMemo(() => (file?.sheets[sheet] ? planRoster(file.sheets[sheet].rows) : null), [file, sheet]);

  // Dry run whenever the rows or the course change: the preview shows exactly what Import will do.
  useEffect(() => {
    setReport(null);
    if (!plan || plan.error || plan.rows.length === 0) return;
    let live = true;
    studentsApi.import(courseId || null, plan.rows, true).then(
      (r) => live && setReport(r),
      (e) => live && showToast({ message: errorMessage(e) }),
    );
    return () => { live = false; };
  }, [plan, courseId]);

  const pick = async () => {
    try {
      const got = await studentsApi.openSpreadsheet();
      if (!got) return;
      const sheets = got.text !== null ? [{ name: got.name, rows: parseCSV(got.text) }] : got.sheets;
      if (sheets.length === 0) {
        showToast({ message: "That file has no rows." });
        return;
      }
      setSheet(0);
      setFile({ name: got.name, sheets });
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  const run = async () => {
    if (!plan || !report) return;
    setBusy(true);
    try {
      const done = await track(() => studentsApi.import(courseId || null, plan.rows, false));
      await useStudents.getState().load(true);
      const course = courses.find((c) => c.id === courseId);
      showToast({
        message: `Added ${done.added} ${done.added === 1 ? "student" : "students"}${done.matched ? `, matched ${done.matched} already here` : ""}${course ? ` · ${done.enrolled} enrolled in ${course.code}` : ""}.`,
      });
      onClose();
    } catch (e) {
      showToast({ message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const found = plan ? (Object.entries(plan.columns) as Array<[RosterField, number]>).filter(([, i]) => i >= 0) : [];
  const skipped = report?.rows.filter((r) => r.action === "skip").length ?? 0;

  return (
    <Dialog
      title="Import a class list"
      width={720}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={busy ? LoaderCircle : Upload} disabled={busy || !report || report.added + report.matched === 0} onClick={() => void run()}>
            {report ? `Import ${report.added + report.matched} ${report.added + report.matched === 1 ? "row" : "rows"}` : "Import"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Enrol in">
            <select className={inputCls("w-64")} value={courseId} onChange={(e) => setCourseId(e.target.value)}>
              <option value="">No course (just add the students)</option>
              {courses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
            </select>
          </Field>
          <Button icon={FileSpreadsheet} onClick={() => void pick()}>{file ? "Choose another file…" : "Choose a file…"}</Button>
          {file && <span className="pb-2 text-[13px] text-muted">{file.name}</span>}
        </div>
        {!file && (
          <p className="text-[13px] text-muted">
            CSV, Excel (.xlsx, .xls) or OpenDocument (.ods). The first line must name the columns, for example
            <em> First name, Last name, Student ID, Email</em>, or a single <em>Name</em> column. Students already in EduDesk are
            recognised by student number, then e-mail, then exact name, and are not added twice. Nothing changes until you press Import.
          </p>
        )}
        {file && file.sheets.length > 1 && (
          <Field label="Sheet">
            <select className={inputCls("w-64")} value={sheet} onChange={(e) => setSheet(Number(e.target.value))}>
              {file.sheets.map((s, i) => <option key={s.name} value={i}>{s.name} ({s.rows.length - 1} rows)</option>)}
            </select>
          </Field>
        )}
        {plan?.error && (
          <p className="flex items-start gap-2 rounded-lg bg-danger/10 px-3 py-2 text-[13px] text-danger"><AlertTriangle size={15} className="mt-0.5 shrink-0" />{plan.error}</p>
        )}
        {plan && !plan.error && (
          <>
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
              Columns read:
              {found.map(([f, i]) => <Badge key={f} tone="accent">{FIELD_LABEL[f]} ← {file!.sheets[sheet]!.rows[0]![i]}</Badge>)}
            </div>
            {!report ? (
              <p className="text-[13px] text-muted">Checking the rows…</p>
            ) : (
              <>
                <p className="text-[13px]">
                  <strong>{report.added}</strong> new, <strong>{report.matched}</strong> already in EduDesk
                  {skipped > 0 && <>, <strong className="text-warning">{skipped}</strong> skipped</>}
                  {courseId && <> · {report.enrolled} will be enrolled in the course</>}.
                </p>
                <div className="max-h-[42vh] overflow-y-auto rounded-lg border border-line">
                  <table className="w-full text-[12.5px]">
                    <thead className="sticky top-0 bg-surface text-left text-xs text-muted">
                      <tr className="border-b border-line">
                        <th className="px-3 py-1.5 font-medium">#</th>
                        <th className="px-2 py-1.5 font-medium">Name</th>
                        <th className="px-2 py-1.5 font-medium">Number</th>
                        <th className="px-3 py-1.5 font-medium">What happens</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.rows.map((r) => (
                        <tr key={r.index} className="border-b border-line last:border-0">
                          <td className="px-3 py-1.5 text-subtle">{r.index + 1}</td>
                          <td className="px-2 py-1.5">{r.name || <span className="text-subtle">—</span>}</td>
                          <td className="px-2 py-1.5 font-mono text-xs text-muted">{plan.rows[r.index]?.studentNumber || ""}</td>
                          <td className={clsx("px-3 py-1.5", r.action === "skip" && "text-warning")}>
                            {r.action === "add" ? "Add" : r.action === "match" ? "Already here" : "Skip"}
                            {r.reason && <span className="text-muted"> · {r.reason}</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}

// ───────────────────────────── export ─────────────────────────────

type ExportField = "studentNumber" | "pronouns" | "email" | "guardian" | "notes" | "supportNotes";

const EXPORT_FIELDS: Array<{ id: ExportField; label: string; sensitive?: boolean }> = [
  { id: "studentNumber", label: "Student number" },
  { id: "pronouns", label: "Pronouns" },
  { id: "email", label: "E-mail" },
  { id: "guardian", label: "Guardian and contact", sensitive: true },
  { id: "notes", label: "Notes", sensitive: true },
  { id: "supportNotes", label: "Support and accommodations", sensitive: true },
];

/** A class list as CSV. Names only unless more is ticked; sensitive fields need a deliberate tick. */
export function ExportClassListDialog({ students, courseId, onClose }: { students: Student[]; courseId: string | null; onClose: () => void }) {
  const course = useWorkspace((s) => s.courses.find((c) => c.id === courseId));
  const [fields, setFields] = useState<ExportField[]>(["studentNumber"]);
  const [busy, setBusy] = useState(false);
  const has = (f: ExportField) => fields.includes(f);
  const sensitive = EXPORT_FIELDS.filter((f) => f.sensitive && has(f.id));

  const run = async () => {
    const header = ["Last name", "First name", "Preferred name"];
    if (has("studentNumber")) header.push("Student number");
    if (has("pronouns")) header.push("Pronouns");
    if (has("email")) header.push("Email");
    if (has("guardian")) header.push("Guardian", "Guardian contact");
    if (has("notes")) header.push("Notes");
    if (has("supportNotes")) header.push("Support and accommodations");
    header.push("Status");
    const rows = [...students].sort((a, b) => sortName(a).localeCompare(sortName(b))).map((s) => {
      const r: string[] = [s.familyName, s.givenName, s.preferredName];
      if (has("studentNumber")) r.push(s.studentNumber);
      if (has("pronouns")) r.push(s.pronouns);
      if (has("email")) r.push(s.email);
      if (has("guardian")) r.push(s.guardianName, s.guardianContact);
      if (has("notes")) r.push(s.notes);
      if (has("supportNotes")) r.push(s.supportNotes);
      r.push(s.status === "left" ? `Left ${s.leftOn ?? ""}`.trim() : "Current");
      return r;
    });
    const name = `${course ? `${course.code} ` : ""}class list.csv`.replace(/[\\/:*?"<>|]+/g, "-");
    setBusy(true);
    try {
      const saved = await api.saveTextFile(name, "CSV spreadsheet", "csv", toCSV(header, rows));
      if (saved) {
        showToast({ message: `Saved “${saved}”. It holds personal data: keep it somewhere private.` });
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
      title="Export class list"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={busy ? LoaderCircle : FileDown} disabled={busy || students.length === 0} onClick={() => void run()}>Export CSV…</Button>
        </>
      }
    >
      <div className="space-y-3 text-[13px]">
        <p className="text-muted">
          {students.length} {students.length === 1 ? "student" : "students"}{course ? ` in ${course.code}` : ""}, as shown in the list. Names are always included; tick anything else the file needs.
        </p>
        <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
          {EXPORT_FIELDS.map((f) => (
            <label key={f.id} className="flex items-center gap-2">
              <input type="checkbox" checked={has(f.id)} onChange={() => setFields((x) => (has(f.id) ? x.filter((y) => y !== f.id) : [...x, f.id]))} />
              {f.label}
              {f.sensitive && <Badge tone="warning">Sensitive</Badge>}
            </label>
          ))}
        </div>
        {sensitive.length > 0 && (
          <p className="flex items-start gap-2 rounded-lg bg-warning/10 px-3 py-2 text-warning">
            <AlertTriangle size={15} className="mt-0.5 shrink-0" />
            The file will include {sensitive.map((f) => f.label.toLowerCase()).join(", ")}. Share it only with people entitled to see it.
          </p>
        )}
      </div>
    </Dialog>
  );
}

// ───────────────────────────── erase ─────────────────────────────

const MENTION_LABEL: Record<Mention["kind"], string> = { lesson: "Lesson", note: "Note", todo: "To-do", ai_suggestion: "AI suggestion" };

/**
 * Erasure for good: every record about the students, optionally also inside backups.
 * There is no Trash for students; "Mark as left" is the reversible choice.
 */
export function EraseDialog({ students, onClose, onErased }: { students: Student[]; onClose: () => void; onErased: () => void }) {
  const navigate = useUI((s) => s.navigate);
  const [alsoBackups, setAlsoBackups] = useState(true);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [mentions, setMentions] = useState<Array<{ student: Student; items: Mention[] }> | null>(null);
  const word = students.length === 1 ? studentName(students[0]!) : "ERASE";
  const ok = typed.trim().toLowerCase() === word.toLowerCase();

  useEffect(() => {
    let live = true;
    Promise.all(students.slice(0, 50).map(async (s) => ({ student: s, items: await studentsApi.mentions(s.id) }))).then(
      (all) => live && setMentions(all.filter((m) => m.items.length > 0)),
      () => live && setMentions([]),
    );
    return () => { live = false; };
  }, [students]);

  const run = async () => {
    setBusy(true);
    try {
      const ids = students.map((s) => s.id);
      const r = await track(() => studentsApi.erase(ids, alsoBackups));
      useStudents.getState().remove(ids);
      const parts = [`Erased ${r.students} ${r.students === 1 ? "student" : "students"} and ${r.records} related ${r.records === 1 ? "record" : "records"}`];
      if (alsoBackups) parts.push(`cleaned ${r.backupsCleaned} ${r.backupsCleaned === 1 ? "backup" : "backups"}`);
      showToast({ message: `${parts.join("; ")}.` });
      if (r.backupsFailed.length) {
        showToast({ message: `Could not clean ${r.backupsFailed.length} ${r.backupsFailed.length === 1 ? "backup" : "backups"} (${r.backupsFailed.join(", ")}). Delete them in Settings → Storage & backups.` });
      }
      onErased();
    } catch (e) {
      showToast({ message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={students.length === 1 ? `Erase ${studentName(students[0]!)}?` : `Erase ${students.length} students?`}
      width={560}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="danger" icon={busy ? LoaderCircle : Eraser} disabled={!ok || busy} onClick={() => void run()}>Erase for good</Button>
        </>
      }
    >
      <div className="space-y-3 text-[13px]">
        {students.length > 1 && (
          <ul className="max-h-32 overflow-y-auto rounded-lg border border-line px-3 py-2 text-muted">
            {students.map((s) => <li key={s.id}>{sortName(s)}{s.leftOn ? ` · left ${formatDate(s.leftOn)}` : ""}</li>)}
          </ul>
        )}
        <p>
          This removes {students.length === 1 ? "the student's" : "their"} details, enrolments, attendance marks, group places, participation and grades
          from this computer. It cannot be undone and they do not go to the Trash. To keep the history instead, use <strong>Mark as left</strong>.
        </p>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5" checked={alsoBackups} onChange={() => setAlsoBackups(!alsoBackups)} />
          <span>
            Also remove them from every backup on this computer
            <span className="block text-xs text-muted">Recommended. Backups stay restorable; copies you made elsewhere (USB sticks, cloud folders) are not reached.</span>
          </span>
        </label>
        {mentions === null ? (
          <p className="text-xs text-muted">Looking for the name in your lessons and notes…</p>
        ) : mentions.length > 0 ? (
          <div className="rounded-lg border border-warning/40 bg-warning/8 px-3 py-2">
            <p className="mb-1 flex items-center gap-1.5 font-medium text-warning"><AlertTriangle size={14} />Your own text still mentions {students.length === 1 ? "this name" : "some of these names"}</p>
            <p className="mb-1.5 text-xs text-muted">EduDesk never changes your writing; edit these yourself if the name should go too.</p>
            <ul className="space-y-0.5 text-xs">
              {mentions.flatMap((m) => m.items.map((it) => (
                <li key={`${m.student.id}-${it.kind}-${it.id}`} className="flex items-center gap-1.5">
                  <FileText size={12} className="text-subtle" />
                  {students.length > 1 && <span className="text-muted">{studentName(m.student)} ·</span>}
                  <span className="text-muted">{MENTION_LABEL[it.kind]}:</span>
                  {it.kind === "lesson" ? (
                    <button className="text-accent hover:underline" onClick={() => { onClose(); navigate("lessons", { lessonId: it.id }); }}>{it.title}</button>
                  ) : <span>{it.title}</span>}
                </li>
              )))}
            </ul>
          </div>
        ) : (
          <p className="flex items-center gap-1.5 text-xs text-muted"><CheckCircle2 size={13} className="text-success" />The name does not appear in your lessons, notes or to-dos.</p>
        )}
        <Field label={`Type ${students.length === 1 ? "the student's name" : "ERASE"} to confirm`}>
          <input className={inputCls()} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={word} autoFocus />
        </Field>
      </div>
    </Dialog>
  );
}
