import clsx from "clsx";
import { ArrowDown, ArrowUp, BookMarked, Library, Plus, Quote, Search, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Button, Card, IconButton, inputClass } from "@/components/ui";
import { useWorkspace } from "@/core/data/store";
import type { ID, LessonResource, Resource } from "@/core/data/types";
import { CITE_STYLES, bibliography, citationOf, formatReference, inText, type CiteStyle } from "@/core/library/cite";
import { useUI } from "@/core/state/ui";
import { CopyButton, ReferenceText } from "@/modules/library/ReferenceText";
import { haystack, kindMeta } from "@/modules/library/meta";

/**
 * The lesson's references and materials from the Library. Each can carry a locator (page,
 * chapter, timestamp); "Cite" puts the in-text citation where the cursor was last in the lesson.
 */
export function LessonReferences({ courseId, items, onChange, onCite, citeTarget }: {
  courseId: ID;
  items: LessonResource[];
  onChange: (items: LessonResource[]) => void;
  /** Insert an in-text citation into the lesson text. */
  onCite: (text: string) => void;
  /** Where a citation goes, e.g. "Lecture content". */
  citeTarget: string;
}) {
  const resources = useWorkspace((s) => s.resources);
  const navigate = useUI((s) => s.navigate);
  const [picking, setPicking] = useState(false);
  const [style, setStyle] = useState<CiteStyle>("apa");
  const rows = items
    .map((it, i) => ({ it, i, r: resources.find((r) => r.id === it.resourceId) }))
    .filter((x): x is { it: LessonResource; i: number; r: Resource } => !!x.r);

  const move = (i: number, d: -1 | 1) => {
    const next = [...items];
    const [x] = next.splice(i, 1);
    next.splice(i + d, 0, x!);
    onChange(next);
  };
  const refs = bibliography(rows.map((x) => citationOf(x.r)), style);

  return (
    <Card
      title="References & materials"
      icon={BookMarked}
      actions={
        <div className="flex items-center gap-1">
          {rows.length > 0 && (
            <>
              <div className="flex rounded-md border border-line p-0.5">
                {CITE_STYLES.map((s) => (
                  <button key={s.id} onClick={() => setStyle(s.id)} className={clsx("rounded px-2 py-0.5 text-[11px] font-medium", style === s.id ? "bg-surface-2 text-fg shadow-sm" : "text-muted")}>{s.label}</button>
                ))}
              </div>
              <CopyButton list={refs} label="Copy the reference list" />
            </>
          )}
          <Button size="sm" variant="ghost" icon={Plus} onClick={() => setPicking(true)}>Add from library</Button>
        </div>
      }
    >
      {rows.length === 0 ? (
        <p className="text-[13px] text-muted">
          Attach readings, slides, worksheets and papers from your <button className="font-medium text-accent hover:underline" onClick={() => navigate("library")}>Library</button>.
          They are listed here with a formatted reference, and you can cite them in the lesson text.
        </p>
      ) : (
        <ol className="space-y-2">
          {rows.map(({ it, i, r }) => {
            const K = kindMeta(r.kind);
            const c = citationOf(r);
            return (
              <li key={r.id} className="group flex items-start gap-2.5 rounded-lg border border-line px-3 py-2">
                <K.icon size={16} className="mt-0.5 shrink-0" style={{ color: K.color }} />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] leading-relaxed"><ReferenceText segments={formatReference(c, style)} /></p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <input
                      aria-label="Page or section"
                      value={it.locator}
                      placeholder="Pages or section, e.g. 720-722"
                      onChange={(e) => onChange(items.map((x) => (x.resourceId === r.id ? { ...x, locator: e.target.value } : x)))}
                      className="h-7 w-56 rounded-md border border-line bg-input px-2 text-[12px] outline-none focus:border-accent"
                    />
                    <Button size="sm" variant="ghost" icon={Quote} title={`Insert ${inText(c, style, it.locator)} into ${citeTarget}`} onClick={() => onCite(inText(c, style, it.locator))}>
                      Cite {inText(c, style, it.locator)}
                    </Button>
                    <button className="text-[11.5px] text-subtle hover:text-accent" onClick={() => navigate("library", { resourceId: r.id })}>Open in Library</button>
                  </div>
                </div>
                <div className="flex shrink-0 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                  <IconButton icon={ArrowUp} label="Move up" className="h-7 w-7" disabled={i === 0} onClick={() => move(i, -1)} />
                  <IconButton icon={ArrowDown} label="Move down" className="h-7 w-7" disabled={i === items.length - 1} onClick={() => move(i, 1)} />
                  <IconButton icon={X} label="Remove from this lesson" className="h-7 w-7 hover:text-danger" onClick={() => onChange(items.filter((x) => x.resourceId !== r.id))} />
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {picking && (
        <ResourcePicker
          courseId={courseId}
          exclude={items.map((x) => x.resourceId)}
          onClose={() => setPicking(false)}
          onPick={(ids) => { onChange([...items, ...ids.map((resourceId) => ({ resourceId, locator: "" }))]); setPicking(false); }}
        />
      )}
    </Card>
  );
}

function ResourcePicker({ courseId, exclude, onClose, onPick }: { courseId: ID; exclude: ID[]; onClose: () => void; onPick: (ids: ID[]) => void }) {
  const resources = useWorkspace((s) => s.resources);
  const navigate = useUI((s) => s.navigate);
  const [q, setQ] = useState("");
  const [onlyCourse, setOnlyCourse] = useState(resources.some((r) => r.courseId === courseId));
  const [chosen, setChosen] = useState<ID[]>([]);
  const list = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return resources
      .filter((r) => !exclude.includes(r.id))
      .filter((r) => !onlyCourse || r.courseId === courseId)
      .filter((r) => { const h = haystack(r); return words.every((w) => h.includes(w)); })
      .slice(0, 200);
  }, [resources, exclude, onlyCourse, courseId, q]);
  const toggle = (id: ID) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  return (
    <Dialog title="Add from the library" width={620} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!chosen.length} onClick={() => onPick(chosen)}>Add {chosen.length || ""}</Button>
      </>}>
      <div className="mb-3 flex items-center gap-3">
        <div className="relative flex-1">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-subtle" />
          <input autoFocus className={clsx(inputClass, "pl-8")} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Title, author, tag…" aria-label="Search the library" />
        </div>
        <label className="flex items-center gap-1.5 text-[12.5px] text-muted">
          <input type="checkbox" checked={onlyCourse} onChange={(e) => setOnlyCourse(e.target.checked)} /> This course only
        </label>
      </div>
      {list.length === 0 ? (
        <div className="py-8 text-center text-[13px] text-muted">
          {resources.length === 0 ? "Your library is empty." : "Nothing matches."}{" "}
          <button className="font-medium text-accent hover:underline" onClick={() => { onClose(); navigate("library"); }}>
            <Library size={13} className="mr-1 inline" />Go to the Library
          </button>
        </div>
      ) : (
        <ul className="max-h-[50vh] divide-y divide-line overflow-y-auto rounded-xl border border-line">
          {list.map((r) => {
            const K = kindMeta(r.kind);
            const on = chosen.includes(r.id);
            return (
              <li key={r.id}>
                <label className={clsx("flex cursor-pointer items-start gap-3 px-3 py-2", on ? "bg-accent-soft" : "hover:bg-hover")}>
                  <input type="checkbox" className="mt-1" checked={on} onChange={() => toggle(r.id)} />
                  <K.icon size={16} className="mt-0.5 shrink-0" style={{ color: K.color }} />
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] font-medium">{r.title}</span>
                    <span className="block truncate text-[12px] text-muted">{r.citation ? inText(r.citation, "apa").slice(1, -1) : r.originalName ?? r.url ?? K.label}</span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}
