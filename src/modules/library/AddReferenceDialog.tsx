import { AlertTriangle, LoaderCircle, Search, WifiOff } from "lucide-react";
import { useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Button, Field, inputClass } from "@/components/ui";
import { api, errorCode, errorMessage, isDesktop } from "@/core/data/backend";
import { newId } from "@/core/data/ids";
import { useWorkspace } from "@/core/data/store";
import type { Citation, ID, Resource } from "@/core/data/types";
import { formatReference, resourceKindFor } from "@/core/library/cite";
import { CitationFields } from "./CitationFields";
import { ReferenceText } from "./ReferenceText";

const DOI_RE = /10\.\d{4,9}\/\S+/i;

/** Normalise a DOI the way the database does: lower-case, without the doi.org prefix. */
export function normalizeDoi(input: string | undefined | null): string | null {
  const m = input ? DOI_RE.exec(input.trim()) : null;
  return m ? m[0].replace(/[.,;)]+$/, "").toLowerCase() : null;
}

/** An item already in the library with this DOI or web address. */
export function findDuplicate(resources: Resource[], doi: string | null, url: string | null, except?: ID): Resource | undefined {
  const u = url?.trim().replace(/\/+$/, "").toLowerCase();
  return resources.find((r) => r.id !== except && ((doi && r.doi === doi) || (u && r.url?.replace(/\/+$/, "").toLowerCase() === u)));
}

/**
 * Add a reference: paste a DOI or web address and EduDesk fills in the details, or type them.
 * Offline (or when a lookup finds nothing) it goes straight to the form with what was pasted.
 */
export function AddReferenceDialog({ courseId, collectionId, onClose, onAdded }: {
  courseId: ID | null; collectionId: ID | null; onClose: () => void; onAdded: (r: Resource) => void;
}) {
  const resources = useWorkspace((s) => s.resources);
  const courses = useWorkspace((s) => s.courses);
  const saveResources = useWorkspace((s) => s.saveResources);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "offline" | "warn"; text: string } | null>(null);
  const [citation, setCitation] = useState<Citation | null>(null);
  const [cid, setCid] = useState<ID | "">(courseId ?? "");

  const doi = normalizeDoi(citation?.DOI ?? null);
  const url = (citation?.URL as string | undefined)?.trim() || null;
  const duplicate = citation ? findDuplicate(resources, doi, url) : undefined;

  const manual = (from = input.trim()) => {
    const d = normalizeDoi(from);
    setCitation({ type: d ? "article-journal" : /^https?:\/\//.test(from) ? "webpage" : "article-journal", ...(d ? { DOI: d } : {}), ...(!d && /^https?:\/\//.test(from) ? { URL: from } : {}) });
  };

  const lookup = async () => {
    const q = input.trim();
    if (!q) return;
    setBusy(true);
    setNotice(null);
    try {
      const found = await api.lookupCitation(q);
      setCitation({ ...found.citation, ...(found.url && !found.citation.URL ? { URL: found.url } : {}) });
      if (found.source === "page") setNotice({ tone: "warn", text: "Read from the page's own tags. Check the authors and date before citing it." });
    } catch (e) {
      const offline = errorCode(e) === "offline";
      setNotice({ tone: offline ? "offline" : "warn", text: offline ? "You seem to be offline. Fill in the details by hand; you can look them up later." : errorMessage(e) });
      manual(q);
    } finally {
      setBusy(false);
    }
  };

  const add = () => {
    if (!citation?.title?.trim()) return;
    const r: Resource = {
      id: newId("res"), title: citation.title.trim(), kind: url && !doi && citation.type === "webpage" ? "webpage" : resourceKindFor(citation.type),
      courseId: cid || null, blob: null, originalName: null, url, doi, citation: { ...citation, ...(doi ? { DOI: doi } : {}) },
      notes: "", tags: [], collectionIds: collectionId ? [collectionId] : [], createdAt: "", updatedAt: "",
    };
    saveResources([r]);
    onAdded(r);
    onClose();
  };

  return (
    <Dialog
      title="Add a reference"
      width={680}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!citation?.title?.trim()} onClick={add}>Add to library</Button>
        </>
      }
    >
      <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void lookup(); }}>
        <div className="flex-1">
          <Field label="DOI or web address" hint={isDesktop ? "EduDesk asks doi.org (or the page itself) for the details. Nothing else is sent." : "Looking up details works in the desktop app. Here, fill them in by hand."}>
            <input autoFocus className={inputClass} value={input} onChange={(e) => setInput(e.target.value)} placeholder="10.1126/science.1225829 or https://…" />
          </Field>
        </div>
        <Button type="submit" icon={busy ? LoaderCircle : Search} disabled={!isDesktop || busy || !input.trim()}>{busy ? "Looking up…" : "Look up"}</Button>
      </form>
      {!citation && (
        <button className="mt-2 text-[12.5px] font-medium text-accent hover:underline" onClick={() => manual()}>Enter the details by hand</button>
      )}

      {notice && (
        <div className={`mt-3 flex items-start gap-2 rounded-lg px-3 py-2 text-[12.5px] ${notice.tone === "offline" ? "bg-warning/10 text-warning" : "bg-hover text-muted"}`}>
          {notice.tone === "offline" ? <WifiOff size={15} className="mt-px shrink-0" /> : <AlertTriangle size={15} className="mt-px shrink-0" />}
          {notice.text}
        </div>
      )}

      {citation && (
        <div className="mt-4 space-y-4">
          {duplicate && (
            <div className="flex items-start gap-2 rounded-lg bg-warning/10 px-3 py-2 text-[12.5px] text-warning">
              <AlertTriangle size={15} className="mt-px shrink-0" />
              <span>Already in your library: <b>{duplicate.title}</b>. Adding it again makes a second copy.</span>
            </div>
          )}
          {citation.title && (
            <div className="rounded-lg border border-line bg-surface-2 px-3 py-2.5 text-[13px] leading-relaxed">
              <ReferenceText segments={formatReference(citation, "apa")} />
            </div>
          )}
          <CitationFields value={citation} onChange={setCitation} />
          <Field label="Course">
            <select className={inputClass} value={cid} onChange={(e) => setCid(e.target.value)}>
              <option value="">Not filed under a course</option>
              {courses.filter((c) => !c.archived).map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
            </select>
          </Field>
        </div>
      )}
    </Dialog>
  );
}
