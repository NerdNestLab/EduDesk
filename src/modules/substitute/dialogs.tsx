import { AlertTriangle, FileDown, LoaderCircle, Lock } from "lucide-react";
import { useEffect, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Button, Field, inputCls, textareaClass } from "@/components/ui";
import { addDays } from "@/core/calendar/dates";
import { api, errorMessage, isDesktop } from "@/core/data/backend";
import { track } from "@/core/data/persist";
import { useWorkspace } from "@/core/data/store";
import { defaultPaper, safeFileName, type ExportFormat, type Paper } from "@/core/export/document";
import { today } from "@/core/students/store";
import { substituteApi } from "@/core/substitute/api";
import { classesOn, defaultRoster, emptyContent, looksLikePassword, otherEventsOn, packetDocument, packetTitle } from "@/core/substitute/logic";
import { INFO_SECTIONS, type InfoSection, type Packet, type SubstituteInfo } from "@/core/substitute/types";
import { showToast } from "@/shell/Toasts";
import type { PacketDraft } from "./usePacketDraft";

/** The next school day after today (Saturday and Sunday skipped). */
export function nextSchoolDay(from = today()): string {
  let d = addDays(from, 1);
  while ([0, 6].includes(new Date(`${d}T12:00:00`).getDay())) d = addDays(d, 1);
  return d;
}

export function InfoDialog({ onClose, onSaved }: { onClose: () => void; onSaved: (info: SubstituteInfo) => void }) {
  const [info, setInfo] = useState<SubstituteInfo | null>(null);
  const [sections, setSections] = useState<InfoSection[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = async () => {
    try {
      const i = await substituteApi.info();
      setInfo(i);
      setSections(i.sections);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  useEffect(() => { void load(); }, []);

  const save = async () => {
    if (!info) return;
    setBusy(true);
    try {
      const saved = await track(() => substituteApi.saveInfo(sections, info.updatedAt));
      onSaved(saved);
      onClose();
    } catch (e) {
      showToast({ message: errorMessage(e) });
      if ((e as { code?: string })?.code === "conflict") await load();
    } finally {
      setBusy(false);
    }
  };
  const passwordy = sections.filter((s) => looksLikePassword(s.text));

  return (
    <Dialog title="School information for substitutes" onClose={onClose} width={680}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy || !info} onClick={() => void save()}>Save</Button></>}>
      <p className="mb-3 text-[13px] text-muted">Written once and used in every packet; you choose which parts each packet includes. Write roles and room numbers, not private phone numbers or passwords.</p>
      {error && <p className="mb-2 text-xs text-danger">{error}</p>}
      <div className="max-h-[60vh] space-y-3 overflow-y-auto pr-1">
        {INFO_SECTIONS.map((s) => (
          <Field key={s.key} label={s.title} hint={s.hint}>
            <textarea className={textareaClass} rows={3} maxLength={20000}
              value={sections.find((x) => x.key === s.key)?.text ?? ""}
              onChange={(e) => setSections((cur) => cur.map((x) => (x.key === s.key ? { ...x, text: e.target.value } : x)))} />
          </Field>
        ))}
      </div>
      {passwordy.length > 0 && (
        <p className="mt-3 flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/8 px-3 py-2 text-[12px] text-fg">
          <AlertTriangle size={14} className="mt-0.5 shrink-0 text-warning" />
          “{passwordy.map((s) => INFO_SECTIONS.find((x) => x.key === s.key)?.title).join("”, “")}” looks like it holds a password. A printed packet can be lost or copied; ask the office for a substitute sign-in instead.
        </p>
      )}
    </Dialog>
  );
}

export function NewPacketDialog({ info, onClose, onCreated }: { info: SubstituteInfo | null; onClose: () => void; onCreated: (p: Packet) => void }) {
  const ws = useWorkspace();
  const [date, setDate] = useState(nextSchoolDay());
  const [busy, setBusy] = useState(false);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date);
  const classes = valid ? classesOn(date, ws) : [];

  const create = async () => {
    setBusy(true);
    try {
      const content = {
        ...emptyContent(),
        classes,
        alsoToday: otherEventsOn(date, ws),
        // Sections the teacher has written; all of them before anything is written.
        infoKeys: info && info.sections.some((s) => s.text.trim()) ? info.sections.filter((s) => s.text.trim()).map((s) => s.key) : emptyContent().infoKeys,
      };
      const p = await track(() => substituteApi.create({ title: packetTitle(date), date, content, roster: defaultRoster() }));
      onCreated(p);
    } catch (e) {
      showToast({ message: errorMessage(e) });
      setBusy(false);
    }
  };

  return (
    <Dialog title="New substitute packet" onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy || !valid} onClick={() => void create()}>Create</Button></>}>
      <Field label="The day you are away">
        <input type="date" className={inputCls("w-48")} value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <p className="mt-3 text-[13px] text-fg">
        {!valid ? "Choose a date." : classes.length === 0
          ? "The calendar has no classes or dated lessons that day. You can add classes by hand."
          : `${classes.length} class${classes.length === 1 ? "" : "es"} from your calendar: ${classes.map((c) => [c.start, c.title].filter(Boolean).join(" ")).join("; ")}.`}
      </p>
      <p className="mt-2 text-[12px] text-muted">The packet holds no student names. Class lists are added only if you ask for them when exporting.</p>
    </Dialog>
  );
}

export function CopyDialog({ packet, onClose, onCopied }: { packet: { id: string; date: string; title: string }; onClose: () => void; onCopied: (p: Packet) => void }) {
  const [date, setDate] = useState(addDays(packet.date, 7));
  const [busy, setBusy] = useState(false);
  const copy = async () => {
    setBusy(true);
    try {
      onCopied(await track(() => substituteApi.duplicate(packet.id, date)));
    } catch (e) {
      showToast({ message: errorMessage(e) });
      setBusy(false);
    }
  };
  return (
    <Dialog title={`Copy “${packet.title}”`} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy || !/^\d{4}-\d{2}-\d{2}$/.test(date)} onClick={() => void copy()}>Copy</Button></>}>
      <Field label="For the day">
        <input type="date" className={inputCls("w-48")} value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <p className="mt-3 text-[12px] text-muted">The copy keeps your message, instructions and choices. Use “Update from the calendar” in it to get that day's classes; instructions for the same weekly class carry over.</p>
    </Dialog>
  );
}

export function ExportPacketDialog({ draft, info, locked, onClose }: { draft: PacketDraft; info: InfoSection[]; locked: boolean; onClose: () => void }) {
  const ws = useWorkspace();
  const [format, setFormat] = useState<ExportFormat>("pdf");
  const [paper, setPaper] = useState<Paper>(defaultPaper());
  const wantsLists = draft.roster.courses.length > 0;
  const [lists, setLists] = useState(wantsLists && !locked);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    try {
      const doc = packetDocument(draft, { info, lessons: ws.lessons, courses: ws.courses, resources: ws.resources }, paper);
      const roster = lists ? draft.roster : { ...draft.roster, courses: [] };
      const saved = await substituteApi.exportPacket(doc, roster, format, safeFileName(draft.title, format));
      if (saved) {
        onClose();
        showToast({ message: `Saved ${saved.name}.`, action: { label: "Open", run: () => void api.openExported(saved.path).catch((e) => showToast({ message: errorMessage(e) })) } });
      }
    } catch (e) {
      showToast({ message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };
  const included = draft.content.classes.filter((c) => c.include).length;
  const listCourses = draft.roster.courses.map((id) => ws.courses.find((c) => c.id === id)).filter(Boolean).map((c) => c!.code || c!.name);

  return (
    <Dialog title="Export the packet" onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" icon={busy ? LoaderCircle : FileDown} disabled={busy || !isDesktop} onClick={() => void run()}>{busy ? "Saving…" : "Save"}</Button></>}>
      <div className="flex flex-wrap gap-3">
        <Field label="Format">
          <select className={inputCls("w-40")} value={format} onChange={(e) => setFormat(e.target.value as ExportFormat)}>
            <option value="pdf">PDF</option>
            <option value="docx">Word (.docx)</option>
          </select>
        </Field>
        <Field label="Paper">
          <select className={inputCls("w-40")} value={paper} onChange={(e) => setPaper(e.target.value as Paper)}>
            <option value="a4">A4</option>
            <option value="us-letter">US Letter</option>
          </select>
        </Field>
      </div>
      <ul className="mt-3 list-disc space-y-1 pl-5 text-[13px] text-fg">
        <li>{included} class{included === 1 ? "" : "es"}{draft.content.fullLessons ? " with their lesson plans" : ""}; student names in your text are replaced by “[student]”.</li>
        {wantsLists ? (
          <li>
            <label className="inline-flex items-center gap-2">
              <input type="checkbox" checked={lists} disabled={locked} onChange={(e) => setLists(e.target.checked)} />
              Class lists for {listCourses.join(", ")}
              {draft.roster.support ? ", with support notes" : ""}
            </label>
          </li>
        ) : <li>No class lists (choose them under “Class lists”).</li>}
      </ul>
      {locked && wantsLists && (
        <p className="mt-2 flex items-center gap-2 text-[12px] text-muted"><Lock size={13} />EduDesk is locked, so the class lists cannot be read. Unlock it to include them.</p>
      )}
      {lists && draft.roster.support && (
        <p className="mt-2 flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/8 px-3 py-2 text-[12px] text-fg">
          <AlertTriangle size={14} className="mt-0.5 shrink-0 text-warning" />
          Support notes are confidential. Print only what the substitute needs and ask for the pages back.
        </p>
      )}
      {!isDesktop && <p className="mt-2 text-[12px] text-subtle">Exporting works in the desktop app.</p>}
    </Dialog>
  );
}

