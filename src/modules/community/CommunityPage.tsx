import clsx from "clsx";
import {
  BookOpenCheck, CircleCheck, Download, ExternalLink, Globe, Info, KeyRound, LoaderCircle, PackageOpen, Plus, Puzzle,
  RefreshCw, Search, ShieldCheck, Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Badge, Button, Card, EmptyState, Field, inputCls, PageHeader, Progress as Bar } from "@/components/ui";
import { communityApi } from "@/core/community/api";
import { addressProblem, downloadState, EMPTY_FILTER, facet, filterEntries, KIND_LABEL, progressLabel } from "@/core/community/logic";
import type { EntryFilter, Got, Library, LibraryEntry, LibraryPreview, Progress } from "@/core/community/types";
import { errorMessage, isDesktop } from "@/core/data/backend";
import { formatBytes } from "@/core/packages/logic";
import { useIsEnabled, useUI } from "@/core/state/ui";
import { ImportPreview } from "@/modules/packages/PackagesPage";
import { InstallDialog } from "@/modules/plugins/PluginsPage";
import { showToast } from "@/shell/Toasts";

const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
};

export function CommunityPage() {
  const [libraries, setLibraries] = useState<Library[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [got, setGot] = useState<{ got: Got; title: string } | null>(null);

  const reload = useCallback(async () => {
    try {
      const list = await communityApi.list();
      setLibraries(list);
      setSelected((s) => (s && list.some((l) => l.id === s) ? s : list[0]?.id ?? null));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  const library = libraries?.find((l) => l.id === selected) ?? null;

  if (got?.got.kind === "package") {
    return (
      <div className="mx-auto max-w-[1080px] px-6 py-6">
        <PageHeader eyebrow="Community Library" title={`Import “${got.title}”`} subtitle="The download matched the library's signed checksum and every part of the package was checked. Nothing is added until you import it." />
        <ImportPreview preview={got.got.preview} onCancel={() => setGot(null)} onDone={() => { setGot(null); void reload(); }} />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1080px] px-6 py-6">
      <PageHeader
        eyebrow="Module · preview"
        title="Community Library"
        subtitle="Course packages and plugins shared by your school or colleagues. You add a library by its address; EduDesk checks its signature and every download before anything is added."
        actions={<Button variant="primary" icon={Plus} disabled={!isDesktop} onClick={() => setAdding(true)}>Add a library…</Button>}
      />
      {!isDesktop && (
        <p className="mb-4 flex items-center gap-2 rounded-lg border border-warning/30 bg-warning/8 px-3 py-2 text-[13px] text-warning">
          <Info size={15} /> Libraries are reached from the desktop app.
        </p>
      )}
      {error && <p className="mb-4 text-[13px] text-danger">{error}</p>}

      {!libraries ? (
        <p className="text-[13px] text-muted">Loading…</p>
      ) : libraries.length === 0 ? (
        <EmptyState
          icon={Globe}
          title="No library yet"
          action={isDesktop ? <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>Add a library…</Button> : undefined}
        >
          EduDesk comes with no library. A school, a department or a colleague can host one on any web server; ask them for its address.
          EduDesk goes online only when you add, refresh or download.
        </EmptyState>
      ) : (
        <div className="space-y-4">
          {libraries.length > 1 && (
            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Libraries">
              {libraries.map((l) => (
                <button
                  key={l.id}
                  role="tab"
                  aria-selected={l.id === selected}
                  onClick={() => setSelected(l.id)}
                  className={clsx(
                    "rounded-full border px-3 py-1 text-[13px]",
                    l.id === selected ? "border-accent bg-accent-soft text-accent" : "border-line text-muted hover:text-fg",
                  )}
                >
                  {l.name} <span className="text-subtle">· {l.entries.length}</span>
                </button>
              ))}
            </div>
          )}
          {library && <LibraryView key={library.id} library={library} reload={reload} onGot={(g, title) => setGot({ got: g, title })} />}
        </div>
      )}

      {adding && <AddDialog onClose={() => setAdding(false)} onAdded={async (l) => { setAdding(false); await reload(); setSelected(l.id); }} />}
      {got?.got.kind === "plugin" && (
        <PluginInstall got={got.got} onClose={() => setGot(null)} onInstalled={async () => { setGot(null); await reload(); }} />
      )}
    </div>
  );
}

// ───────────── adding a library ─────────────

function AddDialog({ onClose, onAdded }: { onClose: () => void; onAdded: (l: Library) => Promise<void> }) {
  const [address, setAddress] = useState("");
  const [checked, setChecked] = useState<LibraryPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problem = addressProblem(address);

  const check = async () => {
    setBusy(true);
    setError(null);
    try {
      setChecked(await communityApi.check(address.trim()));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const add = async () => {
    if (!checked) return;
    setBusy(true);
    try {
      const l = await communityApi.add(checked.publicKey);
      showToast({ message: `Added ${l.name}.` });
      await onAdded(l);
    } catch (e) {
      setError(errorMessage(e));
      setChecked(null);
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={checked ? `Add ${checked.name}?` : "Add a library"}
      onClose={onClose}
      width={580}
      footer={
        <>
          <Button onClick={checked ? () => setChecked(null) : onClose} disabled={busy}>{checked ? "Back" : "Cancel"}</Button>
          {checked ? (
            !checked.already && (
              <Button variant="primary" icon={busy ? LoaderCircle : ShieldCheck} disabled={busy} onClick={() => void add()}>
                I trust it: add the library
              </Button>
            )
          ) : (
            <Button variant="primary" icon={busy ? LoaderCircle : Search} disabled={busy || !!problem} onClick={() => void check()}>
              {busy ? "Checking…" : "Check it"}
            </Button>
          )}
        </>
      }
    >
      {!checked ? (
        <form className="space-y-3 text-[13px]" onSubmit={(e) => { e.preventDefault(); if (!problem && !busy) void check(); }}>
          <Field label="Library address" hint="For example library.myschool.org/science. EduDesk adds https:// and index.json when they are missing.">
            <input
              autoFocus
              className={inputCls("w-full")}
              placeholder="https://"
              value={address}
              spellCheck={false}
              onChange={(e) => { setAddress(e.target.value); setError(null); }}
            />
          </Field>
          <p className="text-[12px] text-muted">
            EduDesk reads the library's index and its signature. Nothing about you or your courses is sent, and nothing is added yet.
          </p>
          {error && <p role="alert" className="text-[12px] text-danger">{error}</p>}
        </form>
      ) : (
        <div className="space-y-3 text-[13px]">
          <div>
            <div className="font-semibold text-fg">{checked.name}</div>
            {checked.description && <p className="mt-0.5 text-fg">{checked.description}</p>}
            <p className="mt-1 text-[12px] text-subtle">
              {checked.address}
              {checked.homepage && <> · {checked.homepage}</>}
            </p>
            <p className="mt-1 text-[12px] text-muted">
              {checked.packages} course package{checked.packages === 1 ? "" : "s"}, {checked.plugins} plugin{checked.plugins === 1 ? "" : "s"} · updated {when(checked.updated)}
            </p>
          </div>
          <div className="rounded-lg border border-line bg-surface-2 px-3 py-2 text-[12px] text-muted">
            <div className="flex items-center gap-1.5 font-medium text-fg"><KeyRound size={13} /> Its signature checks out.</div>
            <span className="mt-1 block font-mono text-[11px] text-fg">Library key: {checked.fingerprint}</span>
            <span className="mt-1 block">
              If whoever runs the library can tell you its key, compare it now. EduDesk remembers this key and refuses any later index signed by another one.
            </span>
          </div>
          {checked.already ? (
            <p className="flex items-center gap-2 text-info"><Info size={14} /> This library is already in your list.</p>
          ) : (
            <p className="text-[12px] text-muted">
              Add it only if you trust who runs it. Each package or plugin is still checked and shown to you before anything is added.
            </p>
          )}
          {error && <p role="alert" className="text-[12px] text-danger">{error}</p>}
        </div>
      )}
    </Dialog>
  );
}

// ───────────── one library ─────────────

function LibraryView({ library: l, reload, onGot }: { library: Library; reload: () => Promise<void>; onGot: (g: Got, title: string) => void }) {
  const [filter, setFilter] = useState<EntryFilter>(EMPTY_FILTER);
  const [busy, setBusy] = useState<"refresh" | null>(null);
  const [removing, setRemoving] = useState(false);
  const [getting, setGetting] = useState<string | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const subjects = useMemo(() => facet(l.entries, "subjects"), [l.entries]);
  const levels = useMemo(() => facet(l.entries, "levels"), [l.entries]);
  const shown = useMemo(() => filterEntries(l.entries, filter), [l.entries, filter]);
  const hasPlugins = l.entries.some((e) => e.kind === "plugin");

  useEffect(() => {
    let stop: (() => void) | undefined;
    let live = true;
    void communityApi.onProgress((p) => setProgress(p)).then((u) => { if (live) stop = u; else u(); });
    return () => { live = false; stop?.(); };
  }, []);

  const refresh = async () => {
    setBusy("refresh");
    try {
      const fresh = await communityApi.refresh(l.id);
      await reload();
      showToast({ message: `${fresh.name} is up to date.` });
    } catch (e) {
      showToast({ message: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };

  const get = async (e: LibraryEntry) => {
    setGetting(e.id);
    setProgress(null);
    try {
      const g = await communityApi.get(l.id, e.id);
      onGot(g, e.title);
    } catch (err) {
      showToast({ message: errorMessage(err) });
    } finally {
      setGetting(null);
      setProgress(null);
    }
  };

  const remove = async () => {
    try {
      await communityApi.remove(l.id);
      setRemoving(false);
      showToast({ message: `Removed ${l.name}. What you imported or installed from it stays.` });
      await reload();
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  return (
    <>
      <Card
        title={l.name}
        icon={Globe}
        actions={
          <>
            <Button size="sm" variant="ghost" icon={busy ? LoaderCircle : RefreshCw} disabled={!!busy || !isDesktop} onClick={() => void refresh()}>
              {busy ? "Checking…" : "Refresh"}
            </Button>
            <Button size="sm" variant="ghost" icon={Trash2} disabled={!isDesktop} onClick={() => setRemoving(true)}>Remove</Button>
          </>
        }
      >
        <div className="space-y-1 text-[13px]">
          {l.description && <p className="text-fg">{l.description}</p>}
          <p className="text-[12px] text-subtle">
            {l.address}
            {l.homepage && (
              <> · <span className="inline-flex items-center gap-0.5">{l.homepage}<ExternalLink size={11} /></span></>
            )}
          </p>
          <p className="text-[12px] text-muted">
            Index from {when(l.updated)} · checked {when(l.fetchedAt)} · <span className="font-mono text-[11px]">key {l.fingerprint}</span>
          </p>
          {l.problem && <p role="alert" className="text-[12px] text-danger">{l.problem} Refresh the library to fetch it again.</p>}
        </div>
      </Card>

      {l.entries.length > 0 && (
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Search">
            <input
              className={inputCls("w-64")}
              placeholder="Title, subject, author…"
              value={filter.text}
              onChange={(e) => setFilter({ ...filter, text: e.target.value })}
            />
          </Field>
          {hasPlugins && (
            <Field label="Kind">
              <select className={inputCls("w-44")} value={filter.kind} onChange={(e) => setFilter({ ...filter, kind: e.target.value as EntryFilter["kind"] })}>
                <option value="all">Everything</option>
                <option value="package">Course packages</option>
                <option value="plugin">Plugins</option>
              </select>
            </Field>
          )}
          {subjects.length > 0 && (
            <Field label="Subject">
              <select className={inputCls("w-44")} value={filter.subject} onChange={(e) => setFilter({ ...filter, subject: e.target.value })}>
                <option value="">All subjects</option>
                {subjects.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </Field>
          )}
          {levels.length > 0 && (
            <Field label="Level">
              <select className={inputCls("w-40")} value={filter.level} onChange={(e) => setFilter({ ...filter, level: e.target.value })}>
                <option value="">All levels</option>
                {levels.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </Field>
          )}
          {(filter.text || filter.kind !== "all" || filter.subject || filter.level) && (
            <Button size="sm" variant="ghost" onClick={() => setFilter(EMPTY_FILTER)}>Clear</Button>
          )}
          <span className="ml-auto pb-2 text-[12px] text-muted">{shown.length} of {l.entries.length}</span>
        </div>
      )}

      {l.entries.length === 0 && !l.problem ? (
        <EmptyState icon={BookOpenCheck} title="This library is empty">It offers nothing yet. Refresh it later to see what was added.</EmptyState>
      ) : shown.length === 0 && !l.problem ? (
        <p className="text-[13px] text-muted">Nothing matches. Try fewer words or another subject.</p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {shown.map((e) => (
            <EntryCard
              key={e.id}
              entry={e}
              busy={getting === e.id}
              disabled={!!getting || !isDesktop}
              progress={getting === e.id && progress?.entryId === e.id ? progress : null}
              onGet={() => void get(e)}
            />
          ))}
        </ul>
      )}

      {removing && (
        <Dialog
          title={`Remove ${l.name}?`}
          onClose={() => setRemoving(false)}
          footer={<><Button onClick={() => setRemoving(false)}>Cancel</Button><Button variant="danger" icon={Trash2} onClick={() => void remove()}>Remove</Button></>}
        >
          <p className="text-[13px] text-fg">
            EduDesk forgets this library and its key. Courses you imported and plugins you installed from it stay. You can add it again later by its address.
          </p>
        </Dialog>
      )}
    </>
  );
}

function EntryCard({ entry: e, busy, disabled, progress, onGet }: {
  entry: LibraryEntry; busy: boolean; disabled: boolean; progress: Progress | null; onGet: () => void;
}) {
  const state = downloadState(e);
  const KindIcon = e.kind === "plugin" ? Puzzle : PackageOpen;
  return (
    <li className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-4">
      <div className="flex items-start gap-2">
        <KindIcon size={16} className="mt-0.5 shrink-0 text-accent" />
        <div className="min-w-0 flex-1">
          <div className="font-semibold text-fg">{e.title}</div>
          <div className="text-[12px] text-muted">
            {KIND_LABEL[e.kind]}
            {e.version && <> · {e.version}</>}
            {e.author && <> · by {e.author}</>}
          </div>
        </div>
        {state === "current" && <Badge tone="success"><CircleCheck size={11} />Downloaded</Badge>}
        {state === "changed" && <Badge tone="info">New version</Badge>}
      </div>
      {e.summary && <p className="text-[13px] text-fg">{e.summary}</p>}
      {(e.subjects.length > 0 || e.levels.length > 0 || e.tags.length > 0) && (
        <div className="flex flex-wrap gap-1">
          {[...e.subjects, ...e.levels].map((s) => <Badge key={`s-${s}`} tone="accent">{s}</Badge>)}
          {e.tags.map((t) => <Badge key={`t-${t}`}>{t}</Badge>)}
        </div>
      )}
      <div className="mt-auto flex flex-wrap items-center gap-2 pt-1 text-[12px] text-subtle">
        <span>{formatBytes(e.size)}</span>
        {e.licence && <span>· {e.licence}</span>}
        {e.language && <span>· {e.language}</span>}
        {e.updated && <span>· {e.updated.slice(0, 10)}</span>}
        <span className="flex-1" />
        <Button size="sm" variant={state === "current" ? "ghost" : "primary"} icon={busy ? LoaderCircle : Download} disabled={disabled} onClick={onGet}>
          {busy ? "Getting…" : state === "current" ? "Get again" : "Get"}
        </Button>
      </div>
      {busy && (
        <div className="space-y-1">
          <Bar value={progress ? (progress.received / Math.max(1, progress.total)) * 100 : 0} />
          <p className="text-[11px] text-muted">{progress ? progressLabel(progress.received, progress.total) : "Connecting…"}</p>
        </div>
      )}
    </li>
  );
}

function PluginInstall({ got, onClose, onInstalled }: { got: Extract<Got, { kind: "plugin" }>; onClose: () => void; onInstalled: () => Promise<void> }) {
  const pluginsOn = useIsEnabled("plugins");
  const navigate = useUI((s) => s.navigate);
  return (
    <InstallDialog
      preview={got.preview}
      onClose={onClose}
      onInstalled={async () => {
        await onInstalled();
        if (!pluginsOn) {
          showToast({ message: "Turn on the Plugins module to open it.", action: { label: "Modules", run: () => navigate("module-manager") } });
        }
      }}
    />
  );
}
