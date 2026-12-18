import { Pin, Plus, StickyNote } from "lucide-react";
import { Button, Card } from "@/components/ui";
import { useWorkspace } from "@/core/data/store";
import type { EntityRef } from "@/core/data/types";
import { useUI } from "@/core/state/ui";
import { relativeTime } from "@/core/util/format";
import { TodoList } from "./TodoList";
import { newNote, noteTitle } from "./WorkspacePage";

/** Notes and to-dos linked to a course or lesson, shown on its page (when the Workspace module is on). */
export function LinkedWorkspaceCard({ about }: { about: EntityRef }) {
  const enabled = useUI((s) => s.enabledModules.includes("workspace"));
  const navigate = useUI((s) => s.navigate);
  const notes = useWorkspace((s) => s.notes);
  const saveNote = useWorkspace((s) => s.saveNote);
  if (!enabled) return null;
  const linked = notes.filter((n) => n.links.some((l) => l.kind === about.kind && l.id === about.id));
  return (
    <Card
      title="Notes & to-dos"
      icon={StickyNote}
      actions={
        <Button size="sm" variant="ghost" icon={Plus} onClick={() => {
          const n = newNote([about]);
          saveNote(n);
          navigate("workspace", { noteId: n.id });
        }}>Note</Button>
      }
    >
      {linked.length > 0 && (
        <ul className="mb-3 space-y-0.5">
          {linked.map((n) => (
            <li key={n.id}>
              <button className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left hover:bg-hover" onClick={() => navigate("workspace", { noteId: n.id })}>
                {n.pinned ? <Pin size={13} className="shrink-0 text-accent" /> : <StickyNote size={13} className="shrink-0 text-muted" />}
                <span className="min-w-0 flex-1 truncate text-[13px]">{noteTitle(n)}</span>
                <span className="shrink-0 text-[11px] text-subtle">{relativeTime(n.updatedAt)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <TodoList about={about} compact />
    </Card>
  );
}
