import clsx from "clsx";
import { CalendarDays, CheckSquare, ChevronDown, ChevronRight, Link2, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { IconButton, inputClass, inputCls } from "@/components/ui";
import { localDay } from "@/core/calendar/dates";
import { newId } from "@/core/data/ids";
import { useWorkspace } from "@/core/data/store";
import type { EntityRef, Todo } from "@/core/data/types";
import { relativeDay } from "@/core/util/format";
import { showToast } from "@/shell/Toasts";
import { LinkChips, LinkPicker } from "./links";

const linksTo = (t: Todo, ref: EntityRef) => t.links.some((l) => l.kind === ref.kind && l.id === ref.id);

/** Open to-dos first, by due date (undated last), then the order they were added. */
export function sortTodos(list: Todo[]): Todo[] {
  return [...list].sort((a, b) =>
    Number(a.done) - Number(b.done)
    || (a.due ?? "9999").localeCompare(b.due ?? "9999")
    || a.position - b.position);
}

/**
 * To-dos. With `about`, only those linked to it are listed and new ones are linked to it.
 * Deleting is immediate (to-dos do not go to the Trash) with Undo in the toast.
 */
export function TodoList({ about, compact }: { about?: EntityRef; compact?: boolean }) {
  const all = useWorkspace((s) => s.todos);
  const saveTodos = useWorkspace((s) => s.saveTodos);
  const deleteTodo = useWorkspace((s) => s.deleteTodo);
  const [text, setText] = useState("");
  const [due, setDue] = useState("");
  const [showDone, setShowDone] = useState(false);
  const [linking, setLinking] = useState<Todo | null>(null);

  const todos = useMemo(() => sortTodos(about ? all.filter((t) => linksTo(t, about)) : all), [all, about]);
  const open = todos.filter((t) => !t.done);
  const done = todos.filter((t) => t.done);
  const today = localDay();

  const add = () => {
    const value = text.trim();
    if (!value) return;
    const position = all.reduce((m, t) => Math.max(m, t.position + 1), 0);
    saveTodos([{ id: newId("todo"), text: value, due: due || null, done: false, position, links: about ? [about] : [], createdAt: "" }]);
    setText("");
    setDue("");
  };

  const remove = (t: Todo) => {
    deleteTodo(t.id);
    showToast({ message: `Deleted “${t.text}”.`, action: { label: "Undo", run: () => saveTodos([t]) } });
  };

  const row = (t: Todo) => {
    const overdue = !t.done && t.due !== null && t.due < today;
    return (
      <li key={t.id} className="group flex items-start gap-2 rounded-lg px-1.5 py-1.5 hover:bg-hover">
        <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-[var(--color-accent)]" checked={t.done}
          aria-label={t.done ? `Mark “${t.text}” as not done` : `Mark “${t.text}” as done`}
          onChange={() => saveTodos([{ ...t, done: !t.done }])} />
        <div className="min-w-0 flex-1">
          <input
            key={t.text}
            aria-label="To-do"
            className={clsx("w-full bg-transparent text-[13px] outline-none", t.done ? "text-subtle line-through" : "text-fg")}
            defaultValue={t.text}
            maxLength={500}
            onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== t.text) saveTodos([{ ...t, text: v }]); else e.target.value = t.text; }}
            onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
          />
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
            {t.due && (
              <span className={clsx("inline-flex items-center gap-1 text-[11px]", overdue ? "font-medium text-danger" : "text-subtle")}>
                <CalendarDays size={11} /> {relativeDay(`${t.due}T00:00`)}{overdue ? " · overdue" : ""}
              </span>
            )}
            {!compact && <LinkChips links={about ? t.links.filter((l) => !(l.kind === about.kind && l.id === about.id)) : t.links}
              onRemove={(r) => saveTodos([{ ...t, links: t.links.filter((l) => !(l.kind === r.kind && l.id === r.id)) }])} />}
          </div>
        </div>
        <div className="flex shrink-0 items-center opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
          <label className="relative inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-fg" title="Due date">
            <CalendarDays size={15} />
            <input type="date" aria-label="Due date" className="absolute inset-0 cursor-pointer opacity-0" value={t.due ?? ""}
              onChange={(e) => saveTodos([{ ...t, due: e.target.value || null }])} />
          </label>
          {!compact && <IconButton icon={Link2} label="Link to…" className="h-7 w-7" onClick={() => setLinking(t)} />}
          <IconButton icon={Trash2} label="Delete" className="h-7 w-7 hover:text-danger" onClick={() => remove(t)} />
        </div>
      </li>
    );
  };

  return (
    <section aria-label="To-dos" className={clsx(!compact && "rounded-xl border border-line bg-surface p-4")}>
      {!compact && (
        <h2 className="mb-3 flex items-center gap-2 text-[14px] font-semibold">
          <CheckSquare size={16} className="text-accent" /> To-dos
          <span className="text-[12px] font-normal text-subtle">{open.length} open</span>
        </h2>
      )}
      <form className="mb-2 flex gap-1.5" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <input className={inputClass} placeholder="Add a to-do…" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} aria-label="New to-do" />
        <input type="date" className={inputCls("w-36 shrink-0")} value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due date (optional)" />
        <IconButton icon={Plus} label="Add to-do" type="submit" disabled={!text.trim()} />
      </form>
      {open.length === 0 && done.length === 0 && <p className="px-1.5 py-3 text-[12px] text-muted">Nothing to do yet.</p>}
      <ul>{open.map(row)}</ul>
      {done.length > 0 && (
        <>
          <button className="mt-1 flex items-center gap-1 px-1.5 py-1 text-[12px] text-muted hover:text-fg" onClick={() => setShowDone((v) => !v)} aria-expanded={showDone}>
            {showDone ? <ChevronDown size={13} /> : <ChevronRight size={13} />} Done ({done.length})
          </button>
          {showDone && <ul>{done.map(row)}</ul>}
        </>
      )}
      {linking && (
        <LinkPicker exclude={linking.links} onClose={() => setLinking(null)}
          onPick={(ref) => { saveTodos([{ ...linking, links: [...linking.links, ref] }]); setLinking(null); }} />
      )}
    </section>
  );
}
