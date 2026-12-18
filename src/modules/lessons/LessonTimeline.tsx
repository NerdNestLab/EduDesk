import clsx from "clsx";
import { AlertTriangle, ArrowDown, ArrowUp, BookmarkPlus, CheckCircle2, LayoutTemplate, Minus, Plus, Timer, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button, Card, IconButton } from "@/components/ui";
import type { LessonTemplate } from "@/core/data/types";
import type { ComponentKind, LessonComponent } from "@/core/data/types";
import { newId } from "@/core/data/ids";
import { KIND_META } from "./kinds";
import { TemplateEditor, TemplatePicker, templateFromTimeline } from "./TemplateDialogs";

export { KIND_META };

const PRESETS = [5, 10, 15, 20, 30];

export function LessonTimeline({ components, duration, onChange, onApplyTemplate }: {
  components: LessonComponent[]; duration: number; onChange: (c: LessonComponent[]) => void;
  /** Use a template: its timeline replaces this one; its starter text fills empty sections. */
  onApplyTemplate: (t: LessonTemplate) => void;
}) {
  const total = components.reduce((a, b) => a + b.minutes, 0);
  const scale = Math.max(total, duration, 1);
  const over = total - duration;
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState<LessonTemplate | null>(null);

  const patch = (id: string, p: Partial<LessonComponent>) => onChange(components.map((c) => (c.id === id ? { ...c, ...p } : c)));
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= components.length) return;
    const next = [...components];
    [next[i], next[j]] = [next[j]!, next[i]!];
    onChange(next);
  };

  let elapsed = 0;
  return (
    <Card
      title="Lesson timeline"
      icon={Timer}
      actions={
        <span className="flex items-center gap-2">
          {over > 0 ? (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-warning"><AlertTriangle size={14} /> {over} min over the {duration}-min class</span>
          ) : (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-success"><CheckCircle2 size={14} /> {total} of {duration} min planned{over < 0 ? ` · ${-over} min spare` : ""}</span>
          )}
          {components.length > 0 && (
            <IconButton icon={BookmarkPlus} label="Save this timeline as a template" className="h-7 w-7"
              onClick={() => setSaving(templateFromTimeline(components))} />
          )}
          <Button size="sm" variant="ghost" icon={LayoutTemplate} onClick={() => setPicking(true)}>Templates</Button>
        </span>
      }
    >
      {/* Bar */}
      <div className="relative mb-1 mt-1">
        <div className="flex h-10 overflow-hidden rounded-lg bg-surface-2">
          {components.map((c) => (
            <div
              key={c.id}
              title={`${c.title} · ${c.minutes} min`}
              className="flex min-w-0 items-center justify-center border-r-2 border-surface px-1 text-[11px] font-medium text-white last:border-r-0"
              style={{ width: `${(c.minutes / scale) * 100}%`, background: KIND_META[c.kind].color }}
            >
              <span className="truncate">{c.minutes >= 4 ? `${c.minutes}′` : ""}</span>
            </div>
          ))}
        </div>
        {total > duration && (
          <>
            <div className="pointer-events-none absolute inset-y-0 right-0 rounded-r-lg bg-[repeating-linear-gradient(45deg,transparent_0_6px,rgb(0_0_0/0.25)_6px_9px)]" style={{ left: `${(duration / scale) * 100}%` }} />
            <div className="absolute -bottom-1 -top-1 w-0.5 rounded bg-warning" style={{ left: `${(duration / scale) * 100}%` }} />
          </>
        )}
      </div>
      <div className="mb-4 flex justify-between text-[10.5px] tabular-nums text-subtle">
        <span>0′</span>
        <span>{Math.round(scale / 2)}′</span>
        <span>{scale}′</span>
      </div>

      {/* Components */}
      <ol className="space-y-1.5">
        {components.map((c, i) => {
          const start = elapsed;
          elapsed += c.minutes;
          return (
            <li key={c.id} className="group flex items-center gap-2 rounded-lg border border-line bg-surface-2/40 px-2 py-1.5">
              <span className="w-14 shrink-0 text-right text-[11px] tabular-nums text-subtle">{start}–{elapsed}′</span>
              <span className="h-6 w-1 shrink-0 rounded-full" style={{ background: KIND_META[c.kind].color }} />
              <select
                aria-label="Component type"
                value={c.kind}
                onChange={(e) => patch(c.id, { kind: e.target.value as ComponentKind })}
                className="h-7 w-31 shrink-0 rounded-md border border-transparent bg-transparent px-1 text-xs font-medium text-muted outline-none hover:border-line focus:border-accent"
              >
                {Object.entries(KIND_META).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}
              </select>
              <input
                aria-label="Component title"
                value={c.title}
                onChange={(e) => patch(c.id, { title: e.target.value })}
                className="h-7 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-2 text-[13px] text-fg outline-none hover:border-line focus:border-accent"
              />
              <div className="flex shrink-0 items-center rounded-md border border-line bg-input">
                <button aria-label="Less time" onClick={() => patch(c.id, { minutes: Math.max(1, c.minutes - 1) })} className="flex h-7 w-6 items-center justify-center text-subtle hover:text-fg"><Minus size={12} /></button>
                <input
                  aria-label="Minutes"
                  inputMode="numeric"
                  value={c.minutes}
                  onChange={(e) => { const n = parseInt(e.target.value, 10); if (!Number.isNaN(n)) patch(c.id, { minutes: Math.max(1, Math.min(600, n)) }); }}
                  className="h-7 w-8 bg-transparent text-center text-[13px] tabular-nums text-fg outline-none"
                />
                <button aria-label="More time" onClick={() => patch(c.id, { minutes: c.minutes + 1 })} className="flex h-7 w-6 items-center justify-center text-subtle hover:text-fg"><Plus size={12} /></button>
              </div>
              <div className="hidden shrink-0 gap-0.5 xl:flex">
                {PRESETS.map((p) => (
                  <button key={p} onClick={() => patch(c.id, { minutes: p })}
                    className={clsx("h-6 rounded px-1.5 text-[11px] tabular-nums", c.minutes === p ? "bg-accent-soft text-accent" : "text-subtle hover:bg-hover hover:text-fg")}>
                    {p}
                  </button>
                ))}
              </div>
              <div className="flex shrink-0 opacity-50 group-hover:opacity-100">
                <IconButton icon={ArrowUp} label="Move up" disabled={i === 0} onClick={() => move(i, -1)} className="h-7 w-7" />
                <IconButton icon={ArrowDown} label="Move down" disabled={i === components.length - 1} onClick={() => move(i, 1)} className="h-7 w-7" />
                <IconButton icon={Trash2} label="Remove" onClick={() => onChange(components.filter((x) => x.id !== c.id))} className="h-7 w-7 hover:text-danger" />
              </div>
            </li>
          );
        })}
      </ol>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {(["intro", "lecture", "activity", "discussion", "assessment", "break"] as ComponentKind[]).map((k) => (
          <Button key={k} size="sm" variant="ghost" icon={Plus}
            onClick={() => onChange([...components, { id: newId("lc"), kind: k, title: KIND_META[k].label, minutes: k === "break" ? 5 : 10 }])}>
            {KIND_META[k].label}
          </Button>
        ))}
      </div>
      {picking && (
        <TemplatePicker
          duration={duration}
          hasParts={components.length > 0}
          onClose={() => setPicking(false)}
          onPick={(t) => { setPicking(false); onApplyTemplate(t); }}
        />
      )}
      {saving && <TemplateEditor initial={saving} isNew onClose={() => setSaving(null)} />}
    </Card>
  );
}
