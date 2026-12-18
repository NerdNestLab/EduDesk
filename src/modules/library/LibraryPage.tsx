import clsx from "clsx";
import {
  BookMarked, ChevronDown, FilePlus2, FolderInput, FolderPlus, Hash, LayoutGrid, Library, List, LoaderCircle, Pencil, Plus, Search, Trash2, X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Badge, Button, EmptyState, IconButton, inputClass, inputCls, PageHeader, Progress } from "@/components/ui";
import { api, isDesktop, type SearchHit } from "@/core/data/backend";
import { newId } from "@/core/data/ids";
import { useWorkspace } from "@/core/data/store";
import type { ID, Resource } from "@/core/data/types";
import { citationOf, inText, yearOf, type CiteStyle } from "@/core/library/cite";
import { useUI } from "@/core/state/ui";
import { formatDate } from "@/core/util/format";
import { AddReferenceDialog } from "./AddReferenceDialog";
import { ResourceDetail } from "./ResourceDetail";
import { fileUrl, formatBytes, haystack, kindMeta, libraryInfo, useImport } from "./meta";
import type { LibraryInfo } from "@/core/data/backend";

type Scope =
  | { kind: "all" } | { kind: "files" } | { kind: "references" } | { kind: "links" }
  | { kind: "course"; id: ID | null } | { kind: "collection"; id: ID } | { kind: "tag"; name: string };
type Sort = "added" | "title" | "author" | "year";

const sameScope = (a: Scope, b: Scope) => JSON.stringify(a) === JSON.stringify(b);

function inScope(r: Resource, s: Scope): boolean {
  switch (s.kind) {
    case "all": return true;
    case "files": return r.blob !== null;
    case "references": return r.citation !== null;
    case "links": return r.blob === null && r.url !== null && r.citation === null;
    case "course": return r.courseId === s.id;
    case "collection": return r.collectionIds.includes(s.id);
    case "tag": return r.tags.some((t) => t.toLowerCase() === s.name.toLowerCase());
  }
}

/** "Jinek et al. · 2012" or the file's details. */
function byline(r: Resource): string {
  const c = r.citation;
  if (c) {
    const who = inText(c, "apa").slice(1, -1).replace(/, (\d{4}|n\.d\.)$/, "");
    return [who, yearOf(c), c["container-title"]].filter(Boolean).join(" · ");
  }
  if (r.blob) return [r.blob.ext.toUpperCase(), formatBytes(r.blob.sizeBytes)].filter(Boolean).join(" · ");
  return r.url ?? "";
}

export function LibraryPage() {
  const params = useUI((s) => s.route.params);
  const resources = useWorkspace((s) => s.resources);
  const courses = useWorkspace((s) => s.courses);
  const collections = useWorkspace((s) => s.collections);
  const saveCollection = useWorkspace((s) => s.saveCollection);
  const deleteCollection = useWorkspace((s) => s.deleteCollection);
  const imp = useImport();
  const [scope, setScope] = useState<Scope>({ kind: "all" });
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("added");
  const [view, setView] = useState<"grid" | "list">("list");
  const [selected, setSelected] = useState<ID | null>(params?.resourceId ?? null);
  const [style, setStyle] = useState<CiteStyle>("apa");
  const [adding, setAdding] = useState(false);
  const [menu, setMenu] = useState(false);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [collectionEdit, setCollectionEdit] = useState<{ id: ID | null; name: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<ID | null>(null);
  const [li, setLi] = useState<LibraryInfo | null>(null);

  useEffect(() => { void libraryInfo().then(setLi); }, []);
  useEffect(() => { if (params?.resourceId) setSelected(params.resourceId); }, [params?.resourceId]);

  // Matches inside files (and notes, authors…) from the search index, for what the title filter misses.
  useEffect(() => {
    const term = q.trim();
    if (!isDesktop || term.length < 2) { setHits((h) => (h.length ? [] : h)); return; }
    const t = setTimeout(() => {
      void api.search(term, 50).then((h) => setHits(h.filter((x) => x.kind === "resource")), () => setHits([]));
    }, 180);
    return () => clearTimeout(t);
  }, [q, resources]);

  const scoped = useMemo(() => resources.filter((r) => inScope(r, scope)), [resources, scope]);
  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list = scoped.filter((r) => { const h = haystack(r); return words.every((w) => h.includes(w)); });
    const key = (r: Resource) => {
      const c = citationOf(r);
      switch (sort) {
        case "title": return r.title.toLowerCase();
        case "author": return (c.author?.[0]?.family ?? c.author?.[0]?.literal ?? "~").toLowerCase();
        case "year": return yearOf(c) ?? "0";
        case "added": return r.createdAt;
      }
    };
    return [...list].sort((a, b) => (sort === "added" || sort === "year" ? key(b).localeCompare(key(a)) : key(a).localeCompare(key(b))));
  }, [scoped, q, sort]);
  const inside = hits
    .filter((h) => !shown.some((r) => r.id === h.id))
    .map((h) => ({ hit: h, resource: scoped.find((r) => r.id === h.id) }))
    .filter((x): x is { hit: SearchHit; resource: Resource } => !!x.resource);

  const current = resources.find((r) => r.id === selected);
  const tags = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of resources) for (const t of r.tags) m.set(t, (m.get(t) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [resources]);
  const teaching = courses.filter((c) => !c.archived);
  const count = (s: Scope) => resources.filter((r) => inScope(r, s)).length;
  const scopeCourse = scope.kind === "course" ? scope.id : null;
  const scopeCollection = scope.kind === "collection" ? scope.id : null;

  const startImport = (mode: "files" | "folder") => {
    setMenu(false);
    void imp.start(mode, { courseId: scopeCourse, collectionId: scopeCollection, tags: scope.kind === "tag" ? [scope.name] : [] });
  };

  const NavItem = ({ s, label, icon: I, color, n }: { s: Scope; label: string; icon?: typeof Library; color?: string; n?: number }) => (
    <button onClick={() => setScope(s)}
      className={clsx("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px]", sameScope(scope, s) ? "bg-accent-soft font-medium text-fg" : "text-muted hover:bg-hover hover:text-fg")}>
      {color ? <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: color }} /> : I ? <I size={14} className="shrink-0" /> : null}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="text-[11px] tabular-nums text-subtle">{n ?? count(s)}</span>
    </button>
  );
  const Heading = ({ children, action }: { children: string; action?: React.ReactNode }) => (
    <div className="mb-1 mt-4 flex items-center px-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-subtle">{children}<span className="ml-auto">{action}</span></div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="px-7 pt-6">
        <PageHeader
          title="Library"
          subtitle={`${resources.length} resource${resources.length === 1 ? "" : "s"}: files, references and links, with citations`}
          actions={
            <>
              <Button icon={BookMarked} onClick={() => setAdding(true)}>Add reference</Button>
              <div className="relative">
                <Button variant="primary" icon={FilePlus2} disabled={!isDesktop || imp.running} onClick={() => setMenu(!menu)}
                  title={isDesktop ? undefined : "Adding files works in the desktop app"}>
                  Add files <ChevronDown size={14} />
                </Button>
                {menu && (
                  <div className="absolute right-0 top-10 z-20 w-56 rounded-xl border border-line-strong bg-surface p-1 shadow-pop" onMouseLeave={() => setMenu(false)}>
                    <button className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] hover:bg-hover" onClick={() => startImport("files")}><FilePlus2 size={15} /> Choose files…</button>
                    <button className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] hover:bg-hover" onClick={() => startImport("folder")}><FolderInput size={15} /> Choose a folder…</button>
                    {(scopeCourse || scopeCollection || scope.kind === "tag") && (
                      <p className="px-2.5 pb-1.5 pt-1 text-[11px] text-subtle">New files are filed under the {scope.kind === "tag" ? "tag" : scope.kind} you are viewing.</p>
                    )}
                  </div>
                )}
              </div>
            </>
          }
        />
      </div>

      {(imp.running || imp.report || imp.error) && <ImportBanner onSelect={setSelected} />}

      <div className="flex min-h-0 flex-1 border-t border-line">
        <aside className="w-56 shrink-0 overflow-y-auto border-r border-line bg-sidebar/50 p-2">
          <NavItem s={{ kind: "all" }} label="All resources" icon={Library} />
          <NavItem s={{ kind: "files" }} label="Files" icon={FilePlus2} />
          <NavItem s={{ kind: "references" }} label="References" icon={BookMarked} />
          <NavItem s={{ kind: "links" }} label="Links" icon={Hash} />
          <Heading>Courses</Heading>
          {teaching.map((c) => <NavItem key={c.id} s={{ kind: "course", id: c.id }} label={c.code || c.name} color={c.color} />)}
          <NavItem s={{ kind: "course", id: null }} label="No course" color="var(--color-line-strong)" />
          <Heading action={<IconButton icon={Plus} label="New collection" className="h-6 w-6" onClick={() => setCollectionEdit({ id: null, name: "" })} />}>Collections</Heading>
          {collections.length === 0 && <p className="px-2 text-[12px] text-subtle">Group readings across courses, e.g. “Week 3” or “Lab safety”.</p>}
          {collections.map((c) => (
            <div key={c.id} className="group relative">
              <NavItem s={{ kind: "collection", id: c.id }} label={c.name} icon={FolderPlus} />
              <div className="absolute right-7 top-1 hidden gap-0.5 group-hover:flex">
                <IconButton icon={Pencil} label="Rename collection" className="h-6 w-6" onClick={() => setCollectionEdit({ id: c.id, name: c.name })} />
                <IconButton icon={Trash2} label="Delete collection" className="h-6 w-6 hover:text-danger" onClick={() => setConfirmDelete(c.id)} />
              </div>
            </div>
          ))}
          {tags.length > 0 && <Heading>Tags</Heading>}
          <div className="flex flex-wrap gap-1 px-1.5">
            {tags.map(([t, n]) => (
              <button key={t} onClick={() => setScope(scope.kind === "tag" && scope.name === t ? { kind: "all" } : { kind: "tag", name: t })}
                className={clsx("rounded-full border px-2 py-0.5 text-[11.5px]", scope.kind === "tag" && scope.name === t ? "border-accent bg-accent-soft text-accent" : "border-line text-muted hover:border-line-strong")}>
                {t} <span className="text-subtle">{n}</span>
              </button>
            ))}
          </div>
        </aside>

        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className="flex items-center gap-2 border-b border-line px-4 py-2">
            <div className="relative min-w-32 max-w-md flex-1">
              <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-subtle" />
              <input className={inputCls("pl-8")} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search titles, authors, tags… and inside files" aria-label="Search the library" />
              {q && <button aria-label="Clear search" className="absolute right-2 top-1/2 -translate-y-1/2 text-subtle hover:text-fg" onClick={() => setQ("")}><X size={14} /></button>}
            </div>
            <select className={clsx(inputClass.replace("w-full", ""), "w-44 min-w-24 shrink")} value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort">
              <option value="added">Recently added</option>
              <option value="title">Title</option>
              <option value="author">First author</option>
              <option value="year">Newest first</option>
            </select>
            <div className="ml-auto flex shrink-0">
              <IconButton icon={List} label="List" active={view === "list"} onClick={() => setView("list")} />
              <IconButton icon={LayoutGrid} label="Grid" active={view === "grid"} onClick={() => setView("grid")} />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4">
            {resources.length === 0 ? (
              <EmptyState icon={Library} title="Your library is empty"
                action={<div className="flex gap-2"><Button onClick={() => setAdding(true)} icon={BookMarked}>Add reference</Button>{isDesktop && <Button variant="primary" icon={FilePlus2} onClick={() => startImport("files")}>Add files</Button>}</div>}>
                Add textbooks, papers, slides, worksheets, images and links. Files are copied into EduDesk once, even if you add them twice, and their text becomes searchable.
              </EmptyState>
            ) : shown.length === 0 && inside.length === 0 ? (
              <p className="p-8 text-center text-[13px] text-muted">{q ? `Nothing matches “${q}” here.` : "Nothing here yet."}</p>
            ) : view === "list" ? (
              <div className="divide-y divide-line rounded-xl border border-line">
                {shown.map((r) => <Row key={r.id} r={r} active={r.id === selected} onClick={() => setSelected(r.id)} />)}
              </div>
            ) : (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-3">
                {shown.map((r) => <Tile key={r.id} r={r} li={li} active={r.id === selected} onClick={() => setSelected(r.id)} />)}
              </div>
            )}
            {inside.length > 0 && (
              <div className="mt-5">
                <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-subtle">Found inside files and notes</div>
                <div className="divide-y divide-line rounded-xl border border-line">
                  {inside.map(({ hit, resource }) => <Row key={hit.id} r={resource} snippet={hit.snippet} active={resource.id === selected} onClick={() => setSelected(resource.id)} />)}
                </div>
              </div>
            )}
          </div>
        </main>

        {current && <ResourceDetail key={current.id} resource={current} style={style} onStyle={setStyle} onClose={() => setSelected(null)} />}
      </div>

      {adding && (
        <AddReferenceDialog courseId={scopeCourse} collectionId={scopeCollection} onClose={() => setAdding(false)} onAdded={(r) => setSelected(r.id)} />
      )}
      {collectionEdit && (
        <Dialog title={collectionEdit.id ? "Rename collection" : "New collection"} onClose={() => setCollectionEdit(null)} width={420}
          footer={<>
            <Button variant="ghost" onClick={() => setCollectionEdit(null)}>Cancel</Button>
            <Button variant="primary" disabled={!collectionEdit.name.trim()} onClick={() => {
              const existing = collections.find((c) => c.id === collectionEdit.id);
              const c = { id: existing?.id ?? newId("col"), name: collectionEdit.name.trim(), position: existing?.position ?? collections.length };
              saveCollection(c);
              if (!existing) setScope({ kind: "collection", id: c.id });
              setCollectionEdit(null);
            }}>{collectionEdit.id ? "Rename" : "Create"}</Button>
          </>}>
          <input autoFocus className={inputClass} value={collectionEdit.name} placeholder="Week 3 readings" aria-label="Collection name"
            onChange={(e) => setCollectionEdit({ ...collectionEdit, name: e.target.value })} />
        </Dialog>
      )}
      {confirmDelete && (
        <Dialog title="Delete this collection?" onClose={() => setConfirmDelete(null)} width={440}
          footer={<>
            <Button variant="ghost" onClick={() => setConfirmDelete(null)}>Cancel</Button>
            <Button variant="danger" onClick={() => { deleteCollection(confirmDelete); if (scopeCollection === confirmDelete) setScope({ kind: "all" }); setConfirmDelete(null); }}>Delete collection</Button>
          </>}>
          <p className="text-[13px] text-muted">
            “{collections.find((c) => c.id === confirmDelete)?.name}” is removed. The {count({ kind: "collection", id: confirmDelete })} resource(s) in it stay in your library.
          </p>
        </Dialog>
      )}
    </div>
  );
}

function Snippet({ text }: { text: string }) {
  return <>{text.split(/(\u0002[^\u0003]*\u0003)/).map((p, i) => (p.startsWith("\u0002") ? <mark key={i} className="rounded-sm bg-accent/25 px-0.5 text-fg">{p.slice(1, -1)}</mark> : <span key={i}>{p}</span>))}</>;
}

function Row({ r, active, onClick, snippet }: { r: Resource; active: boolean; onClick: () => void; snippet?: string }) {
  const course = useWorkspace((s) => s.courses.find((c) => c.id === r.courseId));
  const K = kindMeta(r.kind);
  return (
    <button onClick={onClick} className={clsx("flex w-full items-start gap-3 px-3 py-2.5 text-left first:rounded-t-xl last:rounded-b-xl", active ? "bg-accent-soft" : "hover:bg-hover")}>
      <K.icon size={18} className="mt-0.5 shrink-0" style={{ color: K.color }} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13.5px] font-medium text-fg">{r.title}</div>
        <div className="truncate text-[12px] text-muted">{byline(r)}</div>
        {snippet && <div className="mt-0.5 line-clamp-2 text-[12px] text-muted"><Snippet text={snippet} /></div>}
        {r.tags.length > 0 && <div className="mt-1 flex flex-wrap gap-1">{r.tags.map((t) => <Badge key={t}>{t}</Badge>)}</div>}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1 text-[11px] text-subtle">
        {course && <span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full" style={{ background: course.color }} />{course.code}</span>}
        {r.blob?.textStatus === "pending" && <span className="inline-flex items-center gap-1"><LoaderCircle size={11} className="animate-spin" /> reading</span>}
        {r.createdAt && <span>{formatDate(r.createdAt, { month: "short", day: "numeric" })}</span>}
      </div>
    </button>
  );
}

function Tile({ r, li, active, onClick }: { r: Resource; li: LibraryInfo | null; active: boolean; onClick: () => void }) {
  const K = kindMeta(r.kind);
  const img = li && r.blob && ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"].includes(r.blob.ext) ? fileUrl(li, r.blob) : null;
  return (
    <button onClick={onClick} className={clsx("flex flex-col overflow-hidden rounded-xl border text-left", active ? "border-accent ring-2 ring-accent/30" : "border-line hover:border-line-strong")}>
      <div className="flex h-28 items-center justify-center bg-surface-2">
        {img ? <img src={img} alt="" loading="lazy" className="h-full w-full object-cover" /> : <K.icon size={34} style={{ color: K.color }} strokeWidth={1.5} />}
      </div>
      <div className="min-w-0 p-2.5">
        <div className="line-clamp-2 text-[13px] font-medium leading-snug">{r.title}</div>
        <div className="mt-0.5 truncate text-[11.5px] text-muted">{byline(r)}</div>
      </div>
    </button>
  );
}

function ImportBanner({ onSelect }: { onSelect: (id: ID) => void }) {
  const { running, progress, report, error, cancel, dismiss } = useImport();
  const [details, setDetails] = useState(false);
  const total = progress?.total ?? 0;
  const pct = total ? Math.round(((progress?.done ?? 0) / total) * 100) : 0;
  const first = useRef<ID | null>(null);
  first.current = report?.added[0]?.id ?? null;

  if (running) {
    return (
      <div className="mx-7 mb-3 flex items-center gap-3 rounded-xl border border-line bg-surface-2 px-4 py-2.5">
        <LoaderCircle size={16} className="shrink-0 animate-spin text-accent" />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2 text-[13px]">
            <span className="font-medium">{total ? `Adding ${Math.min((progress?.done ?? 0) + 1, total)} of ${total}` : "Waiting for your selection…"}</span>
            {progress?.name && <span className="truncate text-[12px] text-subtle">{progress.name}</span>}
          </div>
          {total > 0 && <Progress value={pct} className="mt-1.5" />}
        </div>
        <Button size="sm" variant="ghost" onClick={cancel}>Stop</Button>
      </div>
    );
  }
  if (error) {
    return (
      <div className="mx-7 mb-3 flex items-center gap-3 rounded-xl bg-danger/10 px-4 py-2.5 text-[13px] text-danger">
        Could not add the files: {error}
        <IconButton icon={X} label="Dismiss" className="ml-auto" onClick={dismiss} />
      </div>
    );
  }
  if (!report) return null;
  const problems = report.duplicates.length + report.failed.length + (report.overLimit ? 1 : 0);
  return (
    <div className="mx-7 mb-3 flex items-center gap-3 rounded-xl border border-success/40 bg-success/10 px-4 py-2.5 text-[13px]">
      <span>
        <b>{report.added.length}</b> added{report.cancelled ? " (stopped)" : ""}
        {report.duplicates.length > 0 && <> · {report.duplicates.length} already in the library</>}
        {report.failed.length > 0 && <> · {report.failed.length} could not be added</>}
        {report.added.length > 0 && <span className="text-muted"> · their text is read for search in the background</span>}
      </span>
      <div className="ml-auto flex gap-1">
        {report.added.length > 0 && <Button size="sm" variant="ghost" onClick={() => first.current && onSelect(first.current)}>Show</Button>}
        {problems > 0 && <Button size="sm" variant="ghost" onClick={() => setDetails(true)}>Details</Button>}
        <IconButton icon={X} label="Dismiss" onClick={dismiss} />
      </div>
      {details && (
        <Dialog title="Import details" onClose={() => setDetails(false)} width={560}>
          {report.duplicates.length > 0 && (
            <>
              <h3 className="mb-1 text-[13px] font-semibold">Already in your library (not added again)</h3>
              <ul className="mb-4 space-y-1 text-[12.5px]">
                {report.duplicates.map((d, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="truncate text-muted">{d.name}</span>
                    <span className="shrink-0">→ {d.inTrash ? <i>{d.title} (in the Trash)</i> : <button className="text-accent hover:underline" onClick={() => { setDetails(false); onSelect(d.resourceId); }}>{d.title}</button>}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {report.failed.length > 0 && (
            <>
              <h3 className="mb-1 text-[13px] font-semibold">Not added</h3>
              <ul className="mb-4 space-y-1 text-[12.5px]">{report.failed.map((f, i) => <li key={i}><span className="text-fg">{f.name}</span> <span className="text-muted">— {f.reason}</span></li>)}</ul>
            </>
          )}
          {report.overLimit > 0 && <p className="text-[12.5px] text-muted">{report.overLimit} more file(s) were left out: one import adds at most 5,000 files. Add the rest in another import.</p>}
        </Dialog>
      )}
    </div>
  );
}
