import { useMemo, useState } from "react";
import clsx from "clsx";
import { ChevronDown, ChevronRight, ClipboardPaste, FileUp, Library, Pencil, Plus, Search, Sparkles, Trash2, X } from "lucide-react";
import { Badge, Button, EmptyState, Field, IconButton, inputCls, textareaClass } from "@/components/ui";
import { Dialog } from "@/components/Dialog";
import { api, errorMessage, isDesktop } from "@/core/data/backend";
import { flush, track } from "@/core/data/persist";
import type { Outcome } from "@/core/data/types";
import { showToast } from "@/shell/Toasts";
import { planningApi, previewRemoveFramework, previewRestoreFramework } from "@/core/planning/api";
import { parseStandards } from "@/core/planning/standardsImport";
import type { FrameworkFull, Standard } from "@/core/planning/types";

type Row = Omit<Standard, "links"> & { links: number; key: string };
let rowKey = 0;
const toRow = (s: Omit<Standard, "links"> & { links?: number }): Row => ({ ...s, links: s.links ?? 0, key: `r${rowKey++}` });

function groupsOf<T extends { grouping: string }>(list: T[]): Array<[string, T[]]> {
  const out: Array<[string, T[]]> = [];
  for (const s of list) {
    const last = out[out.length - 1];
    if (last && last[0] === s.grouping) last[1].push(s);
    else out.push([s.grouping, [s]]);
  }
  return out;
}

export function FrameworksTab({ frameworks, reload }: { frameworks: FrameworkFull[]; reload: () => Promise<void> }) {
  const [editing, setEditing] = useState<FrameworkFull | "new" | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());

  const addSample = async () => {
    try {
      await track(() => planningApi.addSampleFramework());
      await reload();
      showToast({ message: "Added a sample framework with 12 invented standards." });
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };
  const trash = async (f: FrameworkFull) => {
    try {
      if (isDesktop) await track(() => api.trash("framework", f.id));
      else previewRemoveFramework(f.id);
      await reload();
      showToast({
        message: `Moved "${f.name}" to the Trash.`,
        action: {
          label: "Undo",
          run: () => {
            void (async () => {
              if (isDesktop) await track(() => api.trashRestore("framework", f.id));
              else previewRestoreFramework(f.id);
              await reload();
            })().catch((e) => showToast({ message: errorMessage(e) }));
          },
        },
      });
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  return (
    <div className="max-w-5xl space-y-3">
      <div className="flex items-center gap-2">
        <p className="flex-1 text-[13px] text-muted">
          Lists of standards your outcomes should meet: a national curriculum, accreditation criteria, your department's goals. Paste them in or open a CSV file.
          They are shared by all courses.
        </p>
        {!frameworks.some((f) => f.isSample) && <Button size="sm" icon={Sparkles} onClick={() => void addSample()}>Add sample framework</Button>}
        <Button size="sm" variant="primary" icon={Plus} onClick={() => setEditing("new")}>New framework</Button>
      </div>
      {frameworks.length === 0 && (
        <EmptyState icon={Library} title="No standards frameworks yet">Create one, or add the sample to try linking outcomes to standards.</EmptyState>
      )}
      {frameworks.map((f) => {
        const isOpen = open.has(f.id);
        const linked = f.standards.filter((s) => s.links > 0).length;
        return (
          <section key={f.id} className="rounded-xl border border-line bg-surface">
            <header className="flex items-center gap-2 px-3 py-2.5">
              <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-expanded={isOpen}
                onClick={() => setOpen((s) => { const n = new Set(s); if (n.has(f.id)) n.delete(f.id); else n.add(f.id); return n; })}>
                {isOpen ? <ChevronDown size={16} className="text-subtle" /> : <ChevronRight size={16} className="text-subtle" />}
                <span className="truncate text-[14px] font-semibold">{f.name}</span>
                {f.isSample && <Badge tone="info">Sample</Badge>}
                <span className="text-[12px] text-subtle">{f.standards.length} standard{f.standards.length === 1 ? "" : "s"} · {linked} linked to outcomes</span>
              </button>
              <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEditing(f)}>Edit</Button>
              <IconButton icon={Trash2} label={`Move ${f.name} to the Trash`} onClick={() => void trash(f)} />
            </header>
            {isOpen && (
              <div className="border-t border-line px-4 py-3 text-[12.5px]">
                {f.description && <p className="mb-2 text-muted">{f.description}</p>}
                {groupsOf(f.standards).map(([g, list], i) => (
                  <div key={`${g}-${i}`} className="mb-2">
                    {g && <h4 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-subtle">{g}</h4>}
                    <ul className="space-y-1">
                      {list.map((s) => (
                        <li key={s.id} className="flex gap-2">
                          <span className="w-16 shrink-0 font-medium">{s.code}</span>
                          <span className="flex-1">{s.text}</span>
                          {s.links > 0 && <span className="shrink-0 text-subtle">{s.links} outcome{s.links === 1 ? "" : "s"}</span>}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })}
      {editing && (
        <FrameworkEditor framework={editing === "new" ? null : editing} onClose={() => setEditing(null)}
          onSaved={async () => { setEditing(null); await reload(); }} onConflict={reload} />
      )}
    </div>
  );
}

function FrameworkEditor({ framework, onClose, onSaved, onConflict }: {
  framework: FrameworkFull | null; onClose: () => void; onSaved: () => Promise<void>; onConflict: () => Promise<void>;
}) {
  const [name, setName] = useState(framework?.name ?? "");
  const [description, setDescription] = useState(framework?.description ?? "");
  const [rows, setRows] = useState<Row[]>(() => (framework?.standards ?? []).map(toRow));
  const [importing, setImporting] = useState(!framework);
  const [busy, setBusy] = useState(false);
  const [confirmLoss, setConfirmLoss] = useState(0);

  const set = (key: string, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const removedLinks = framework ? framework.standards.filter((s) => s.links > 0 && !rows.some((r) => r.id === s.id)).reduce((n, s) => n + s.links, 0) : 0;
  const filled = rows.filter((r) => r.text.trim());

  const save = async (confirmed = false) => {
    if (!name.trim()) { showToast({ message: "Give the framework a name." }); return; }
    if (removedLinks && !confirmed) { setConfirmLoss(removedLinks); return; }
    setBusy(true);
    const input = { name, description, standards: filled.map(({ id, code, text, grouping }) => ({ id, code, text, grouping })) };
    try {
      await track(() => (framework ? planningApi.saveFramework(framework.id, framework.updatedAt, input) : planningApi.createFramework(input)));
      await onSaved();
    } catch (e) {
      showToast({ message: errorMessage(e) });
      if ((e as { code?: string })?.code === "conflict") { await onConflict(); onClose(); }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title={framework ? `Edit ${framework.name}` : "New standards framework"} onClose={onClose} width={860} dismissible={!busy}
      footer={<>
        <span className="mr-auto self-center text-[12px] text-subtle">{filled.length} standard{filled.length === 1 ? "" : "s"}</span>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={busy || !name.trim()} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</Button>
      </>}>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Name"><input className={inputCls()} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. State science standards, grades 9–12" autoFocus /></Field>
        <Field label="Description (optional)"><input className={inputCls()} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Source, version, year" /></Field>
      </div>

      <div className="mt-4 flex items-center gap-2">
        <h3 className="text-[13px] font-semibold">Standards</h3>
        <span className="ml-auto" />
        <Button size="sm" variant={importing ? "secondary" : "ghost"} icon={ClipboardPaste} onClick={() => setImporting((v) => !v)}>Paste or open a list</Button>
        <Button size="sm" variant="ghost" icon={Plus} onClick={() => setRows((rs) => [...rs, toRow({ id: "", code: "", text: "", grouping: rs[rs.length - 1]?.grouping ?? "" })])}>Add standard</Button>
      </div>
      {importing && <ImportBox hasRows={filled.length > 0} onAdd={(list, replace) => {
        const fresh = list.map((s) => toRow({ id: "", ...s }));
        setRows((rs) => (replace ? fresh : [...rs.filter((r) => r.text.trim()), ...fresh]));
        setImporting(false);
      }} />}

      {rows.length === 0 && !importing && <p className="mt-2 text-[13px] text-muted">No standards yet: paste a list or add them one by one.</p>}
      {rows.length > 0 && (
        <table className="mt-2 w-full text-[12.5px]">
          <thead className="text-left text-[11px] uppercase tracking-wider text-subtle">
            <tr><th className="w-40 py-1 font-semibold">Group</th><th className="w-28 py-1 font-semibold">Code</th><th className="py-1 font-semibold">Standard</th><th className="w-10" /></tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.key} className="align-top">
                <td className="py-1 pr-2"><input className={inputCls("h-8 text-[12.5px]")} value={r.grouping} onChange={(e) => set(r.key, { grouping: e.target.value })} aria-label={`Group of standard ${i + 1}`} /></td>
                <td className="py-1 pr-2"><input className={inputCls("h-8 text-[12.5px]")} value={r.code} onChange={(e) => set(r.key, { code: e.target.value })} aria-label={`Code of standard ${i + 1}`} /></td>
                <td className="py-1 pr-2">
                  <textarea className={clsx(textareaClass, "min-h-[32px] py-1 text-[12.5px]")} rows={1} value={r.text} onChange={(e) => set(r.key, { text: e.target.value })} aria-label={`Standard ${i + 1}`} />
                  {r.links > 0 && <span className="text-[11px] text-subtle">Linked to {r.links} outcome{r.links === 1 ? "" : "s"}</span>}
                </td>
                <td className="py-1"><IconButton icon={X} label={`Remove standard ${i + 1}`} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {confirmLoss > 0 && (
        <Dialog title="Remove linked standards?" onClose={() => setConfirmLoss(0)} width={440}
          footer={<><Button variant="ghost" onClick={() => setConfirmLoss(0)}>Keep them</Button><Button variant="danger" onClick={() => { setConfirmLoss(0); void save(true); }}>Remove and save</Button></>}>
          <p className="text-[13px] text-muted">
            The standards you removed have {confirmLoss === 1 ? "1 link" : `${confirmLoss} links`} to course outcomes. Saving deletes {confirmLoss === 1 ? "it" : "them"}.
          </p>
        </Dialog>
      )}
    </Dialog>
  );
}

function ImportBox({ hasRows, onAdd }: { hasRows: boolean; onAdd: (list: Array<{ code: string; text: string; grouping: string }>, replace: boolean) => void }) {
  const [text, setText] = useState("");
  const parsed = useMemo(() => parseStandards(text), [text]);
  const open = async () => {
    try {
      const f = await api.openTextFile("CSV or text", "csv");
      if (f) setText(f.contents);
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };
  return (
    <div className="mt-2 rounded-xl border border-line bg-surface-2/50 p-3">
      <textarea className={clsx(textareaClass, "h-36 font-mono text-[12px]")} value={text} onChange={(e) => setText(e.target.value)} aria-label="Standards to read"
        placeholder={"Paste from a document, web page or spreadsheet, one standard per line:\n\nLife science:\nLS.1 Explain how the structures of cells carry out the functions of life.\nLS.2 Describe how cells obtain, transform and use energy."} />
      <div className="mt-2 flex items-center gap-2">
        {isDesktop && <Button size="sm" variant="ghost" icon={FileUp} onClick={() => void open()}>Open a CSV file…</Button>}
        <span className="text-[12px] text-muted">
          {text.trim() ? `${parsed.standards.length} standard${parsed.standards.length === 1 ? "" : "s"} read${parsed.standards.filter((s) => s.code).length ? `, ${parsed.standards.filter((s) => s.code).length} with a code` : ""}${parsed.skipped ? `; ${parsed.skipped} row${parsed.skipped === 1 ? "" : "s"} without text skipped` : ""}.` : "Codes, groups (a line ending in \":\") and spreadsheet columns are recognised."}
        </span>
        <span className="ml-auto" />
        {hasRows && <Button size="sm" disabled={!parsed.standards.length} onClick={() => onAdd(parsed.standards, true)}>Replace all</Button>}
        <Button size="sm" variant="primary" disabled={!parsed.standards.length} onClick={() => onAdd(parsed.standards, false)}>{hasRows ? "Add to the end" : "Use these"}</Button>
      </div>
      {parsed.standards.length > 0 && (
        <ul className="mt-2 max-h-32 overflow-y-auto text-[12px] text-muted">
          {parsed.standards.slice(0, 8).map((s, i) => <li key={i}><span className="text-subtle">{s.grouping && `${s.grouping} · `}</span><b className="font-medium text-fg">{s.code}</b> {s.text}</li>)}
          {parsed.standards.length > 8 && <li className="text-subtle">…and {parsed.standards.length - 8} more</li>}
        </ul>
      )}
    </div>
  );
}

export function LinkStandardsDialog({ outcome, frameworks, linked, onClose, onSaved }: {
  outcome: Outcome; frameworks: FrameworkFull[]; linked: string[]; onClose: () => void; onSaved: () => void;
}) {
  const [chosen, setChosen] = useState<Set<string>>(new Set(linked));
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const q = query.trim().toLowerCase();
  const match = (s: Standard) => !q || `${s.code} ${s.text} ${s.grouping}`.toLowerCase().includes(q);
  const save = async () => {
    setBusy(true);
    try {
      // The outcome may have been added a moment ago: make sure it is saved first.
      await flush();
      await track(() => planningApi.setLinks(outcome.id, [...chosen]));
      onSaved();
    } catch (e) {
      showToast({ message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title={`Standards for ${outcome.code || "this outcome"}`} onClose={onClose} width={640}
      footer={<>
        <span className="mr-auto self-center text-[12px] text-subtle">{chosen.size} chosen</span>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</Button>
      </>}>
      <p className="mb-2 text-[12.5px] text-muted">{outcome.text}</p>
      <label className="relative block">
        <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-subtle" />
        <input className={inputCls("pl-8")} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a standard" aria-label="Find a standard" autoFocus />
      </label>
      <div className="mt-3 space-y-3">
        {frameworks.map((f) => {
          const list = f.standards.filter(match);
          if (!list.length) return null;
          return (
            <div key={f.id}>
              <h4 className="mb-1 text-[12px] font-semibold">{f.name}</h4>
              {groupsOf(list).map(([g, items], i) => (
                <div key={`${g}-${i}`} className="mb-1.5">
                  {g && <div className="text-[11px] font-semibold uppercase tracking-wider text-subtle">{g}</div>}
                  {items.map((s) => (
                    <label key={s.id} className="flex cursor-pointer items-start gap-2 rounded-md px-1.5 py-1 text-[12.5px] hover:bg-hover">
                      <input type="checkbox" className="mt-0.5" checked={chosen.has(s.id)}
                        onChange={() => setChosen((c) => { const n = new Set(c); if (n.has(s.id)) n.delete(s.id); else n.add(s.id); return n; })} />
                      <span className="w-14 shrink-0 font-medium">{s.code}</span>
                      <span>{s.text}</span>
                    </label>
                  ))}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </Dialog>
  );
}
