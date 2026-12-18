import clsx from "clsx";
import { AlertTriangle, ChevronDown, ChevronRight, Database, GripVertical, Lock, RotateCcw, ShieldCheck } from "lucide-react";
import { useMemo, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Icon } from "@/components/Icon";
import { Badge, Button, PageHeader, Tabs, Toggle } from "@/components/ui";
import { GROUP_LABELS, GROUP_ORDER, MODULE_MAP, dependentsOf, missingDependencies } from "@/core/modules/registry";
import type { ModuleCategory, ModuleManifest } from "@/core/modules/types";
import { useUI } from "@/core/state/ui";

type Filter = "all" | ModuleCategory;

const PERMISSION_LABEL: Record<ModuleManifest["permissions"][number], string> = {
  db: "Local database", files: "Local files", ai: "AI providers", network: "Internet", "student-records": "Student records", notifications: "Notifications",
};

export function ModuleManagerPage() {
  const enabled = useUI((s) => s.enabledModules);
  const order = useUI((s) => s.moduleOrder);
  const setEnabled = useUI((s) => s.setModuleEnabled);
  const moveModule = useUI((s) => s.moveModule);
  const resetOrder = useUI((s) => s.resetModuleOrder);
  const [filter, setFilter] = useState<Filter>("all");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ kind: "disable" | "enable"; module: ModuleManifest; related: ModuleManifest[] } | null>(null);

  const enabledSet = useMemo(() => new Set(enabled), [enabled]);
  const ordered = order.map((id) => MODULE_MAP[id]).filter((m): m is ModuleManifest => !!m);
  const shown = ordered.filter((m) => filter === "all" || m.category === filter);

  const requestToggle = (m: ModuleManifest, on: boolean) => {
    if (on) {
      const missing = missingDependencies(m.id, enabledSet);
      if (missing.length) return setConfirm({ kind: "enable", module: m, related: missing });
      setEnabled(m.id, true);
    } else {
      const deps = dependentsOf(m.id, enabledSet);
      if (deps.length) return setConfirm({ kind: "disable", module: m, related: deps });
      setEnabled(m.id, false);
    }
  };

  const counts = {
    all: ordered.length,
    core: ordered.filter((m) => m.category === "core").length,
    optional: ordered.filter((m) => m.category === "optional").length,
    future: ordered.filter((m) => m.category === "future").length,
  };

  return (
    <div className="mx-auto max-w-[1100px] px-7 py-6">
      <PageHeader
        title="Module Manager"
        subtitle={`${enabled.length} of ${ordered.length} modules enabled · disabling a module hides it but never deletes its data`}
        actions={<Button size="sm" variant="ghost" icon={RotateCcw} onClick={resetOrder}>Reset sidebar order</Button>}
      />
      <div className="mb-4">
        <Tabs<Filter>
          value={filter}
          onChange={setFilter}
          tabs={[
            { id: "all", label: "All", count: counts.all },
            { id: "core", label: "Core", count: counts.core },
            { id: "optional", label: "Optional", count: counts.optional },
            { id: "future", label: "Future", count: counts.future },
          ]}
        />
      </div>
      <p className="mb-3 text-xs text-subtle">Drag rows to rearrange the sidebar. Modules marked with a phase are planned; their page shows what they will do.</p>

      {GROUP_ORDER.map((g) => {
        const items = shown.filter((m) => m.group === g);
        if (!items.length) return null;
        return (
          <section key={g} className="mb-5">
            <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-subtle">{GROUP_LABELS[g]}</h2>
            <ul className="overflow-hidden rounded-xl border border-line bg-surface">
              {items.map((m) => {
                const on = enabledSet.has(m.id);
                const open = expanded === m.id;
                return (
                  <li
                    key={m.id}
                    draggable
                    onDragStart={() => setDragId(m.id)}
                    onDragEnd={() => setDragId(null)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => { if (dragId && dragId !== m.id) moveModule(dragId, order.indexOf(m.id)); setDragId(null); }}
                    className={clsx("border-b border-line last:border-0", dragId === m.id && "opacity-40")}
                  >
                    <div className="flex items-center gap-3 px-3 py-3">
                      <GripVertical size={16} className="shrink-0 cursor-grab text-subtle" aria-hidden />
                      <span className={clsx("flex h-9 w-9 shrink-0 items-center justify-center rounded-lg", on ? "bg-accent-soft text-accent" : "bg-surface-2 text-subtle opacity-55 grayscale")}>
                        <Icon name={m.icon} size={18} />
                      </span>
                      <button className="min-w-0 flex-1 text-left" onClick={() => setExpanded(open ? null : m.id)} aria-expanded={open}>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={clsx("text-[13.5px] font-semibold", on ? "text-fg" : "text-muted")}>{m.name}</span>
                          <span className="text-[11px] text-subtle">v{m.version}</span>
                          {m.category === "core" && <Badge tone="accent"><Lock size={10} /> Core</Badge>}
                          {m.category === "future" && <Badge tone="spark">Future</Badge>}
                          {m.status === "preview" ? <Badge tone="success">Interface ready</Badge> : <Badge>Phase {m.phase}</Badge>}
                        </div>
                        <p className="truncate text-xs text-muted">{m.description}</p>
                      </button>
                      {m.dependencies.length > 0 && (
                        <span className="hidden shrink-0 text-[11px] text-subtle lg:block">
                          Requires {m.dependencies.map((d) => MODULE_MAP[d]?.shortName ?? MODULE_MAP[d]?.name).join(", ")}
                        </span>
                      )}
                      <button onClick={() => setExpanded(open ? null : m.id)} aria-label="Details" className="text-subtle hover:text-fg">
                        {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                      </button>
                      {m.category === "core" ? (
                        <span className="w-16 text-right text-[11px] text-subtle">Always on</span>
                      ) : m.category === "future" ? (
                        <span className="w-16 text-right text-[11px] text-subtle">Later</span>
                      ) : (
                        <span className="flex w-16 justify-end"><Toggle checked={on} onChange={(v) => requestToggle(m, v)} label={`Enable ${m.name}`} /></span>
                      )}
                    </div>
                    {open && (
                      <div className="ed-fade-in grid grid-cols-1 gap-4 border-t border-line bg-surface-2/40 px-15 py-4 text-[12.5px] md:grid-cols-3">
                        <div>
                          <div className="mb-1.5 font-semibold text-fg">Capabilities</div>
                          <ul className="list-disc space-y-1 pl-4 text-muted">{m.capabilities.map((c) => <li key={c}>{c}</li>)}</ul>
                        </div>
                        <div>
                          <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-fg"><ShieldCheck size={14} /> Permissions</div>
                          <div className="flex flex-wrap gap-1.5">{m.permissions.map((p) => <Badge key={p} tone={p === "student-records" ? "warning" : "neutral"}>{PERMISSION_LABEL[p]}</Badge>)}</div>
                        </div>
                        <div>
                          <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-fg"><Database size={14} /> Data it owns (kept when disabled)</div>
                          <div className="flex flex-wrap gap-1.5">
                            {m.dataOwned.length ? m.dataOwned.map((d) => <code key={d} className="rounded bg-surface px-1.5 py-0.5 font-mono text-[11px] text-muted">{d}</code>) : <span className="text-muted">None</span>}
                          </div>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}

      {confirm && (
        <Dialog
          title={confirm.kind === "disable" ? `Disable ${confirm.module.name}?` : `Enable ${confirm.module.name}?`}
          onClose={() => setConfirm(null)}
          footer={
            confirm.kind === "disable" ? (
              <>
                <Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
                <Button variant="danger" onClick={() => { [confirm.module, ...confirm.related].forEach((m) => setEnabled(m.id, false)); setConfirm(null); }}>
                  Disable all {confirm.related.length + 1}
                </Button>
              </>
            ) : (
              <>
                <Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
                <Button variant="primary" onClick={() => { [...confirm.related, confirm.module].forEach((m) => setEnabled(m.id, true)); setConfirm(null); }}>
                  Enable {confirm.related.length + 1} modules
                </Button>
              </>
            )
          }
        >
          <div className="flex gap-3 text-[13px]">
            <AlertTriangle size={20} className="shrink-0 text-warning" />
            <div>
              <p className="text-muted">
                {confirm.kind === "disable"
                  ? "These enabled modules depend on it and will be disabled too:"
                  : "It needs these modules, which are currently disabled:"}
              </p>
              <ul className="mt-2 space-y-1">
                {confirm.related.map((m) => (
                  <li key={m.id} className="flex items-center gap-2 font-medium"><Icon name={m.icon} size={15} className="text-accent" /> {m.name}</li>
                ))}
              </ul>
              {confirm.kind === "disable" && <p className="mt-3 text-xs text-subtle">No data is deleted. Re-enable any time to pick up where you left off.</p>}
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
