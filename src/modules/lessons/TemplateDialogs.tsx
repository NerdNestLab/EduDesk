import clsx from "clsx";
import { ArrowDown, ArrowUp, Copy, LayoutTemplate, Pencil, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Button, Field, IconButton, inputClass, inputCls, textareaClass } from "@/components/ui";
import { newId } from "@/core/data/ids";
import { LESSON_TEMPLATES, templateComponents } from "@/core/data/lessonTemplates";
import { useWorkspace } from "@/core/data/store";
import type { ComponentKind, LessonComponent, LessonSections, LessonTemplate } from "@/core/data/types";
import { SECTION_TITLES } from "@/core/export/document";
import { showToast } from "@/shell/Toasts";
import { KIND_META } from "./kinds";

/** The minutes the editor shows parts in; shares are what is stored. */
const EDIT_MINUTES = 60;

/** A new (unsaved) template with the timeline's parts and proportions. */
export function templateFromTimeline(components: LessonComponent[]): LessonTemplate {
  const total = components.reduce((a, c) => a + Math.max(c.minutes, 0), 0) || components.length;
  return {
    id: newId("tpl"),
    name: "",
    description: "",
    parts: components.map((c) => ({ kind: c.kind, title: c.title, share: (Math.max(c.minutes, 0) || total / components.length) / total })),
    sections: {},
    objectives: [],
    position: 0,
    updatedAt: "",
  };
}

function blankTemplate(): LessonTemplate {
  return {
    id: newId("tpl"), name: "", description: "",
    parts: [
      { kind: "intro", title: "Warm-up", share: 0.15 },
      { kind: "activity", title: "Main activity", share: 0.7 },
      { kind: "assessment", title: "Exit ticket", share: 0.15 },
    ],
    sections: {}, objectives: [], position: 0, updatedAt: "",
  };
}

function TimelineBar({ parts, minutes }: { parts: LessonComponent[]; minutes: number }) {
  return (
    <div className="flex h-8 overflow-hidden rounded-lg">
      {parts.map((c) => (
        <div key={c.id} className="border-r-2 border-surface last:border-r-0" title={`${c.title} · ${c.minutes} min`}
          style={{ width: `${(c.minutes / Math.max(minutes, 1)) * 100}%`, background: KIND_META[c.kind].color }} />
      ))}
    </div>
  );
}

/** Choose a template for a lesson; also where teachers create, copy, edit and remove their own. */
export function TemplatePicker({ duration, hasParts, onClose, onPick }: {
  duration: number; hasParts: boolean; onClose: () => void; onPick: (t: LessonTemplate) => void;
}) {
  const own = useWorkspace((s) => s.templates);
  const deleteTemplate = useWorkspace((s) => s.deleteTemplate);
  const all = useMemo(() => [...own, ...LESSON_TEMPLATES], [own]);
  const [chosenId, setChosenId] = useState<string>(all[0]!.id);
  const [editing, setEditing] = useState<{ t: LessonTemplate; isNew: boolean } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const chosen = all.find((t) => t.id === chosenId) ?? all[0]!;
  const preview = templateComponents(chosen, duration);
  const starters = SECTION_TITLES.filter((s) => chosen.sections[s.key]?.trim());

  const group = (label: string, list: LessonTemplate[]) => list.length > 0 && (
    <>
      <li className="px-3 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-subtle">{label}</li>
      {list.map((t) => (
        <li key={t.id}>
          <button
            role="option"
            aria-selected={t.id === chosen.id}
            onClick={() => { setChosenId(t.id); setConfirmDelete(false); }}
            className={clsx("w-full rounded-lg px-3 py-2 text-left text-[13px]", t.id === chosen.id ? "bg-accent-soft font-medium text-fg" : "text-muted hover:bg-hover")}
          >
            {t.name}
          </button>
        </li>
      ))}
    </>
  );

  return (
    <>
      <Dialog
        title="Start from a lesson template"
        onClose={onClose}
        width={680}
        footer={
          <>
            <Button variant="ghost" icon={Plus} className="mr-auto" onClick={() => setEditing({ t: blankTemplate(), isNew: true })}>New template</Button>
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button variant="primary" icon={LayoutTemplate} onClick={() => onPick(chosen)}>
              {hasParts ? "Replace timeline" : "Use template"}
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[220px_1fr]">
          <ul className="max-h-[52vh] space-y-0.5 overflow-y-auto" role="listbox" aria-label="Templates">
            {group("Your templates", own)}
            {group("Built in", LESSON_TEMPLATES)}
          </ul>
          <div className="min-w-0">
            <div className="mb-2 flex items-start gap-2">
              <p className="flex-1 text-[13px] text-muted">{chosen.description || "No description."}</p>
              {!chosen.builtIn && (
                <IconButton icon={Pencil} label="Edit template" className="h-7 w-7" onClick={() => setEditing({ t: chosen, isNew: false })} />
              )}
              <IconButton icon={Copy} label={chosen.builtIn ? "Copy to make your own version" : "Duplicate template"} className="h-7 w-7"
                onClick={() => setEditing({
                  t: { ...chosen, id: newId("tpl"), name: `${chosen.name} (copy)`, builtIn: undefined, position: own.length },
                  isNew: true,
                })} />
              {!chosen.builtIn && (
                <IconButton icon={Trash2} label="Delete template" className="h-7 w-7 hover:text-danger" onClick={() => setConfirmDelete(true)} />
              )}
            </div>
            {confirmDelete && (
              <div className="mb-3 flex items-center gap-2 rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-[12px]">
                <span className="flex-1">Delete “{chosen.name}”? Lessons already made from it keep their timeline and text.</span>
                <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>Keep</Button>
                <Button size="sm" variant="danger" onClick={() => {
                  deleteTemplate(chosen.id);
                  setConfirmDelete(false);
                  setChosenId(LESSON_TEMPLATES[0]!.id);
                  showToast({ message: `Deleted the template “${chosen.name}”.` });
                }}>Delete</Button>
              </div>
            )}
            <div className="mb-3"><TimelineBar parts={preview} minutes={duration} /></div>
            <ol className="space-y-1 text-[13px]">
              {preview.map((c) => (
                <li key={c.id} className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: KIND_META[c.kind].color }} />
                  <span className="text-fg">{c.title}</span>
                  <span className="ml-auto tabular-nums text-subtle">{c.minutes} min</span>
                </li>
              ))}
            </ol>
            {(starters.length > 0 || chosen.objectives.length > 0) && (
              <p className="mt-3 text-[12px] text-muted">
                Also adds starter text for {[...starters.map((s) => s.title.toLowerCase()), ...(chosen.objectives.length ? [`${chosen.objectives.length} objective${chosen.objectives.length === 1 ? "" : "s"}`] : [])].join(", ")}
                {" "}where this lesson has none yet.
              </p>
            )}
            <p className="mt-3 text-[12px] text-subtle">
              Fitted to this lesson's {duration} minutes.
              {hasParts ? " Your current timeline parts will be replaced; text you have written is never overwritten. Undo (Ctrl Z) brings the old timeline back." : ""}
            </p>
          </div>
        </div>
      </Dialog>
      {editing && (
        <TemplateEditor
          initial={editing.t}
          isNew={editing.isNew}
          onClose={() => setEditing(null)}
          onSaved={(t) => setChosenId(t.id)}
        />
      )}
    </>
  );
}

interface EditPart { id: string; kind: ComponentKind; title: string; minutes: number }

/** Create or edit one of the teacher's templates. Parts are edited in minutes of a 60-minute class. */
export function TemplateEditor({ initial, isNew, onClose, onSaved }: {
  initial: LessonTemplate; isNew: boolean; onClose: () => void; onSaved?: (t: LessonTemplate) => void;
}) {
  const saveTemplate = useWorkspace((s) => s.saveTemplate);
  const count = useWorkspace((s) => s.templates.length);
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [parts, setParts] = useState<EditPart[]>(() =>
    templateComponents(initial, EDIT_MINUTES).map((c) => ({ id: c.id, kind: c.kind, title: c.title, minutes: c.minutes })),
  );
  const [sections, setSections] = useState<Partial<LessonSections>>(initial.sections);
  const [objectives, setObjectives] = useState<string[]>(initial.objectives);
  const [showStarters, setShowStarters] = useState(Object.values(initial.sections).some((v) => v?.trim()) || initial.objectives.length > 0);
  const total = parts.reduce((a, p) => a + p.minutes, 0);
  const valid = name.trim().length > 0 && parts.length > 0 && parts.every((p) => p.minutes > 0);

  const patch = (id: string, p: Partial<EditPart>) => setParts((list) => list.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const move = (i: number, dir: -1 | 1) => setParts((list) => {
    const j = i + dir;
    if (j < 0 || j >= list.length) return list;
    const next = [...list];
    [next[i], next[j]] = [next[j]!, next[i]!];
    return next;
  });

  const save = () => {
    if (!valid) return;
    const t: LessonTemplate = {
      ...initial,
      builtIn: undefined,
      name: name.trim(),
      description: description.trim(),
      parts: parts.map((p) => ({ kind: p.kind, title: p.title.trim() || KIND_META[p.kind].label, share: p.minutes / total })),
      sections: Object.fromEntries(Object.entries(sections).filter(([, v]) => v?.trim())),
      objectives: objectives.map((o) => o.trim()).filter(Boolean),
      position: isNew ? count : initial.position,
    };
    saveTemplate(t);
    onSaved?.(t);
    showToast({ message: isNew ? `Saved the template “${t.name}”.` : `Updated the template “${t.name}”.` });
    onClose();
  };

  return (
    <Dialog
      title={isNew ? "New lesson template" : "Edit lesson template"}
      onClose={onClose}
      width={640}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!valid} onClick={save}>{isNew ? "Save template" : "Save changes"}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Name">
          <input autoFocus className={inputClass} value={name} maxLength={120} onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Lab with pre-lab quiz" />
        </Field>
        <Field label="Description" hint="Optional: when this structure works well.">
          <input className={inputClass} value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} />
        </Field>

        <div>
          <div className="mb-1.5 flex items-baseline gap-2">
            <h3 className="text-[13px] font-medium">Timeline</h3>
            <span className="text-[12px] text-subtle">
              Shown for a {EDIT_MINUTES}-minute class ({total} min now). Lessons get the same proportions of their own length.
            </span>
          </div>
          <TimelineBar parts={parts} minutes={Math.max(total, 1)} />
          <ol className="mt-2 space-y-1.5">
            {parts.map((p, i) => (
              <li key={p.id} className="flex items-center gap-1.5">
                <span className="h-6 w-1 shrink-0 rounded-full" style={{ background: KIND_META[p.kind].color }} />
                <select aria-label="Kind" className={inputCls("w-34 shrink-0")} value={p.kind}
                  onChange={(e) => patch(p.id, { kind: e.target.value as ComponentKind })}>
                  {Object.entries(KIND_META).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}
                </select>
                <input aria-label="Title" className={inputCls("min-w-0 flex-1")} value={p.title} maxLength={120}
                  onChange={(e) => patch(p.id, { title: e.target.value })} />
                <input aria-label="Minutes" type="number" min={1} max={600} className={inputCls("w-18 shrink-0 tabular-nums")}
                  value={p.minutes} onChange={(e) => patch(p.id, { minutes: Math.max(0, Math.min(600, Math.round(Number(e.target.value) || 0))) })} />
                <span className="text-[12px] text-subtle">min</span>
                <IconButton icon={ArrowUp} label="Move up" disabled={i === 0} onClick={() => move(i, -1)} className="h-7 w-7" />
                <IconButton icon={ArrowDown} label="Move down" disabled={i === parts.length - 1} onClick={() => move(i, 1)} className="h-7 w-7" />
                <IconButton icon={Trash2} label="Remove" disabled={parts.length === 1}
                  onClick={() => setParts((list) => list.filter((x) => x.id !== p.id))} className="h-7 w-7 hover:text-danger" />
              </li>
            ))}
          </ol>
          <Button size="sm" variant="ghost" icon={Plus} className="mt-2" disabled={parts.length >= 40}
            onClick={() => setParts((list) => [...list, { id: newId("lc"), kind: "activity", title: "Activity", minutes: 10 }])}>
            Add part
          </Button>
        </div>

        <div>
          <button className="text-[13px] font-medium text-accent hover:underline" onClick={() => setShowStarters((v) => !v)}>
            {showStarters ? "Hide starter text" : "Add starter text and objectives (optional)"}
          </button>
          {showStarters && (
            <div className="mt-2 space-y-3">
              <p className="text-[12px] text-subtle">Used only where a lesson's section or objectives are still empty: nothing you have written is replaced.</p>
              {SECTION_TITLES.filter((s) => s.key !== "reflection").map((s) => (
                <Field key={s.key} label={s.title}>
                  <textarea className={clsx(textareaClass, "min-h-16")} value={sections[s.key] ?? ""}
                    onChange={(e) => setSections((v) => ({ ...v, [s.key]: e.target.value }))} />
                </Field>
              ))}
              <Field label="Objectives" hint="One per line.">
                <textarea className={clsx(textareaClass, "min-h-16")} value={objectives.join("\n")}
                  onChange={(e) => setObjectives(e.target.value.split("\n"))} />
              </Field>
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}
