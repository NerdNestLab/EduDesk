import clsx from "clsx";
import { Pin, PinOff, Plus, Search, StickyNote, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button, EmptyState, IconButton, inputCls, PageHeader } from "@/components/ui";
import { newId } from "@/core/data/ids";
import { useWorkspace } from "@/core/data/store";
import { moveToTrash } from "@/core/data/trash";
import type { EntityRef, ID, Note } from "@/core/data/types";
import { useUI } from "@/core/state/ui";
import { relativeTime } from "@/core/util/format";
import { LinkChips, LinkPicker } from "./links";
import { TodoList } from "./TodoList";

export function newNote(links: EntityRef[] = []): Note {
  const now = new Date().toISOString();
  return { id: newId("note"), title: "", body: "", pinned: false, links, createdAt: now, updatedAt: now };
}

export const noteTitle = (n: Pick<Note, "title" | "body">) => n.title.trim() || n.body.trim().split("\n")[0]!.slice(0, 60) || "Untitled note";

/** Personal Workspace: notes and to-dos, each linkable to courses, lessons, library items and dates. */
export function WorkspacePage() {
  const params = useUI((s) => s.route.params);
  const notes = useWorkspace((s) => s.notes);
  const saveNote = useWorkspace((s) => s.saveNote);
  const [selected, setSelected] = useState<ID | null>(params?.noteId ?? notes[0]?.id ?? null);
  const [q, setQ] = useState("");

  useEffect(() => { if (params?.noteId) setSelected(params.noteId); }, [params?.noteId]);

  const list = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return notes
      .filter((n) => words.every((w) => `${n.title} ${n.body}`.toLowerCase().includes(w)))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt));
  }, [notes, q]);
  const note = notes.find((n) => n.id === selected) ?? null;

  const create = () => {
    const n = newNote();
    saveNote(n);
    setSelected(n.id);
    setQ("");
  };

  return (
    <div className="mx-auto max-w-[1280px] px-7 py-6">
      <PageHeader
        title="Personal Workspace"
        subtitle="Notes and to-dos for your teaching, linked to the courses, lessons and readings they are about."
        actions={<Button variant="primary" icon={Plus} onClick={create}>New note</Button>}
      />
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <section aria-label="Notes" className="flex min-h-[520px] overflow-hidden rounded-xl border border-line bg-surface">
          <div className="flex w-[250px] shrink-0 flex-col border-r border-line">
            <div className="relative border-b border-line p-2">
              <Search size={14} className="pointer-events-none absolute top-1/2 left-4.5 -translate-y-1/2 text-subtle" />
              <input className={inputCls("pl-8")} placeholder="Filter notes" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter notes" />
            </div>
            <ul className="flex-1 overflow-y-auto p-1.5" role="listbox" aria-label="Notes">
              {list.length === 0 && <li className="px-2 py-6 text-center text-[12px] text-muted">{q ? "No notes match." : "No notes yet."}</li>}
              {list.map((n) => (
                <li key={n.id}>
                  <button role="option" aria-selected={n.id === selected} onClick={() => setSelected(n.id)}
                    className={clsx("w-full rounded-lg px-2.5 py-2 text-left", n.id === selected ? "bg-accent-soft" : "hover:bg-hover")}>
                    <span className="flex items-center gap-1.5">
                      {n.pinned && <Pin size={12} className="shrink-0 text-accent" />}
                      <span className="truncate text-[13px] font-medium text-fg">{noteTitle(n)}</span>
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] text-subtle">
                      {relativeTime(n.updatedAt)}{n.body.trim() && n.title.trim() ? ` · ${n.body.trim().split("\n")[0]}` : ""}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <div className="min-w-0 flex-1">
            {note ? (
              <NoteEditor key={note.id} note={note} onTrashed={() => setSelected(list.find((n) => n.id !== note.id)?.id ?? null)} />
            ) : (
              <div className="p-6">
                <EmptyState icon={StickyNote} title="Your notes" action={<Button icon={Plus} onClick={create}>New note</Button>}>
                  Lesson ideas, things to change next term, research notes. Link a note to a course, lesson or reading and it shows up there too.
                </EmptyState>
              </div>
            )}
          </div>
        </section>
        <TodoList />
      </div>
    </div>
  );
}

/** Edit one note; every change is saved as you type. */
export function NoteEditor({ note, onTrashed, compact }: { note: Note; onTrashed?: () => void; compact?: boolean }) {
  const saveNote = useWorkspace((s) => s.saveNote);
  const [linking, setLinking] = useState(false);
  const update = (patch: Partial<Note>) => saveNote({ ...note, ...patch });
  return (
    <div className={clsx("flex h-full flex-col", compact ? "gap-2" : "gap-3 p-5")}>
      <div className="flex items-center gap-2">
        <input
          aria-label="Note title"
          autoFocus={!compact && !note.title && !note.body}
          className="min-w-0 flex-1 bg-transparent text-[17px] font-semibold text-fg outline-none placeholder:text-subtle"
          placeholder="Untitled note"
          value={note.title}
          maxLength={200}
          onChange={(e) => update({ title: e.target.value })}
        />
        <IconButton icon={note.pinned ? PinOff : Pin} label={note.pinned ? "Unpin" : "Pin to the top"} active={note.pinned}
          onClick={() => update({ pinned: !note.pinned })} />
        <IconButton icon={Trash2} label="Move to Trash" className="hover:text-danger"
          onClick={() => { void moveToTrash("note", note.id); onTrashed?.(); }} />
      </div>
      <LinkChips
        links={note.links}
        onAdd={() => setLinking(true)}
        onRemove={(r) => update({ links: note.links.filter((l) => !(l.kind === r.kind && l.id === r.id)) })}
      />
      <textarea
        aria-label="Note text"
        className={clsx("w-full flex-1 resize-none bg-transparent text-[14px] leading-relaxed text-fg outline-none placeholder:text-subtle", compact ? "min-h-28" : "min-h-[360px]")}
        placeholder="Write anything…"
        value={note.body}
        onChange={(e) => update({ body: e.target.value })}
      />
      <p className="text-[11px] text-subtle">Saved automatically · edited {relativeTime(note.updatedAt)}</p>
      {linking && (
        <LinkPicker exclude={note.links} onClose={() => setLinking(false)}
          onPick={(ref) => { setLinking(false); update({ links: [...note.links, ref] }); }} />
      )}
    </div>
  );
}
