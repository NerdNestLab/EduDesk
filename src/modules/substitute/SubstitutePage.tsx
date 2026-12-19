import clsx from "clsx";
import { AlertTriangle, BookOpenCheck, CalendarSync, Copy, FileDown, LoaderCircle, Lock, Plus, School, Trash2, UserRoundCheck, Users, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Button, Card, EmptyState, Field, inputCls, PageHeader, textareaClass, Toggle } from "@/components/ui";
import { lessonDay } from "@/core/calendar/agenda";
import { api, errorMessage, isDesktop } from "@/core/data/backend";
import { track } from "@/core/data/persist";
import { useWorkspace } from "@/core/data/store";
import { useStudents } from "@/core/students/store";
import { previewTrashPacket, substituteApi } from "@/core/substitute/api";
import { classesOn, manualClass, otherEventsOn, packetCourses, packetDay, packetWarnings, refreshClasses } from "@/core/substitute/logic";
import { INFO_SECTIONS, NAME_STYLES, type NameStyle, type PacketClass, type PacketMeta, type RosterInfo, type SubstituteInfo } from "@/core/substitute/types";
import { useUI } from "@/core/state/ui";
import { showToast } from "@/shell/Toasts";
import { CopyDialog, ExportPacketDialog, InfoDialog, NewPacketDialog } from "./dialogs";
import { usePacketDraft, type PacketDraft } from "./usePacketDraft";

export function SubstitutePage() {
  const params = useUI((s) => s.route.params);
  const navigate = useUI((s) => s.navigate);
  const [list, setList] = useState<PacketMeta[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<SubstituteInfo | null>(null);
  const [editingInfo, setEditingInfo] = useState(false);
  const [creating, setCreating] = useState(false);
  const openId = params?.packetId ?? null;

  const reload = useCallback(async () => {
    try {
      const l = await substituteApi.list();
      setList(l);
      setError(null);
      return l;
    } catch (e) {
      setError(errorMessage(e));
      return null;
    }
  }, []);
  useEffect(() => {
    void reload();
    substituteApi.info().then(setInfo, (e) => setError(errorMessage(e)));
  }, [reload]);
  const open = (id: string | null) => navigate("substitute", id ? { packetId: id } : {});

  const addSample = async () => {
    try {
      const n = await track(() => substituteApi.addSamples());
      const l = await reload();
      if (!n) showToast({ message: "There is no sample course with dated lessons, or the sample packet is already there." });
      else {
        const s = l?.find((p) => p.isSample);
        showToast({ message: "Added a sample packet for a day of the sample course." });
        if (s) open(s.id);
      }
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  const infoFilled = info?.sections.filter((s) => s.text.trim()).length ?? 0;

  return (
    <div className="mx-auto max-w-[1280px] px-6 py-6">
      <PageHeader
        eyebrow="Module · preview"
        title="Substitute Teacher Mode"
        subtitle="A day's plan for whoever covers your classes. The classes come from your calendar; you add what they need to know. Student names are added only if you ask for class lists."
        actions={<>
          <Button icon={School} onClick={() => setEditingInfo(true)}>School information</Button>
          <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>New packet</Button>
        </>}
      />
      <div className="grid gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          <Card title="Packets" icon={UserRoundCheck}>
            <ul className="space-y-1">
              {(list ?? []).map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => open(p.id)}
                    className={clsx("w-full rounded-lg px-2 py-1.5 text-left transition-colors", openId === p.id ? "bg-accent-soft text-accent" : "text-fg hover:bg-hover")}>
                    <div className="truncate text-[13px] font-medium">{packetDay(p.date)}</div>
                    <div className="flex items-center gap-2 text-[11px] text-muted">
                      <span className="min-w-0 flex-1 truncate">{p.title}</span>
                      <span>{p.classes} class{p.classes === 1 ? "" : "es"}</span>
                      {p.isSample && <Badge>Sample</Badge>}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
            {error && <p className="mt-2 text-xs text-danger">{error}</p>}
            {list && list.length === 0 && <p className="px-2 text-xs text-muted">No packets yet.</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" variant="primary" icon={Plus} onClick={() => setCreating(true)}>New packet</Button>
              {list && !list.some((p) => p.isSample) && <Button size="sm" variant="ghost" icon={BookOpenCheck} onClick={() => void addSample()}>Add sample</Button>}
            </div>
          </Card>
          <Card title="School information" icon={School}>
            <p className="text-[12px] text-muted">
              {infoFilled === 0 ? "Not written yet. Routines, emergencies and who to ask, written once for every packet." : `${infoFilled} of ${INFO_SECTIONS.length} sections written.`}
            </p>
            <Button size="sm" className="mt-2" onClick={() => setEditingInfo(true)}>{infoFilled ? "Edit" : "Write it"}</Button>
          </Card>
        </div>
        <div className="min-w-0">
          {openId ? (
            <PacketEditor key={openId} id={openId} info={info} onChanged={() => void reload()} onEditInfo={() => setEditingInfo(true)}
              onGone={() => { open(null); void reload(); }} onOpen={(id) => { void reload(); open(id); }} />
          ) : (
            <EmptyState icon={UserRoundCheck} title={list?.length ? "Choose a packet" : "Plan for a day you are away"}
              action={<Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>New packet</Button>}>
              Pick the day: its classes and the lessons planned for them come from your calendar. Add instructions, then print or save it as PDF or Word.
            </EmptyState>
          )}
        </div>
      </div>
      {editingInfo && <InfoDialog onClose={() => setEditingInfo(false)} onSaved={setInfo} />}
      {creating && <NewPacketDialog info={info} onClose={() => setCreating(false)} onCreated={(p) => { setCreating(false); void reload(); open(p.id); }} />}
    </div>
  );
}

function PacketEditor({ id, info, onChanged, onGone, onOpen, onEditInfo }: {
  id: string; info: SubstituteInfo | null; onChanged: () => void; onGone: () => void; onOpen: (id: string) => void; onEditInfo: () => void;
}) {
  const ws = useWorkspace();
  const d = usePacketDraft(id, onChanged);
  const [exporting, setExporting] = useState(false);
  const [copying, setCopying] = useState(false);

  if (d.error && !d.saved) return <EmptyState icon={AlertTriangle} title="This packet could not be opened">{d.error}</EmptyState>;
  if (!d.saved || !d.draft) return <div className="flex items-center gap-2 p-6 text-[13px] text-muted"><LoaderCircle size={15} className="animate-spin" />Opening…</div>;
  const draft = d.draft;
  const p = d.saved;
  const setContent = (fn: (c: PacketDraft["content"]) => PacketDraft["content"]) => d.update((x) => ({ ...x, content: fn(x.content) }));
  const setClass = (key: string, patch: Partial<PacketClass>) =>
    setContent((c) => ({ ...c, classes: c.classes.map((x) => (x.key === key ? { ...x, ...patch } : x)) }));

  const refresh = () => {
    const r = refreshClasses(draft.content.classes, classesOn(draft.date, ws));
    setContent((c) => ({ ...c, classes: r.classes }));
    showToast({
      message: r.added || r.removed
        ? `Classes updated: ${r.added} added, ${r.removed} removed. Classes you wrote instructions for are kept.`
        : "The classes already match the calendar.",
    });
  };

  const trash = async () => {
    try {
      await d.flush();
      if (isDesktop) await track(() => api.trash("substitute_packet", p.id));
      else previewTrashPacket(p.id, true);
      onGone();
      showToast({
        message: `Moved "${p.title}" to the Trash.`,
        action: {
          label: "Undo",
          run: () => {
            void (async () => {
              if (isDesktop) await track(() => api.trashRestore("substitute_packet", p.id));
              else previewTrashPacket(p.id, false);
              onOpen(p.id);
            })().catch((e) => showToast({ message: errorMessage(e) }));
          },
        },
      });
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  const warnings = packetWarnings(draft.content, info?.sections ?? []);
  const titleMissing = !draft.title.trim();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="min-w-0 flex-1 truncate text-[17px] font-semibold text-fg">{packetDay(draft.date)}</h2>
        <span className="text-[11px] text-subtle" aria-live="polite">{d.status === "saving" ? "Saving…" : d.status === "dirty" ? (titleMissing ? "Needs a title" : "Changed") : d.status === "error" ? "Not saved" : "Saved"}</span>
        <Button size="sm" variant="primary" icon={FileDown} onClick={() => { void d.flush(); setExporting(true); }}>Export</Button>
        <Button size="sm" icon={Copy} onClick={() => { void d.flush(); setCopying(true); }}>Copy for another day</Button>
        <Button size="sm" variant="ghost" icon={Trash2} onClick={() => void trash()}>Move to Trash</Button>
      </div>
      {d.error && <p className="text-xs text-danger">{d.error}</p>}
      <div className="flex flex-wrap gap-3">
        <Field label="Title">
          <input className={inputCls("w-96")} value={draft.title} maxLength={200} onChange={(e) => d.update((x) => ({ ...x, title: e.target.value }))} />
        </Field>
        <Field label="Date">
          <input type="date" className={inputCls("w-44")} value={draft.date} onChange={(e) => e.target.value && d.update((x) => ({ ...x, date: e.target.value }))} />
        </Field>
      </div>
      {warnings.length > 0 && (
        <ul className="space-y-1 rounded-lg border border-warning/40 bg-warning/8 px-3 py-2 text-[12px] text-fg">
          {warnings.map((w) => <li key={w} className="flex items-start gap-2"><AlertTriangle size={13} className="mt-0.5 shrink-0 text-warning" />{w}</li>)}
        </ul>
      )}

      <Card title="Classes" icon={CalendarSync}
        actions={<>
          <Button size="sm" variant="ghost" icon={CalendarSync} onClick={refresh}>Update from the calendar</Button>
          <Button size="sm" variant="ghost" icon={Plus} onClick={() => setContent((c) => ({ ...c, classes: [...c.classes, manualClass()] }))}>Add a class</Button>
        </>}>
        {draft.content.classes.length === 0 && <p className="text-[13px] text-muted">No classes. Update from the calendar, or add one by hand.</p>}
        <div className="space-y-3">
          {draft.content.classes.map((c) => <ClassRow key={c.key} c={c} date={draft.date} onChange={(patch) => setClass(c.key, patch)}
            onRemove={() => setContent((x) => ({ ...x, classes: x.classes.filter((y) => y.key !== c.key) }))} />)}
        </div>
        <label className="mt-3 flex items-center gap-2 text-[13px] text-fg">
          <Toggle label="Print the full lesson plans" checked={draft.content.fullLessons} onChange={(v) => setContent((c) => ({ ...c, fullLessons: v }))} />
          Print the full lesson plans (objectives, timeline, sections; never your reflection)
        </label>
      </Card>

      <Card title="For the substitute">
        <div className="space-y-3">
          <Field label="A note from you">
            <textarea className={textareaClass} rows={3} maxLength={20000} value={draft.content.message} placeholder="Thank you for covering my classes…"
              onChange={(e) => setContent((c) => ({ ...c, message: e.target.value }))} />
          </Field>
          <Field label="Also today" hint="Duties, meetings, anything else on the day. One per line.">
            <textarea className={textareaClass} rows={2} maxLength={20000} value={draft.content.alsoToday}
              onChange={(e) => setContent((c) => ({ ...c, alsoToday: e.target.value }))} />
          </Field>
          {!draft.content.alsoToday.trim() && otherEventsOn(draft.date, ws) && (
            <Button size="sm" variant="ghost" icon={CalendarSync} onClick={() => setContent((c) => ({ ...c, alsoToday: otherEventsOn(draft.date, ws) }))}>Fill from the calendar</Button>
          )}
          <Field label="If there is time left">
            <textarea className={textareaClass} rows={2} maxLength={20000} value={draft.content.spareTime}
              onChange={(e) => setContent((c) => ({ ...c, spareTime: e.target.value }))} />
          </Field>
        </div>
      </Card>

      <Card title="School information to include" icon={School} actions={<Button size="sm" variant="ghost" onClick={onEditInfo}>Edit</Button>}>
        <div className="grid gap-1.5 sm:grid-cols-2">
          {INFO_SECTIONS.map((s) => {
            const empty = !info?.sections.find((x) => x.key === s.key)?.text.trim();
            return (
              <label key={s.key} className="flex items-center gap-2 text-[13px] text-fg">
                <input type="checkbox" checked={draft.content.infoKeys.includes(s.key)}
                  onChange={(e) => setContent((c) => ({ ...c, infoKeys: e.target.checked ? [...c.infoKeys, s.key] : c.infoKeys.filter((k) => k !== s.key) }))} />
                <span className={clsx(empty && "text-muted")}>{s.title}</span>
                {empty && <span className="text-[11px] text-subtle">(not written)</span>}
              </label>
            );
          })}
        </div>
      </Card>

      <ClassLists draft={draft} onChange={(roster) => d.update((x) => ({ ...x, roster }))} />

      {exporting && <ExportPacketDialog draft={draft} info={info?.sections ?? []} locked={useStudents.getState().lock.locked} onClose={() => setExporting(false)} />}
      {copying && <CopyDialog packet={{ id: p.id, date: draft.date, title: draft.title }} onClose={() => setCopying(false)} onCopied={(copy) => { setCopying(false); onOpen(copy.id); }} />}
    </div>
  );
}

function ClassRow({ c, date, onChange, onRemove }: { c: PacketClass; date: string; onChange: (p: Partial<PacketClass>) => void; onRemove: () => void }) {
  const courses = useWorkspace((s) => s.courses);
  const lessons = useWorkspace((s) => s.lessons);
  const courseLessons = useMemo(
    () => (c.courseId ? lessons.filter((l) => l.courseId === c.courseId) : [])
      .sort((a, b) => Math.abs(Date.parse(a.date ?? "1970") - Date.parse(date)) - Math.abs(Date.parse(b.date ?? "1970") - Date.parse(date))),
    [lessons, c.courseId, date],
  );
  const manual = c.key.startsWith("manual:");
  return (
    <div className={clsx("rounded-lg border border-line p-3", !c.include && "opacity-60")}>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex items-center gap-2 pb-2 text-[13px] text-fg">
          <input type="checkbox" checked={c.include} onChange={(e) => onChange({ include: e.target.checked })} aria-label="Include this class" />
        </label>
        <Field label="From">
          <input type="time" className={inputCls("w-28")} value={c.start ?? ""} onChange={(e) => onChange({ start: e.target.value || null })} />
        </Field>
        <Field label="To">
          <input type="time" className={inputCls("w-28")} value={c.end ?? ""} onChange={(e) => onChange({ end: e.target.value || null })} />
        </Field>
        <Field label="Class">
          <input className={inputCls("w-72")} value={c.title} maxLength={500} placeholder="e.g. Homeroom" onChange={(e) => onChange({ title: e.target.value })} />
        </Field>
        <Field label="Room">
          <input className={inputCls("w-28")} value={c.location} maxLength={500} onChange={(e) => onChange({ location: e.target.value })} />
        </Field>
        {manual && (
          <button type="button" onClick={onRemove} aria-label="Remove this class" className="mb-1.5 rounded p-1 text-muted hover:bg-hover hover:text-fg"><X size={15} /></button>
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <Field label="Course">
          <select className={inputCls("w-60")} value={c.courseId ?? ""} onChange={(e) => onChange({ courseId: e.target.value || null, lessonId: null })}>
            <option value="">No course</option>
            {courses.filter((x) => !x.isMaster).map((x) => <option key={x.id} value={x.id}>{[x.code, x.name].filter(Boolean).join(" · ")}</option>)}
          </select>
        </Field>
        <Field label="Lesson plan">
          <select className={inputCls("w-80")} value={c.lessonId ?? ""} disabled={!c.courseId} onChange={(e) => onChange({ lessonId: e.target.value || null })}>
            <option value="">No lesson plan</option>
            {courseLessons.map((l) => <option key={l.id} value={l.id}>{l.title || "Untitled lesson"}{l.date ? ` · ${lessonDay(l)}` : ""}</option>)}
          </select>
        </Field>
      </div>
      <div className="mt-2">
        <Field label="Instructions">
          <textarea className={textareaClass} rows={3} maxLength={20000} value={c.instructions} placeholder="What to do, where the materials are, what to collect."
            onChange={(e) => onChange({ instructions: e.target.value })} />
        </Field>
      </div>
    </div>
  );
}

function ClassLists({ draft, onChange }: { draft: PacketDraft; onChange: (r: PacketDraft["roster"]) => void }) {
  const courses = useWorkspace((s) => s.courses);
  const lock = useStudents((s) => s.lock);
  const refreshLock = useStudents((s) => s.refreshLock);
  const [counts, setCounts] = useState<RosterInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const r = draft.roster;
  const offered = useMemo(() => [...new Set([...packetCourses(draft.content), ...r.courses])], [draft.content, r.courses]);
  const key = offered.join(",");

  useEffect(() => { void refreshLock().catch(() => undefined); }, [refreshLock]);
  useEffect(() => {
    if (!isDesktop || lock.locked || !offered.length) {
      setCounts(null);
      return;
    }
    substituteApi.rosterInfo(offered).then((c) => { setCounts(c); setError(null); }, (e) => setError(errorMessage(e)));
  }, [key, lock.locked]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (patch: Partial<PacketDraft["roster"]>) => onChange({ ...r, ...patch });
  const groupSets = [...new Set((counts ?? []).filter((c) => r.courses.includes(c.courseId)).flatMap((c) => c.groupSets))];
  const name = (id: string) => {
    const c = courses.find((x) => x.id === id);
    return c ? [c.code, c.name].filter(Boolean).join(" · ") : "A removed course";
  };

  return (
    <Card title="Class lists" icon={Users}>
      <p className="mb-3 text-[12px] text-muted">
        Optional. Read from your student records when you export and printed at the end of the packet; the packet itself stores no names. Student numbers, e-mails and guardian details are never included.
      </p>
      {!isDesktop ? (
        <p className="text-[13px] text-muted">Student records live only in the desktop app.</p>
      ) : lock.locked ? (
        <p className="flex items-center gap-2 text-[13px] text-muted"><Lock size={14} />EduDesk is locked. Unlock it to choose class lists.</p>
      ) : offered.length === 0 ? (
        <p className="text-[13px] text-muted">None of the included classes belongs to a course.</p>
      ) : (
        <div className="space-y-3">
          <div className="space-y-1.5">
            {offered.map((id) => {
              const n = counts?.find((c) => c.courseId === id);
              return (
                <label key={id} className="flex items-center gap-2 text-[13px] text-fg">
                  <input type="checkbox" checked={r.courses.includes(id)}
                    onChange={(e) => {
                      const next = e.target.checked ? [...r.courses, id] : r.courses.filter((x) => x !== id);
                      set({ courses: next, ...(next.length ? {} : { groupSet: null }) });
                    }} />
                  {name(id)}
                  {n && <span className="text-[11px] text-subtle">{n.students} student{n.students === 1 ? "" : "s"}</span>}
                </label>
              );
            })}
          </div>
          {error && <p className="text-xs text-danger">{error}</p>}
          {r.courses.length > 0 && (
            <>
              <div className="flex flex-wrap gap-3">
                <Field label="Names">
                  <select className={inputCls("w-72")} value={r.names} onChange={(e) => set({ names: e.target.value as NameStyle })}>
                    {NAME_STYLES.map((s) => <option key={s.id} value={s.id}>{s.label} ({s.example})</option>)}
                  </select>
                </Field>
                <Field label="Groups">
                  <select className={inputCls("w-56")} value={r.groupSet ?? ""} onChange={(e) => set({ groupSet: e.target.value || null })}>
                    <option value="">No groups</option>
                    {groupSets.map((g) => <option key={g} value={g}>{g || "Groups"}</option>)}
                  </select>
                </Field>
              </div>
              <div className="flex flex-wrap gap-x-6 gap-y-2 text-[13px] text-fg">
                <label className="flex items-center gap-2"><Toggle label="Pronouns" checked={r.pronouns} onChange={(v) => set({ pronouns: v })} />Pronouns</label>
                <label className="flex items-center gap-2"><Toggle label="Attendance sheet" checked={r.register} onChange={(v) => set({ register: v })} />A blank attendance sheet</label>
                <label className="flex items-center gap-2"><Toggle label="Support notes" checked={r.support} onChange={(v) => set({ support: v })} />Support notes</label>
              </div>
              {r.support && (
                <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/8 px-3 py-2 text-[12px] text-fg">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0 text-warning" />
                  Support notes are confidential. Include them only when the substitute needs them to teach safely (for example, allergies or agreed accommodations).
                  {counts && ` ${counts.filter((c) => r.courses.includes(c.courseId)).reduce((n, c) => n + c.withSupportNotes, 0)} students in the chosen classes have one.`}
                </p>
              )}
            </>
          )}
        </div>
      )}
    </Card>
  );
}
