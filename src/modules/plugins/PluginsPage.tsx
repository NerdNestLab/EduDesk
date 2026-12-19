import clsx from "clsx";
import {
  AlertTriangle, ArrowLeft, FolderOpen, Info, KeyRound, LoaderCircle, PackagePlus, Power, Puzzle, RotateCcw,
  ScrollText, ShieldAlert, ShieldCheck, Trash2,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Badge, Button, Card, EmptyState, PageHeader, Toggle } from "@/components/ui";
import { errorMessage, isDesktop } from "@/core/data/backend";
import { pluginsApi } from "@/core/plugins/api";
import { registerFrame, sendTheme } from "@/core/plugins/broker";
import {
  defaultGrant, formatBytes, methodLabel, NEVER_SHARED, OPT_IN, OUTCOME_LABEL, pageUrl, PERMISSION_INFO, permissionLabel,
  trustInfo,
} from "@/core/plugins/logic";
import type { AuditEntry, HostSettings, InstalledPlugin, PluginPreview, PluginsState } from "@/core/plugins/types";
import { useUI } from "@/core/state/ui";
import { showToast } from "@/shell/Toasts";
import { useResolvedTheme } from "@/shell/theme";

export function PluginsPage() {
  const params = useUI((s) => s.route.params);
  const navigate = useUI((s) => s.navigate);
  const [state, setState] = useState<PluginsState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setState(await pluginsApi.list());
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  const open = params?.plugin ? state?.plugins.find((p) => p.id === params.plugin) : undefined;
  if (open) {
    return <PluginView plugin={open} onBack={() => navigate("plugins")} onChanged={reload} />;
  }
  return <Manager state={state} error={error} reload={reload} />;
}

// ───────────── the list of plugins ─────────────

function Manager({ state, error, reload }: { state: PluginsState | null; error: string | null; reload: () => Promise<void> }) {
  const [preview, setPreview] = useState<PluginPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDev, setConfirmDev] = useState(false);
  const settings = state?.settings;

  const inspect = async (folder: boolean) => {
    setBusy(true);
    try {
      const p = await pluginsApi.inspect(folder);
      if (p) setPreview(p);
    } catch (e) {
      showToast({ message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const saveSettings = async (s: HostSettings) => {
    try {
      await pluginsApi.saveSettings(s);
      await reload();
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  return (
    <div className="mx-auto max-w-[1080px] px-6 py-6">
      <PageHeader
        eyebrow="Module · preview"
        title="Plugins"
        subtitle="Add tools made by others. Each plugin runs in a sealed-off frame with no internet, and sees only what you allow."
        actions={
          <>
            {settings?.developerMode && (
              <Button icon={FolderOpen} onClick={() => void inspect(true)} disabled={busy || !isDesktop}>Install from a folder…</Button>
            )}
            <Button variant="primary" icon={busy ? LoaderCircle : PackagePlus} onClick={() => void inspect(false)} disabled={busy || !isDesktop}>
              Install a plugin…
            </Button>
          </>
        }
      />
      {!isDesktop && (
        <p className="mb-4 flex items-center gap-2 rounded-lg border border-warning/30 bg-warning/8 px-3 py-2 text-[13px] text-warning">
          <Info size={15} /> Plugins are installed and run in the desktop app.
        </p>
      )}
      {settings?.allOff && (
        <div role="alert" className="mb-4 flex items-center gap-2 rounded-lg border border-danger/30 bg-danger/8 px-3 py-2 text-[13px] text-danger">
          <Power size={15} />
          <span><b>All plugins are turned off.</b> None of them runs until you turn plugins back on.</span>
          <Button size="sm" className="ml-auto" onClick={() => void saveSettings({ ...settings, allOff: false })}>Turn plugins back on</Button>
        </div>
      )}
      {error && <p className="mb-4 text-[13px] text-danger">{error}</p>}

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="space-y-3">
          {!state ? (
            <p className="text-[13px] text-muted">Loading…</p>
          ) : state.plugins.length === 0 ? (
            <EmptyState icon={Puzzle} title="No plugins yet">
              Install a .edplugin file someone shared with you. You will see what it asks for before anything is added.
            </EmptyState>
          ) : (
            state.plugins.map((p) => <PluginCard key={p.id} plugin={p} reload={reload} />)
          )}
        </div>
        <div className="space-y-4">
          <Card title="Safety" icon={ShieldCheck}>
            {settings && (
              <div className="space-y-4 text-[13px]">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-fg">Turn off all plugins</p>
                    <p className="text-[12px] text-muted">Stops every plugin at once. Nothing is removed.</p>
                  </div>
                  <Toggle label="Turn off all plugins" checked={settings.allOff} onChange={(v) => void saveSettings({ ...settings, allOff: v })} />
                </div>
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-fg">Developer mode</p>
                    <p className="text-[12px] text-muted">Allows unsigned plugins and installing from a folder, for people who make plugins.</p>
                  </div>
                  <Toggle
                    label="Developer mode"
                    checked={settings.developerMode}
                    onChange={(v) => (v ? setConfirmDev(true) : void saveSettings({ ...settings, developerMode: false }))}
                  />
                </div>
              </div>
            )}
          </Card>
          <Card title="What plugins can do" icon={Info}>
            <ul className="space-y-2 text-[12px] text-muted">
              <li>They only see what you allow, and you can withdraw a permission at any time.</li>
              <li>{NEVER_SHARED}</li>
              <li>Every request a plugin makes is listed in its activity.</li>
              <li>A plugin can add draft lessons only if you allow it; it can never change or delete yours.</li>
            </ul>
          </Card>
        </div>
      </div>

      {preview && <InstallDialog preview={preview} onClose={() => setPreview(null)} onInstalled={async () => { setPreview(null); await reload(); }} />}
      {confirmDev && settings && (
        <Dialog
          title="Turn on Developer mode?"
          onClose={() => setConfirmDev(false)}
          footer={
            <>
              <Button onClick={() => setConfirmDev(false)}>Cancel</Button>
              <Button variant="primary" onClick={() => { setConfirmDev(false); void saveSettings({ ...settings, developerMode: true }); }}>Turn on</Button>
            </>
          }
        >
          <div className="space-y-2 text-[13px] text-muted">
            <p>Developer mode lets you install plugins nobody has signed, and plugins from a folder on this computer. It is meant for people who make plugins.</p>
            <p>An unsigned plugin may not be what it claims to be. Install one only if you made it or trust the person who gave it to you.</p>
            <p>Turning Developer mode off later stops unsigned and folder plugins until it is on again.</p>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function PluginCard({ plugin: p, reload }: { plugin: InstalledPlugin; reload: () => Promise<void> }) {
  const navigate = useUI((s) => s.navigate);
  const [showPerms, setShowPerms] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const [removing, setRemoving] = useState(false);
  const trust = trustInfo(p.trust, p.publisher);

  const act = async (f: () => Promise<unknown>) => {
    try {
      await f();
      await reload();
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  return (
    <Card>
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent"><Puzzle size={19} /></div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[14px] font-semibold text-fg">{p.name}</h3>
            <span className="text-[12px] text-subtle">{p.version}</span>
            <Badge tone={trust.tone}>{p.trust === "unsigned" ? <ShieldAlert size={11} /> : <ShieldCheck size={11} />}{trust.label}</Badge>
            {p.source === "folder" && <Badge>From a folder</Badge>}
          </div>
          {p.author && <p className="text-[12px] text-muted">by {p.author}</p>}
          {p.description && <p className="mt-1 text-[13px] text-fg">{p.description}</p>}
          {p.stopped && p.enabled && (
            <p className="mt-1.5 flex items-center gap-1.5 text-[12px] text-warning"><AlertTriangle size={13} />{p.stopped}</p>
          )}
          <div className="mt-2 flex flex-wrap gap-1.5">
            {p.permissions.length === 0 ? (
              <span className="text-[12px] text-subtle">Asks for no permissions.</span>
            ) : (
              p.permissions.map((x) => (
                <Badge key={x} tone={p.granted.includes(x) ? "accent" : "neutral"} className={clsx(!p.granted.includes(x) && "line-through")}>
                  {permissionLabel(x)}
                </Badge>
              ))
            )}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="primary" disabled={!!p.stopped} onClick={() => navigate("plugins", { plugin: p.id })}>Open</Button>
            {p.permissions.length > 0 && <Button size="sm" icon={KeyRound} onClick={() => setShowPerms(true)}>Permissions</Button>}
            <Button size="sm" icon={ScrollText} onClick={() => setShowLog(true)}>Activity</Button>
            <Button size="sm" variant="ghost" icon={Trash2} onClick={() => setRemoving(true)}>Remove</Button>
          </div>
        </div>
        <Toggle label={p.enabled ? `Turn off ${p.name}` : `Turn on ${p.name}`} checked={p.enabled} onChange={(v) => void act(() => pluginsApi.setEnabled(p.id, v))} />
      </div>
      {showPerms && <PermissionsDialog plugin={p} onClose={() => setShowPerms(false)} onSave={(g) => act(() => pluginsApi.setGranted(p.id, g)).then(() => setShowPerms(false))} />}
      {showLog && <ActivityDialog plugin={p} onClose={() => setShowLog(false)} />}
      {removing && <RemoveDialog plugin={p} onClose={() => setRemoving(false)} onRemove={(keep) => act(async () => {
        await pluginsApi.remove(p.id, keep);
        showToast({ message: `${p.name} was removed.` });
      }).then(() => setRemoving(false))} />}
    </Card>
  );
}

// ───────────── dialogs ─────────────

function PermissionList({ asked, granted, onChange, fresh = [] }: { asked: string[]; granted: string[]; onChange: (g: string[]) => void; fresh?: string[] }) {
  return (
    <ul className="space-y-2.5">
      {asked.map((x) => (
        <li key={x}>
          <label className="flex items-start gap-2 text-[13px]">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={granted.includes(x)}
              onChange={(e) => onChange(e.target.checked ? [...granted, x] : granted.filter((g) => g !== x))}
            />
            <span>
              <span className="font-medium text-fg">{permissionLabel(x)}</span>
              {fresh.includes(x) && <Badge tone="warning" className="ml-1.5">New</Badge>}
              {OPT_IN.includes(x) && <Badge tone="info" className="ml-1.5">Your choice</Badge>}
              <span className="block text-[12px] text-muted">{PERMISSION_INFO[x]?.description}</span>
            </span>
          </label>
        </li>
      ))}
    </ul>
  );
}

/** What a checked plugin is and asks for; also used by the Community Library. */
export function InstallDialog({ preview: p, onClose, onInstalled }: { preview: PluginPreview; onClose: () => void; onInstalled: () => Promise<void> }) {
  const [granted, setGranted] = useState<string[]>(() => defaultGrant(p));
  const [busy, setBusy] = useState(false);
  const trust = trustInfo(p.trust, p.publisher);
  const update = !!p.installed;

  const install = async () => {
    setBusy(true);
    try {
      const done = await pluginsApi.install(granted);
      showToast({ message: `${done.name} ${done.version} is ${update ? "updated" : "installed"}.` });
      await onInstalled();
    } catch (e) {
      showToast({ message: errorMessage(e) });
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={update ? `Update ${p.name}?` : `Install ${p.name}?`}
      onClose={onClose}
      width={600}
      footer={
        <>
          <Button onClick={onClose}>{p.blocked ? "Close" : "Cancel"}</Button>
          {!p.blocked && (
            <Button variant="primary" icon={busy ? LoaderCircle : PackagePlus} disabled={busy} onClick={() => void install()}>
              {update ? `Update to ${p.version}` : "Install"}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-[13px]">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-fg">{p.name}</span>
            <span className="text-subtle">{update ? `${p.installed!.version} → ${p.version}` : p.version}</span>
            <Badge tone={trust.tone}>{trust.label}</Badge>
          </div>
          {p.author && <p className="text-[12px] text-muted">by {p.author}</p>}
          {p.description && <p className="mt-1 text-fg">{p.description}</p>}
          <p className="mt-1 text-[12px] text-subtle">
            {p.fileName} · {p.files} files, {formatBytes(p.bytes)} · id {p.id}
            {p.homepage && <> · {p.homepage}</>}
          </p>
        </div>
        {/* When it cannot be installed, the reason says all that matters (keys included). */}
        {!p.blocked && (
          <div className={clsx("rounded-lg border px-3 py-2 text-[12px]", p.trust === "unsigned" ? "border-warning/30 bg-warning/8 text-warning" : "border-line bg-surface-2 text-muted")}>
            {trust.note}
            {p.fingerprint && <span className="mt-1 block font-mono text-[11px] text-fg">Publisher key: {p.fingerprint}</span>}
          </div>
        )}
        {p.blocked ? (
          <p role="alert" className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/8 px-3 py-2 text-danger">
            <ShieldAlert size={15} className="mt-0.5 shrink-0" />{p.blocked}
          </p>
        ) : (
          <div>
            <p className="mb-2 font-medium text-fg">{p.permissions.length ? "It asks to:" : "It asks for no permissions."}</p>
            <PermissionList asked={p.permissions} granted={granted} onChange={setGranted} fresh={p.newPermissions} />
            {p.permissions.length > 0 && <p className="mt-2 text-[12px] text-subtle">Untick what you do not want to allow. You can change this later.</p>}
          </div>
        )}
        {!p.blocked && p.warnings.length > 0 && (
          <ul className="space-y-1">
            {p.warnings.map((w) => <li key={w} className="flex items-start gap-1.5 text-[12px] text-warning"><AlertTriangle size={13} className="mt-0.5 shrink-0" />{w}</li>)}
          </ul>
        )}
        {!p.blocked && <p className="text-[12px] text-muted">{NEVER_SHARED}</p>}
      </div>
    </Dialog>
  );
}

function PermissionsDialog({ plugin: p, onClose, onSave }: { plugin: InstalledPlugin; onClose: () => void; onSave: (g: string[]) => void }) {
  const [granted, setGranted] = useState(p.granted);
  return (
    <Dialog
      title={`What ${p.name} may do`}
      onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => onSave(granted)}>Save</Button></>}
    >
      <PermissionList asked={p.permissions} granted={granted} onChange={setGranted} />
      <p className="mt-3 text-[12px] text-muted">A request for something not allowed is refused and listed in its activity.</p>
    </Dialog>
  );
}

function ActivityDialog({ plugin: p, onClose }: { plugin: InstalledPlugin; onClose: () => void }) {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    pluginsApi.audit(p.id).then(setEntries, (e) => setError(errorMessage(e)));
  }, [p.id]);
  useEffect(load, [load]);
  return (
    <Dialog
      title={`${p.name}: activity`}
      onClose={onClose}
      width={680}
      footer={<><Button icon={RotateCcw} onClick={load}>Refresh</Button><Button onClick={onClose}>Close</Button></>}
    >
      <p className="mb-3 text-[12px] text-muted">The newest 200 requests and changes: what was asked and what happened, never the data itself.</p>
      {error ? <p className="text-[13px] text-danger">{error}</p> : !entries ? <p className="text-[13px] text-muted">Loading…</p> : entries.length === 0 ? (
        <p className="text-[13px] text-muted">Nothing yet.</p>
      ) : (
        <table className="w-full text-[12px]">
          <thead><tr className="text-left text-subtle"><th className="pb-1 font-medium">When</th><th className="pb-1 font-medium">What</th><th className="pb-1 font-medium">Result</th></tr></thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.id} className="border-t border-line align-top">
                <td className="whitespace-nowrap py-1.5 pr-3 tabular-nums text-muted">{new Date(e.at).toLocaleString()}</td>
                <td className="py-1.5 pr-3 text-fg">{methodLabel(e.method)}{e.detail && <span className="block text-muted">{e.detail}</span>}</td>
                <td className="py-1.5"><Badge tone={OUTCOME_LABEL[e.outcome]?.tone ?? "neutral"}>{OUTCOME_LABEL[e.outcome]?.label ?? e.outcome}</Badge></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Dialog>
  );
}

function RemoveDialog({ plugin: p, onClose, onRemove }: { plugin: InstalledPlugin; onClose: () => void; onRemove: (keepData: boolean) => void }) {
  const [keep, setKeep] = useState(true);
  return (
    <Dialog
      title={`Remove ${p.name}?`}
      onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="danger" icon={Trash2} onClick={() => onRemove(keep)}>Remove</Button></>}
    >
      <div className="space-y-3 text-[13px] text-muted">
        <p>Its files and activity log are removed. Lessons it added stay in your courses.</p>
        {p.storageKeys > 0 && (
          <label className="flex items-start gap-2 text-fg">
            <input type="checkbox" className="mt-0.5" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
            <span>
              Keep what it saved ({p.storageKeys} item{p.storageKeys === 1 ? "" : "s"}, {formatBytes(p.storageBytes)})
              <span className="block text-[12px] text-muted">It comes back if you install the plugin again.</span>
            </span>
          </label>
        )}
      </div>
    </Dialog>
  );
}

// ───────────── a running plugin ─────────────

function PluginView({ plugin, onBack, onChanged }: { plugin: InstalledPlugin; onBack: () => void; onChanged: () => Promise<void> }) {
  const [run, setRun] = useState(0);
  const [stopped, setStopped] = useState<string | null>(null);
  const reason = plugin.stopped ?? stopped;
  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-line bg-surface px-4 py-2">
        <Button size="sm" variant="ghost" icon={ArrowLeft} onClick={onBack}>Plugins</Button>
        <Puzzle size={15} className="text-accent" />
        <span className="text-[13px] font-semibold text-fg">{plugin.pageTitle}</span>
        <span className="text-[12px] text-subtle">{plugin.name} {plugin.version}</span>
        <Badge tone={trustInfo(plugin.trust).tone}>{trustInfo(plugin.trust, plugin.publisher).label}</Badge>
        <span className="ml-auto hidden text-[11px] text-subtle md:inline">Runs sealed off: no internet, only what you allowed.</span>
        <Button size="sm" icon={RotateCcw} disabled={!!plugin.stopped} onClick={() => { setStopped(null); setRun((n) => n + 1); }}>Reload</Button>
        <Button size="sm" icon={Power} onClick={async () => {
          try {
            await pluginsApi.setEnabled(plugin.id, false);
            showToast({ message: `${plugin.name} is turned off.` });
            await onChanged();
            onBack();
          } catch (e) {
            showToast({ message: errorMessage(e) });
          }
        }}>Turn off</Button>
      </div>
      {reason ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <EmptyState icon={ShieldAlert} title={`${plugin.name} is not running`}>{reason}</EmptyState>
        </div>
      ) : (
        <PluginFrame key={run} plugin={plugin} onStopped={setStopped} />
      )}
    </div>
  );
}

function PluginFrame({ plugin, onStopped }: { plugin: InstalledPlugin; onStopped: (why: string) => void }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const loads = useRef(0);
  const theme = useResolvedTheme();

  useEffect(() => {
    const win = ref.current?.contentWindow;
    if (!win) return;
    return registerFrame(win, plugin);
  }, [plugin]);

  useEffect(() => {
    const win = ref.current?.contentWindow;
    if (!win || loads.current === 0) return;
    // The shell applies the new theme to the page in its own effect, which runs after this one.
    const raf = requestAnimationFrame(() => sendTheme(win));
    return () => cancelAnimationFrame(raf);
  }, [theme]);

  const onLoad = () => {
    loads.current += 1;
    const win = ref.current?.contentWindow;
    if (loads.current === 1) {
      if (win) sendTheme(win);
      return;
    }
    // A plugin is one page. Going anywhere else stops it.
    void pluginsApi.frameStopped(plugin.id, "navigated").catch(() => {});
    onStopped("The page tried to go somewhere else, so it was stopped. Reload to start it again.");
  };

  return (
    <iframe
      ref={ref}
      title={plugin.pageTitle}
      src={pageUrl(pluginsApi.base(), plugin)}
      sandbox="allow-scripts"
      allow=""
      referrerPolicy="no-referrer"
      onLoad={onLoad}
      className="min-h-0 w-full flex-1 border-0 bg-app"
    />
  );
}
