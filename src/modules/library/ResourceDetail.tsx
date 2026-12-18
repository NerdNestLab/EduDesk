import clsx from "clsx";
import { BookOpenText, ExternalLink, FileWarning, FlaskConical, FolderOpen, LoaderCircle, Pencil, RefreshCw, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button, Field, IconButton, inputClass, textareaClass } from "@/components/ui";
import { api, errorMessage, isDesktop, type LibraryInfo } from "@/core/data/backend";
import { useWorkspace } from "@/core/data/store";
import { moveToTrash } from "@/core/data/trash";
import type { Citation, Resource } from "@/core/data/types";
import { CITE_STYLES, citationOf, formatReference, resourceKindFor, type CiteStyle } from "@/core/library/cite";
import { useUI } from "@/core/state/ui";
import { formatDate } from "@/core/util/format";
import { showToast } from "@/shell/Toasts";
import { normalizeDoi } from "./AddReferenceDialog";
import { CitationFields } from "./CitationFields";
import { CopyButton, ReferenceText } from "./ReferenceText";
import { KINDS, fileUrl, formatBytes, kindMeta, libraryInfo, previewKind } from "./meta";

const TEXT_STATUS: Record<string, string> = {
  pending: "Reading the text for search…",
  done: "Its text is searchable.",
  none: "This kind of file has no text to search; it is found by its title, tags and notes.",
  failed: "EduDesk could not read text from this file; it is found by its title, tags and notes.",
};

export function ResourceDetail({ resource, style, onStyle, onClose }: {
  resource: Resource; style: CiteStyle; onStyle: (s: CiteStyle) => void; onClose: () => void;
}) {
  const courses = useWorkspace((s) => s.courses);
  const collections = useWorkspace((s) => s.collections);
  const lessons = useWorkspace((s) => s.lessons);
  const allTags = useWorkspace((s) => s.resources).flatMap((r) => r.tags);
  const saveResources = useWorkspace((s) => s.saveResources);
  const navigate = useUI((s) => s.navigate);
  const enabled = useUI((s) => s.enabledModules);
  const [editing, setEditing] = useState(false);
  const [looking, setLooking] = useState(false);
  const r = resource;
  // AI modules work from the file's text: offered for stored files EduDesk can read.
  const readable = isDesktop && !!r.blob && r.blob.textStatus !== "none" && enabled.includes("ai-assistant");
  const save = (patch: Partial<Resource>) => saveResources([{ ...r, ...patch }]);
  const citation = citationOf(r);
  const usedIn = lessons.filter((l) => l.resources.some((x) => x.resourceId === r.id));
  const K = kindMeta(r.kind);

  const setCitation = (c: Citation) => {
    const doi = normalizeDoi(c.DOI as string | undefined);
    save({ citation: c, doi, url: (c.URL as string | undefined)?.trim() || null, ...(c.title?.trim() ? { title: c.title.trim() } : {}) });
  };

  const lookup = async () => {
    const q = r.doi ?? r.url;
    if (!q) return;
    setLooking(true);
    try {
      const found = await api.lookupCitation(q);
      save({
        citation: found.citation, doi: found.doi ?? r.doi, url: r.url ?? found.url,
        ...(r.blob ? {} : { kind: resourceKindFor(found.citation.type as string | undefined) }),
        ...(found.citation.title ? { title: found.citation.title } : {}),
      });
      showToast({ message: "Citation details updated." });
    } catch (e) {
      showToast({ message: errorMessage(e) });
    } finally {
      setLooking(false);
    }
  };

  return (
    <aside className="flex w-[min(400px,40%)] shrink-0 flex-col border-l border-line bg-surface">
      <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
        <K.icon size={17} style={{ color: K.color }} />
        <span className="text-[12px] font-medium text-muted">{K.label}{r.blob?.ext ? ` · .${r.blob.ext}` : ""}</span>
        <IconButton icon={X} label="Close details" className="ml-auto" onClick={onClose} />
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        <Preview resource={r} />

        <div className="flex flex-wrap gap-2">
          {r.blob && (
            <Button icon={FolderOpen} disabled={!isDesktop} title={isDesktop ? "Opens a read-only copy; the library's copy never changes" : "Works in the desktop app"}
              onClick={() => void api.openResource(r.id).catch((e) => showToast({ message: errorMessage(e) }))}>
              Open file
            </Button>
          )}
          {r.url && (
            <Button icon={ExternalLink} disabled={!isDesktop} onClick={() => void api.openUrl(r.url!).catch((e) => showToast({ message: errorMessage(e) }))}>
              Visit link
            </Button>
          )}
          {(r.doi || r.url) && (
            <Button icon={looking ? LoaderCircle : RefreshCw} disabled={!isDesktop || looking} onClick={() => void lookup()}
              title="Fill in the citation from the DOI or web address">
              {looking ? "Looking up…" : r.citation ? "Look up again" : "Look up details"}
            </Button>
          )}
          {readable && enabled.includes("research-to-lesson") && (
            <Button icon={FlaskConical} title="Research → Lesson: a lesson, journal-club guide or case study from this paper"
              onClick={() => navigate("research-to-lesson", { resourceId: r.id })}>
              Make a lesson
            </Button>
          )}
          {readable && enabled.includes("textbook-to-curriculum") && (
            <Button icon={BookOpenText} title="Textbook → Curriculum: units and class sessions from this book"
              onClick={() => navigate("textbook-to-curriculum", { resourceId: r.id })}>
              Plan units
            </Button>
          )}
        </div>

        <Field label="Title"><input className={inputClass} value={r.title} onChange={(e) => save({ title: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Kind">
            <select className={inputClass} value={r.kind} onChange={(e) => save({ kind: e.target.value as Resource["kind"] })}>
              {KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
            </select>
          </Field>
          <Field label="Course">
            <select className={inputClass} value={r.courseId ?? ""} onChange={(e) => save({ courseId: e.target.value || null })}>
              <option value="">No course</option>
              {courses.filter((c) => !c.archived || c.id === r.courseId).map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
            </select>
          </Field>
        </div>

        <TagEditor tags={r.tags} suggestions={allTags} onChange={(tags) => save({ tags })} />

        {collections.length > 0 && (
          <Field label="Collections">
            <div className="flex flex-wrap gap-1.5">
              {collections.map((c) => {
                const on = r.collectionIds.includes(c.id);
                return (
                  <button key={c.id} aria-pressed={on}
                    onClick={() => save({ collectionIds: on ? r.collectionIds.filter((x) => x !== c.id) : [...r.collectionIds, c.id] })}
                    className={clsx("rounded-full border px-2.5 py-0.5 text-[12px]", on ? "border-accent bg-accent-soft text-accent" : "border-line text-muted hover:border-line-strong")}>
                    {c.name}
                  </button>
                );
              })}
            </div>
          </Field>
        )}

        <div className="rounded-xl border border-line p-3">
          <div className="mb-2 flex items-center gap-1">
            <span className="text-[12px] font-semibold">Citation</span>
            <div className="ml-auto flex rounded-md border border-line p-0.5">
              {CITE_STYLES.map((s) => (
                <button key={s.id} onClick={() => onStyle(s.id)} className={clsx("rounded px-2 py-0.5 text-[11px] font-medium", style === s.id ? "bg-surface-2 text-fg shadow-sm" : "text-muted")}>{s.label}</button>
              ))}
            </div>
            <CopyButton list={[formatReference(citation, style)]} />
            <IconButton icon={Pencil} label={editing ? "Hide details" : "Edit citation details"} active={editing} onClick={() => setEditing(!editing)} />
          </div>
          <p className="text-[13px] leading-relaxed"><ReferenceText segments={formatReference(citation, style)} /></p>
          {!r.citation && <p className="mt-1.5 text-[11.5px] text-subtle">No citation details yet: add the authors, date and source so it cites properly.</p>}
          {editing && <div className="mt-3 border-t border-line pt-3"><CitationFields value={r.citation ?? citation} onChange={setCitation} /></div>}
        </div>

        <Field label="Notes"><textarea className={textareaClass} rows={3} value={r.notes} placeholder="How you use it, pages to assign, ideas…" onChange={(e) => save({ notes: e.target.value })} /></Field>

        {usedIn.length > 0 && (
          <Field label={`Used in ${usedIn.length} lesson${usedIn.length > 1 ? "s" : ""}`}>
            <ul className="space-y-1">
              {usedIn.map((l) => {
                const c = courses.find((x) => x.id === l.courseId);
                return (
                  <li key={l.id}>
                    <button onClick={() => navigate("lessons", { lessonId: l.id })} className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[13px] hover:bg-hover">
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: c?.color }} />
                      <span className="truncate">{l.title}</span>
                      <span className="ml-auto shrink-0 text-[11px] text-subtle">{c?.code}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </Field>
        )}

        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]">
          {r.originalName && <><dt className="text-subtle">File</dt><dd className="truncate" title={r.originalName}>{r.originalName}</dd></>}
          {r.blob && <><dt className="text-subtle">Size</dt><dd>{formatBytes(r.blob.sizeBytes)}</dd></>}
          {r.createdAt && <><dt className="text-subtle">Added</dt><dd>{formatDate(r.createdAt, { year: "numeric", month: "short", day: "numeric" })}</dd></>}
          {r.blob && <><dt className="text-subtle">Search</dt><dd>{TEXT_STATUS[r.blob.textStatus]}</dd></>}
        </dl>

        <Button variant="danger" icon={Trash2} onClick={() => void moveToTrash("resource", r.id)}>Move to Trash</Button>
      </div>
    </aside>
  );
}

function Preview({ resource }: { resource: Resource }) {
  const [li, setLi] = useState<LibraryInfo | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  const kind = previewKind(resource.blob);
  const blob = resource.blob;
  useEffect(() => { void libraryInfo().then(setLi); }, []);
  useEffect(() => {
    setText(null);
    setBroken(false);
    if (isDesktop && kind === "text" && blob?.textStatus === "done") void api.resourceText(resource.id).then(setText, () => setText(null));
  }, [resource.id, kind, blob?.textStatus]);

  const src = useMemo(() => (li && blob ? fileUrl(li, blob) : null), [li, blob]);
  if (!blob) return null;
  if (!isDesktop) return <div className="rounded-xl bg-surface-2 p-6 text-center text-[12.5px] text-muted">Previews work in the desktop app.</div>;
  if (broken) {
    return (
      <div className="flex items-center gap-2 rounded-xl bg-danger/10 p-3 text-[12.5px] text-danger">
        <FileWarning size={16} className="shrink-0" /> The stored copy of this file cannot be shown. If it went missing, add the file again to restore it.
      </div>
    );
  }
  if (kind === "image" && src) return <img src={src} alt="" onError={() => setBroken(true)} className="max-h-72 w-full rounded-xl border border-line bg-surface-2 object-contain" />;
  if (kind === "pdf" && src) return <iframe src={src} title="PDF preview" className="h-[420px] w-full rounded-xl border border-line bg-white" />;
  if (kind === "audio" && src) return <audio controls src={src} onError={() => setBroken(true)} className="w-full" />;
  if (kind === "video" && src) return <video controls src={src} onError={() => setBroken(true)} className="max-h-64 w-full rounded-xl bg-black" />;
  if (kind === "text") {
    if (blob.textStatus === "pending") return <div className="flex items-center gap-2 rounded-xl bg-surface-2 p-4 text-[12.5px] text-muted"><LoaderCircle size={14} className="animate-spin" /> Reading the file…</div>;
    if (text) {
      return (
        <div className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-xl border border-line bg-surface-2 p-3 text-[12px] leading-relaxed text-muted">
          {text}
        </div>
      );
    }
  }
  return <div className="rounded-xl bg-surface-2 p-6 text-center text-[12.5px] text-muted">No preview for this kind of file. Use Open file.</div>;
}

function TagEditor({ tags, suggestions, onChange }: { tags: string[]; suggestions: string[]; onChange: (t: string[]) => void }) {
  const [draft, setDraft] = useState("");
  const add = (t: string) => {
    const v = t.trim();
    if (v && !tags.some((x) => x.toLowerCase() === v.toLowerCase())) onChange([...tags, v]);
    setDraft("");
  };
  const options = [...new Set(suggestions)].filter((s) => !tags.some((t) => t.toLowerCase() === s.toLowerCase())).sort((a, b) => a.localeCompare(b));
  return (
    <Field label="Tags">
      <div className="flex min-h-8.5 flex-wrap items-center gap-1.5 rounded-lg border border-line bg-input px-2 py-1">
        {tags.map((t) => (
          <span key={t} className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[12px] text-accent">
            {t}
            <button aria-label={`Remove tag ${t}`} onClick={() => onChange(tags.filter((x) => x !== t))} className="hover:text-fg"><X size={11} /></button>
          </span>
        ))}
        <input
          list="edudesk-tags"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(draft); }
            else if (e.key === "Backspace" && !draft && tags.length) onChange(tags.slice(0, -1));
          }}
          onBlur={() => draft && add(draft)}
          placeholder={tags.length ? "" : "Add a tag…"}
          aria-label="Add a tag"
          className="min-w-20 flex-1 bg-transparent text-[13px] outline-none"
        />
        <datalist id="edudesk-tags">{options.map((o) => <option key={o} value={o} />)}</datalist>
      </div>
    </Field>
  );
}
