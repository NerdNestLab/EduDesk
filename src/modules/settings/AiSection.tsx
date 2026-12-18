import clsx from "clsx";
import {
  Activity, Bot, Check, Cloud, Cpu, Eye, Loader2, Lock, Pencil, Plus, ShieldCheck, Trash2, TriangleAlert, UserRoundX, Workflow,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Dialog } from "@/components/Dialog";
import { Badge, Button, Card, inputCls, Toggle } from "@/components/ui";
import {
  aiApi, CLASS_LABELS, formatCost, PROVIDERS, TASK_LABELS,
  type AiSettings, type AiState, type DataClass, type ModelInfo, type Profile, type ProfileView, type ProviderKind, type Route, type UsageRow,
} from "@/core/ai/api";
import { useAi } from "@/core/ai/store";
import { errorCode, errorMessage, isDesktop } from "@/core/data/backend";
import { newId } from "@/core/data/ids";
import { showToast } from "@/shell/Toasts";

/** Settings → AI providers. Everything here is stored by Rust: profiles in SQLite, keys in the OS keychain. */
export function AiSection() {
  const state = useAi((s) => s.state);
  const error = useAi((s) => s.error);
  const load = useAi((s) => s.load);
  useEffect(() => {
    void load();
  }, [load]);

  if (!isDesktop) {
    return (
      <Card title="AI providers" icon={Bot}>
        <p className="text-[13px] text-muted">
          AI providers are set up in the EduDesk desktop app, where keys are kept in your operating system's keychain.
          This browser preview cannot store keys or send requests.
        </p>
      </Card>
    );
  }
  if (!state) {
    return <Card title="AI providers" icon={Bot}><p className="text-[13px] text-muted">{error ?? "Loading…"}</p></Card>;
  }
  return (
    <>
      <div className="flex items-start gap-2 rounded-lg border border-info/25 bg-info/8 px-3 py-2.5 text-xs text-info">
        <ShieldCheck size={14} className="mt-0.5 shrink-0" />
        <span>
          AI is optional: every part of EduDesk works without it. Keys are kept in your operating system's keychain, never in files.
          Student names and records are never sent to providers on the internet, and AI suggestions are never written into your work until you accept them.
        </span>
      </div>
      <Providers state={state} />
      <Routing state={state} />
      <PrivacyCard state={state} />
      <Usage state={state} />
    </>
  );
}

/* ---------------- Providers ---------------- */

function keyLabel(p: ProfileView): { text: string; tone: "success" | "warning" | "neutral" } {
  if (!PROVIDERS[p.kind].needsKey && !p.hasKey) return { text: "No key needed", tone: "neutral" };
  if (!p.hasKey) return { text: "No key", tone: "warning" };
  if (p.keyStorage === "session") return { text: `Key …${p.keyHint ?? ""} · this session only`, tone: "warning" };
  return { text: `Key …${p.keyHint ?? ""} in keychain`, tone: "success" };
}

function Providers({ state }: { state: AiState }) {
  const load = useAi((s) => s.load);
  const [editing, setEditing] = useState<ProfileView | "new" | null>(null);
  const [removing, setRemoving] = useState<ProfileView | null>(null);
  const [tests, setTests] = useState<Record<string, { busy?: boolean; ok?: string; err?: string }>>({});

  const test = async (p: ProfileView) => {
    setTests((t) => ({ ...t, [p.id]: { busy: true } }));
    try {
      const r = await aiApi.test(p.id);
      setTests((t) => ({ ...t, [p.id]: { ok: `Connected · ${r.models.length} model${r.models.length === 1 ? "" : "s"} · ${r.latencyMs} ms` } }));
    } catch (e) {
      setTests((t) => ({ ...t, [p.id]: { err: errorMessage(e) } }));
    }
  };
  const toggle = async (p: ProfileView, enabled: boolean) => {
    try {
      await aiApi.saveProfile({ ...toProfile(p), enabled });
      await load();
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };
  const makeDefault = async (id: string) => {
    try {
      await aiApi.saveSettings({ ...state.settings, defaultProfileId: id });
      await load();
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };
  const remove = async (p: ProfileView) => {
    try {
      await aiApi.deleteProfile(p.id);
      setRemoving(null);
      await load();
      showToast({ message: `Removed ${p.name}${p.hasKey ? " and its key" : ""}.` });
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  return (
    <Card title="Providers" icon={Bot} actions={<Button size="sm" variant="primary" icon={Plus} onClick={() => setEditing("new")}>Add provider</Button>}>
      {state.profiles.length === 0 ? (
        <div className="py-2 text-[13px] text-muted">
          No provider yet. Add Claude, OpenAI or Gemini with an API key from that company, or a local model with Ollama, which runs on this computer and works offline.
        </div>
      ) : (
        <ul className="divide-y divide-line">
          {state.profiles.map((p) => {
            const k = keyLabel(p);
            const t = tests[p.id];
            const isDefault = state.settings.defaultProfileId === p.id;
            return (
              <li key={p.id} className="flex items-start gap-3 py-3">
                <span className={clsx("mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg", p.locality === "local" ? "bg-success/12 text-success" : "bg-surface-2 text-muted")}>
                  {p.locality === "local" ? <Cpu size={17} /> : <Cloud size={17} />}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-[13px] font-medium">
                    {p.name}
                    {isDefault && <Badge tone="accent">Default</Badge>}
                    <Badge>{p.locality === "local" ? "On this computer" : "Internet"}</Badge>
                    <Badge tone={k.tone}>{k.text}</Badge>
                  </div>
                  <div className="mt-0.5 truncate text-xs text-muted">
                    {PROVIDERS[p.kind].label} · {p.defaultModel || "no model chosen"}{p.endpoint && p.kind !== "anthropic" ? ` · ${p.endpoint}` : ""}
                  </div>
                  {t?.ok && <div className="mt-1 flex items-center gap-1 text-xs text-success"><Check size={12} /> {t.ok}</div>}
                  {t?.err && <div className="mt-1 flex items-start gap-1 text-xs text-danger"><TriangleAlert size={12} className="mt-0.5 shrink-0" /> {t.err}</div>}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {!isDefault && p.enabled && <Button size="sm" variant="ghost" onClick={() => void makeDefault(p.id)}>Make default</Button>}
                  <Button size="sm" icon={t?.busy ? Loader2 : Activity} disabled={t?.busy} onClick={() => void test(p)}>Test</Button>
                  <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEditing(p)}>Edit</Button>
                  <Button size="sm" variant="ghost" icon={Trash2} aria-label={`Remove ${p.name}`} onClick={() => setRemoving(p)} />
                  <Toggle checked={p.enabled} onChange={(v) => void toggle(p, v)} label={`Use ${p.name}`} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {editing && (
        <ProfileDialog
          state={state}
          profile={editing === "new" ? null : editing}
          onClose={() => { setEditing(null); void load(); }}
        />
      )}
      {removing && (
        <Dialog
          title={`Remove ${removing.name}?`}
          onClose={() => setRemoving(null)}
          footer={<><Button onClick={() => setRemoving(null)}>Cancel</Button><Button variant="danger" icon={Trash2} onClick={() => void remove(removing)}>Remove</Button></>}
        >
          <p className="text-[13px] text-muted">
            The provider settings{removing.hasKey ? " and its saved key" : ""} are removed. Tasks routed to it go to your default provider.
            The usage log keeps its rows. Your lessons are not affected.
          </p>
        </Dialog>
      )}
    </Card>
  );
}

function toProfile(p: ProfileView): Profile {
  return {
    id: p.id, name: p.name, kind: p.kind, baseUrl: p.baseUrl, defaultModel: p.defaultModel, enabled: p.enabled,
    allowedClasses: p.allowedClasses, keyHint: p.keyHint, position: p.position,
  };
}

/** Model suggested after a successful test, when none was chosen. */
function suggestModel(kind: ProviderKind, models: ModelInfo[]): string {
  const ids = models.map((m) => m.id);
  const prefer: Partial<Record<ProviderKind, string[]>> = { anthropic: ["claude-opus-5-5"] };
  return prefer[kind]?.find((m) => ids.includes(m)) ?? ids[0] ?? "";
}

const SHAREABLE: DataClass[] = [
  "course_meta", "lesson_content", "outcomes", "resource_text", "citations", "assessment_meta", "student_aggregate", "student_identifiable",
];

function ProfileDialog({ state, profile, onClose }: { state: AiState; profile: ProfileView | null; onClose: () => void }) {
  const [kind, setKind] = useState<ProviderKind | null>(profile?.kind ?? null);
  const [name, setName] = useState(profile?.name ?? "");
  const [baseUrl, setBaseUrl] = useState(profile?.baseUrl ?? "");
  const [model, setModel] = useState(profile?.defaultModel ?? "");
  const [classes, setClasses] = useState<DataClass[]>(profile?.allowedClasses ?? state.defaultClasses);
  const [key, setKey] = useState("");
  const [saved, setSaved] = useState<ProfileView | null>(profile);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [status, setStatus] = useState<{ busy?: boolean; ok?: string; err?: string; code?: string | null }>({});

  if (!kind) {
    const kinds = (Object.keys(PROVIDERS) as ProviderKind[]).filter((k) => k !== "mock" || state.devBuild);
    return (
      <Dialog title="Add an AI provider" onClose={onClose} width={560}>
        <div className="grid grid-cols-2 gap-2.5">
          {kinds.map((k) => (
            <button key={k} onClick={() => { setKind(k); setName(PROVIDERS[k].label); }}
              className="rounded-xl border border-line p-3 text-left hover:border-accent/60 hover:bg-accent-soft">
              <div className="flex items-center gap-2 text-[13px] font-medium">
                {k === "ollama" ? <Cpu size={15} className="text-success" /> : <Cloud size={15} className="text-muted" />}
                {PROVIDERS[k].label}
              </div>
              <div className="mt-1 text-xs text-muted">{PROVIDERS[k].desc}</div>
            </button>
          ))}
        </div>
      </Dialog>
    );
  }

  const info = PROVIDERS[kind];
  const id = saved?.id ?? profile?.id;
  const localish = kind === "ollama" || kind === "mock" || /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(baseUrl.trim());

  const saveAndTest = async () => {
    setStatus({ busy: true });
    try {
      const p: Profile = {
        id: id ?? newId("aip"),
        name: name.trim(),
        kind,
        baseUrl: baseUrl.trim() || null,
        defaultModel: model.trim(),
        enabled: saved?.enabled ?? true,
        allowedClasses: classes,
        keyHint: saved?.keyHint ?? null,
        position: saved?.position ?? state.profiles.length,
      };
      let view = await aiApi.saveProfile(p);
      if (key.trim()) {
        const r = await aiApi.setKey(view.id, key);
        setKey("");
        view = { ...view, hasKey: true, keyHint: r.hint, keyStorage: r.storage };
      }
      setSaved(view);
      if (info.needsKey && !view.hasKey) {
        setStatus({ err: `Paste your ${info.label} API key to connect.` });
        return;
      }
      const r = await aiApi.test(view.id);
      setModels(r.models);
      let chosen = model.trim();
      if (!chosen) {
        chosen = suggestModel(kind, r.models);
        if (chosen) {
          setModel(chosen);
          view = await aiApi.saveProfile({ ...toProfile(view), defaultModel: chosen });
          setSaved(view);
        }
      }
      const where = view.keyStorage === "session"
        ? " The key is kept for this session only: your system has no keychain EduDesk can use."
        : "";
      setStatus({ ok: `Connected in ${r.latencyMs} ms · ${r.models.length} model${r.models.length === 1 ? "" : "s"} available.${where}` });
    } catch (e) {
      setStatus({ err: errorMessage(e), code: errorCode(e) });
    }
  };
  const saveModel = async (m: string) => {
    setModel(m);
    if (!saved) return;
    try {
      setSaved(await aiApi.saveProfile({ ...toProfile(saved), defaultModel: m }));
    } catch (e) {
      setStatus({ err: errorMessage(e) });
    }
  };
  const removeKey = async () => {
    if (!saved) return;
    await aiApi.clearKey(saved.id);
    setSaved({ ...saved, hasKey: false, keyHint: null, keyStorage: null });
    showToast({ message: "Key removed from the keychain." });
  };
  const toggleClass = (c: DataClass, on: boolean) =>
    setClasses((cs) => (on ? [...cs.filter((x) => x !== c), c] : cs.filter((x) => x !== c)));

  return (
    <Dialog
      title={profile ? `Edit ${profile.name}` : `Add ${info.label}`}
      onClose={onClose}
      width={600}
      footer={
        <>
          <Button onClick={onClose}>{status.ok ? "Done" : "Cancel"}</Button>
          <Button variant="primary" icon={status.busy ? Loader2 : Check} disabled={status.busy || !name.trim()} onClick={() => void saveAndTest()}>
            Save and test
          </Button>
        </>
      }
    >
      <div className="space-y-3.5 text-[13px]">
        <p className="text-xs text-muted">{info.desc}</p>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted">Name</span>
          <input className={inputCls("w-full")} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </label>
        {(info.needsUrl || kind === "ollama") && (
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-muted">Address{kind === "ollama" ? " (leave empty for this computer)" : ""}</span>
            <input className={inputCls("w-full font-mono text-xs")} value={baseUrl} spellCheck={false}
              placeholder={kind === "ollama" ? "http://localhost:11434" : "https://… or http://localhost:1234/v1"} onChange={(e) => setBaseUrl(e.target.value)} />
          </label>
        )}
        {kind !== "mock" && kind !== "ollama" && (
          <div>
            <span className="mb-1 block text-xs font-medium text-muted">API key{info.needsKey ? "" : " (if the endpoint needs one)"}</span>
            {saved?.hasKey && (
              <div className="mb-1.5 flex items-center gap-2 text-xs">
                <Lock size={12} className="text-success" />
                <span className="text-muted">Saved{saved.keyStorage === "session" ? " for this session only" : " in your keychain"}, ending in …{saved.keyHint}. It is never shown again.</span>
                <Button size="sm" variant="ghost" onClick={() => void removeKey()}>Remove key</Button>
              </div>
            )}
            <input type="password" autoComplete="off" spellCheck={false} className={inputCls("w-full font-mono text-xs")} value={key}
              placeholder={saved?.hasKey ? "Paste a new key to replace it" : "Paste the key"} onChange={(e) => setKey(e.target.value)} />
            {info.keyUrl && (
              <p className="mt-1 text-[11.5px] text-subtle">
                Create one at {info.keyUrl.replace(/^https:\/\//, "")}. API usage is billed by {info.label.split(" ")[0]}, separately from any chat subscription.
              </p>
            )}
          </div>
        )}
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted">Model</span>
          {models.length > 0 ? (
            <select className={inputCls("w-full")} value={model} onChange={(e) => void saveModel(e.target.value)}>
              {!models.some((m) => m.id === model) && <option value={model}>{model || "Choose a model"}</option>}
              {models.map((m) => <option key={m.id} value={m.id}>{m.name === m.id ? m.id : `${m.name} (${m.id})`}</option>)}
            </select>
          ) : (
            <input className={inputCls("w-full font-mono text-xs")} value={model} spellCheck={false}
              placeholder="Filled in from the provider's list after the test" onChange={(e) => setModel(e.target.value)} />
          )}
        </label>

        <div>
          <span className="mb-1.5 block text-xs font-medium text-muted">What this provider may receive</span>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-lg border border-line p-3">
            <label className="flex items-center gap-2 text-xs text-muted"><input type="checkbox" checked disabled /> {CLASS_LABELS.user_prompt} (always)</label>
            {SHAREABLE.map((c) => {
              const blocked = c === "student_identifiable" && !localish;
              return (
                <label key={c} className={clsx("flex items-center gap-2 text-xs", blocked ? "text-subtle" : "text-fg")}>
                  <input type="checkbox" disabled={blocked} checked={!blocked && classes.includes(c)} onChange={(e) => toggleClass(c, e.target.checked)} />
                  {CLASS_LABELS[c]}
                  {blocked && <span className="text-[11px]">· never sent over the internet</span>}
                  {c === "student_identifiable" && !blocked && <span className="text-[11px] text-muted">· asked each time</span>}
                </label>
              );
            })}
          </div>
          <p className="mt-1 text-[11.5px] text-subtle">Names on your private list are replaced with placeholders before anything is sent, whatever you allow here.</p>
        </div>

        {status.ok && <div className="flex items-start gap-1.5 rounded-lg bg-success/10 px-3 py-2 text-xs text-success"><Check size={13} className="mt-0.5 shrink-0" />{status.ok}</div>}
        {status.err && (
          <div className="flex items-start gap-1.5 rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">
            <TriangleAlert size={13} className="mt-0.5 shrink-0" />
            <span>{status.err}{status.code === "ai_offline" && kind === "ollama" ? " Install Ollama from ollama.com, start it, then try again." : ""}</span>
          </div>
        )}
      </div>
    </Dialog>
  );
}

/* ---------------- Routing ---------------- */

function Routing({ state }: { state: AiState }) {
  const load = useAi((s) => s.load);
  const [routes, setRoutes] = useState<Route[]>(state.routes);
  useEffect(() => setRoutes(state.routes), [state.routes]);
  const enabled = state.profiles.filter((p) => p.enabled);

  const route = (task: string): Route =>
    routes.find((r) => r.task === task) ?? { task, profileId: null, fallbackProfileId: null, model: null, localOnly: false };
  const save = async (next: Route[]) => {
    setRoutes(next);
    try {
      await aiApi.saveRoutes(next);
      await load();
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };
  const change = (task: string, patch: Partial<Route>) =>
    void save([...routes.filter((r) => r.task !== task), { ...route(task), ...patch }]);
  const saveDefault = async (id: string) => {
    try {
      await aiApi.saveSettings({ ...state.settings, defaultProfileId: id || null });
      await load();
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  if (state.profiles.length === 0) return null;
  return (
    <Card title="Task routing" icon={Workflow} actions={<span className="text-[11px] text-subtle">Which provider does what</span>}>
      <div className="mb-3 flex items-center gap-3 text-[13px]">
        <span className="text-muted">Default provider</span>
        <select className={inputCls("w-60")} value={state.settings.defaultProfileId ?? ""} onChange={(e) => void saveDefault(e.target.value)}>
          {enabled.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>
      <table className="w-full text-[13px]">
        <thead>
          <tr className="border-b border-line text-left text-[11px] uppercase tracking-[0.06em] text-subtle">
            <th className="py-1.5 font-semibold">Task</th>
            <th className="py-1.5 font-semibold">Provider</th>
            <th className="py-1.5 font-semibold">If it fails</th>
            <th className="py-1.5 font-semibold">Model</th>
            <th className="py-1.5 text-right font-semibold">Local only</th>
          </tr>
        </thead>
        <tbody>
          {state.tasks.map((t) => {
            const r = route(t.id);
            return (
              <tr key={t.id} className="border-b border-line last:border-0">
                <td className="py-2 pr-2 text-fg">{TASK_LABELS[t.id] ?? t.id}</td>
                <td className="py-2 pr-2">
                  <select aria-label={`Provider for ${TASK_LABELS[t.id] ?? t.id}`} className={inputCls("h-7 w-40 text-xs")} value={r.profileId ?? ""}
                    onChange={(e) => change(t.id, { profileId: e.target.value || null })}>
                    <option value="">Default</option>
                    {enabled.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </td>
                <td className="py-2 pr-2">
                  <select aria-label={`Fallback for ${TASK_LABELS[t.id] ?? t.id}`} className={inputCls("h-7 w-40 text-xs")} value={r.fallbackProfileId ?? ""}
                    onChange={(e) => change(t.id, { fallbackProfileId: e.target.value || null })}>
                    <option value="">Any local model</option>
                    {enabled.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </td>
                <td className="py-2 pr-2">
                  <input aria-label={`Model for ${TASK_LABELS[t.id] ?? t.id}`} className={inputCls("h-7 w-40 font-mono text-[11px]")} defaultValue={r.model ?? ""}
                    key={`${t.id}-${r.model ?? ""}`} placeholder="Provider's model" spellCheck={false}
                    onBlur={(e) => e.target.value.trim() !== (r.model ?? "") && change(t.id, { model: e.target.value.trim() || null })} />
                </td>
                <td className="py-2 text-right">
                  <Toggle checked={r.localOnly} onChange={(v) => change(t.id, { localOnly: v })} label={`Only local models for ${TASK_LABELS[t.id] ?? t.id}`} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-subtle">
        When a provider fails before it starts answering (no connection, busy, key rejected), EduDesk tries the fallback. "Local only" never sends that task over the internet.
      </p>
    </Card>
  );
}

/* ---------------- Privacy ---------------- */

function PrivacyCard({ state }: { state: AiState }) {
  const load = useAi((s) => s.load);
  const [terms, setTerms] = useState(state.privateTerms.join("\n"));
  useEffect(() => setTerms(state.privateTerms.join("\n")), [state.privateTerms]);
  const dirty = terms.split("\n").map((t) => t.trim()).filter(Boolean).join("\n") !== state.privateTerms.join("\n");

  const saveSettings = async (s: AiSettings) => {
    try {
      await aiApi.saveSettings(s);
      await load();
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };
  const saveTerms = async () => {
    try {
      const saved = await aiApi.savePrivateTerms(terms.split("\n"));
      await load();
      showToast({ message: `${saved.length} private name${saved.length === 1 ? "" : "s"} saved.` });
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  return (
    <Card title="Privacy" icon={ShieldCheck}>
      <div className="flex items-center gap-6 border-b border-line pb-3.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[13px] font-medium"><Eye size={14} /> Show what will be sent before every request</div>
          <div className="text-xs text-muted">Otherwise you see it before the first request of each kind, and any time from the assistant.</div>
        </div>
        {state.settings.previewedTasks.length > 0 && !state.settings.alwaysPreview && (
          <Button size="sm" variant="ghost" onClick={() => void saveSettings({ ...state.settings, previewedTasks: [] })}>Show it again for each kind</Button>
        )}
        <Toggle checked={state.settings.alwaysPreview} onChange={(v) => void saveSettings({ ...state.settings, alwaysPreview: v })} label="Always show what will be sent" />
      </div>
      <div className="pt-3.5">
        <div className="flex items-center gap-1.5 text-[13px] font-medium"><UserRoundX size={14} /> Private names</div>
        <p className="mb-2 text-xs text-muted">
          One per line: students, parents, colleagues. Before any request leaves this computer, these names (and their first or last name alone, in any capitalisation or accents)
          are replaced with placeholders such as [NAME_1], and so are e-mail addresses, phone numbers and student ID numbers. Replies show the real names again.
        </p>
        <textarea className={inputCls("h-28 w-full resize-y py-2 font-mono text-xs")} value={terms} spellCheck={false}
          placeholder={"María José López\nTom Chen"} onChange={(e) => setTerms(e.target.value)} aria-label="Private names" />
        <div className="mt-2 flex items-center justify-end gap-2">
          <span className="mr-auto text-xs text-subtle">{state.privateTerms.length} saved · stored only in your EduDesk database</span>
          <Button size="sm" variant="primary" disabled={!dirty} onClick={() => void saveTerms()}>Save names</Button>
        </div>
      </div>
    </Card>
  );
}

/* ---------------- Usage ---------------- */

const tooltipStyle = {
  contentStyle: { background: "var(--ed-bg-surface-2)", border: "1px solid var(--ed-border-strong)", borderRadius: 8, fontSize: 12 },
  labelStyle: { color: "var(--ed-text)" },
  itemStyle: { color: "var(--ed-text)" },
  cursor: { fill: "var(--ed-bg-hover)" },
};

function isoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function Usage({ state }: { state: AiState }) {
  const load = useAi((s) => s.load);
  const [rows, setRows] = useState<UsageRow[] | null>(null);
  const [clearing, setClearing] = useState(false);
  const [budget, setBudget] = useState(state.settings.monthlyBudget?.toString() ?? "");
  const [pricesOpen, setPricesOpen] = useState(false);

  const since = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 29);
    const first = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    return isoDay(d < first ? d : first);
  }, []);
  const refresh = () => aiApi.usage(since).then(setRows, () => setRows([]));
  useEffect(() => {
    void refresh();
  }, [since, state.monthSpend]); // eslint-disable-line react-hooks/exhaustive-deps

  const days = useMemo(() => {
    const out: Array<{ day: string; label: string; tokens: number; requests: number }> = [];
    for (let i = 29; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      out.push({ day: isoDay(d), label: d.toLocaleDateString(undefined, { month: "short", day: "numeric" }), tokens: 0, requests: 0 });
    }
    for (const r of rows ?? []) {
      const day = isoDay(new Date(r.createdAt));
      const slot = out.find((o) => o.day === day);
      if (slot) {
        slot.tokens += r.inputTokens + r.outputTokens;
        slot.requests += 1;
      }
    }
    return out;
  }, [rows]);

  const saveBudget = async () => {
    const n = budget.trim() === "" ? null : Number(budget);
    if (n !== null && (!Number.isFinite(n) || n < 0)) {
      showToast({ message: "Enter an amount in dollars, or leave it empty for no budget." });
      return;
    }
    if (n === state.settings.monthlyBudget) return;
    await aiApi.saveSettings({ ...state.settings, monthlyBudget: n });
    await load();
  };
  const clear = async () => {
    await aiApi.clearUsage();
    setClearing(false);
    await load();
    await refresh();
    showToast({ message: "Usage log cleared." });
  };

  const budgetPct = state.settings.monthlyBudget ? state.monthSpend / state.settings.monthlyBudget : null;
  const recent = (rows ?? []).slice(0, 15);

  return (
    <Card
      title="Usage and cost"
      icon={Activity}
      actions={<Button size="sm" variant="ghost" icon={Trash2} disabled={!rows?.length} onClick={() => setClearing(true)}>Clear log</Button>}
    >
      <div className="mb-3 flex flex-wrap items-end gap-6">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-subtle">This month (estimated)</div>
          <div className="text-[22px] font-semibold tabular-nums">{formatCost(state.monthSpend)}</div>
          {budgetPct !== null && (
            <div className={clsx("text-xs", budgetPct >= 1 ? "text-danger" : budgetPct >= 0.8 ? "text-warning" : "text-muted")}>
              {Math.round(budgetPct * 100)}% of your {formatCost(state.settings.monthlyBudget)} budget
            </div>
          )}
        </div>
        <label className="text-xs text-muted">
          <span className="mb-1 block">Monthly budget (USD)</span>
          <input className={inputCls("h-7 w-28 text-xs tabular-nums")} inputMode="decimal" value={budget} placeholder="None"
            onChange={(e) => setBudget(e.target.value)} onBlur={() => void saveBudget()} />
        </label>
        <p className="max-w-sm flex-1 text-[11.5px] text-subtle">
          Estimates from the price table below; your provider's bill is what counts. Over budget, EduDesk warns you but does not block requests.
          Local models cost nothing.
        </p>
      </div>

      {rows && rows.length > 0 ? (
        <>
          <div className="h-40" role="img" aria-label="Tokens used per day, last 30 days">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={days} margin={{ top: 4, right: 4, bottom: 0, left: 0 }} barCategoryGap={2}>
                <CartesianGrid vertical={false} stroke="var(--ed-border)" />
                <XAxis dataKey="label" tick={{ fill: "var(--ed-text-subtle)", fontSize: 10.5 }} axisLine={false} tickLine={false} interval={6} />
                <YAxis width={44} tick={{ fill: "var(--ed-text-subtle)", fontSize: 10.5 }} axisLine={false} tickLine={false}
                  tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))} />
                <Tooltip {...tooltipStyle} formatter={(v) => [`${Number(v).toLocaleString()} tokens`, "Used"]} />
                <Bar dataKey="tokens" name="Tokens" fill="var(--ed-accent)" radius={[4, 4, 0, 0]} maxBarSize={18} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <table className="mt-3 w-full text-[12.5px]">
            <thead>
              <tr className="border-b border-line text-left text-[11px] uppercase tracking-[0.06em] text-subtle">
                <th className="py-1.5 font-semibold">When</th>
                <th className="py-1.5 font-semibold">Task</th>
                <th className="py-1.5 font-semibold">Model</th>
                <th className="py-1.5 text-right font-semibold">Tokens in / out</th>
                <th className="py-1.5 text-right font-semibold">Cost</th>
                <th className="py-1.5 text-right font-semibold">Result</th>
              </tr>
            </thead>
            <tbody>
              {recent.map((r) => (
                <tr key={r.id} className="border-b border-line last:border-0">
                  <td className="py-1.5 text-muted">{new Date(r.createdAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</td>
                  <td className="py-1.5">{TASK_LABELS[r.task] ?? r.task}</td>
                  <td className="py-1.5 font-mono text-[11px] text-muted">{r.model || r.provider}</td>
                  <td className="py-1.5 text-right tabular-nums">{r.inputTokens.toLocaleString()} / {r.outputTokens.toLocaleString()}</td>
                  <td className="py-1.5 text-right tabular-nums">{formatCost(r.estCost)}</td>
                  <td className="py-1.5 text-right">
                    <Badge tone={r.status === "ok" ? "success" : r.status === "cancelled" ? "neutral" : "danger"}>
                      {r.status === "ok" ? "Done" : r.status === "cancelled" ? "Stopped" : r.status === "refused" ? "Declined" : "Failed"}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[11.5px] text-subtle">
            The log keeps counts, timings and a fingerprint of each request, never what you asked or what came back.
          </p>
        </>
      ) : (
        <p className="text-[13px] text-muted">{rows ? "No requests in the last 30 days." : "Loading…"}</p>
      )}

      <div className="mt-3 border-t border-line pt-3">
        <button className="text-xs font-medium text-accent hover:underline" onClick={() => setPricesOpen((o) => !o)}>
          {pricesOpen ? "Hide price table" : "Edit price table"}
        </button>
        {pricesOpen && <Prices state={state} />}
      </div>

      {clearing && (
        <Dialog title="Clear the usage log?" onClose={() => setClearing(false)}
          footer={<><Button onClick={() => setClearing(false)}>Cancel</Button><Button variant="danger" icon={Trash2} onClick={() => void clear()}>Clear log</Button></>}>
          <p className="text-[13px] text-muted">All usage rows are deleted, which resets this month's estimate. Providers' own bills are not affected.</p>
        </Dialog>
      )}
    </Card>
  );
}

function Prices({ state }: { state: AiState }) {
  const load = useAi((s) => s.load);
  const [rows, setRows] = useState(() => Object.entries(state.settings.prices).map(([m, [i, o]]) => ({ m, i: String(i), o: String(o) })));
  const save = async () => {
    const prices: Record<string, [number, number]> = {};
    for (const r of rows) {
      const i = Number(r.i);
      const o = Number(r.o);
      if (!r.m.trim()) continue;
      if (!Number.isFinite(i) || !Number.isFinite(o) || i < 0 || o < 0) {
        showToast({ message: `Check the prices for ${r.m}.` });
        return;
      }
      prices[r.m.trim()] = [i, o];
    }
    try {
      await aiApi.saveSettings({ ...state.settings, prices });
      await load();
      showToast({ message: "Prices saved." });
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };
  return (
    <div className="mt-2">
      <p className="mb-2 text-[11.5px] text-subtle">
        US dollars per million tokens. A row matches its model id or any id that starts with it (the longest match wins). Check your provider's current prices.
      </p>
      <div className="grid grid-cols-[1fr_90px_90px_28px] items-center gap-1.5 text-xs">
        <span className="text-subtle">Model</span><span className="text-subtle">Input</span><span className="text-subtle">Output</span><span />
        {rows.map((r, idx) => (
          <div key={idx} className="contents">
            <input className={inputCls("h-7 font-mono text-[11px]")} value={r.m} aria-label="Model" onChange={(e) => setRows(rows.map((x, j) => (j === idx ? { ...x, m: e.target.value } : x)))} />
            <input className={inputCls("h-7 text-xs tabular-nums")} value={r.i} aria-label="Input price" inputMode="decimal" onChange={(e) => setRows(rows.map((x, j) => (j === idx ? { ...x, i: e.target.value } : x)))} />
            <input className={inputCls("h-7 text-xs tabular-nums")} value={r.o} aria-label="Output price" inputMode="decimal" onChange={(e) => setRows(rows.map((x, j) => (j === idx ? { ...x, o: e.target.value } : x)))} />
            <button aria-label={`Remove ${r.m}`} className="flex h-7 items-center justify-center text-muted hover:text-danger" onClick={() => setRows(rows.filter((_, j) => j !== idx))}><Trash2 size={13} /></button>
          </div>
        ))}
      </div>
      <div className="mt-2 flex gap-2">
        <Button size="sm" variant="ghost" icon={Plus} onClick={() => setRows([...rows, { m: "", i: "0", o: "0" }])}>Add model</Button>
        <Button size="sm" variant="primary" icon={Check} className="ml-auto" onClick={() => void save()}>Save prices</Button>
      </div>
    </div>
  );
}
