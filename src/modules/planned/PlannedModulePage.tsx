import { Check, Database, Map, PowerOff } from "lucide-react";
import { Icon } from "@/components/Icon";
import { Badge, Button, Card } from "@/components/ui";
import { MODULE_MAP } from "@/core/modules/registry";
import type { ModuleManifest } from "@/core/modules/types";
import { useUI } from "@/core/state/ui";

const PHASES: Record<number, string> = {
  1: "Foundation",
  2: "Planning & resources",
  3: "AI integration",
  4: "Students & assessment",
  5: "Productivity & teaching tools",
  6: "Advanced capabilities",
};

/** Shown for modules whose interface is not built yet: documents their planned scope and status. */
export function PlannedModulePage({ module: m }: { module: ModuleManifest }) {
  const setEnabled = useUI((s) => s.setModuleEnabled);
  const navigate = useUI((s) => s.navigate);
  return (
    <div className="mx-auto max-w-[860px] px-7 py-10">
      <div className="mb-6 flex items-start gap-4">
        <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-accent">
          <Icon name={m.icon} size={28} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex items-center gap-2">
            <Badge>Phase {m.phase} · {PHASES[m.phase]}</Badge>
            <Badge tone="warning">Planned</Badge>
          </div>
          <h1 className="text-[24px] font-semibold tracking-tight">{m.name}</h1>
          <p className="mt-1 text-[14px] text-muted">{m.description}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card title="What this module will do" icon={Map} className="md:col-span-2">
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {m.capabilities.map((c) => (
              <li key={c} className="flex gap-2 text-[13px] text-fg">
                <Check size={15} className="mt-0.5 shrink-0 text-success" /> {c}
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Data & dependencies" icon={Database}>
          <p className="mb-2 text-[13px] text-muted">
            {m.dependencies.length
              ? <>Works with {m.dependencies.map((d) => MODULE_MAP[d]?.name).join(", ")}.</>
              : "Has no module dependencies."}
          </p>
          <p className="text-[13px] text-muted">Data stays on this computer and is preserved if you disable the module.</p>
        </Card>
        <Card title="Don't need it?" icon={PowerOff}>
          <p className="mb-3 text-[13px] text-muted">Hide it from your sidebar. You can turn it back on in the Module Manager at any time.</p>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => setEnabled(m.id, false)}>Disable module</Button>
            <Button size="sm" variant="ghost" onClick={() => navigate("module-manager")}>Module Manager</Button>
          </div>
        </Card>
      </div>
    </div>
  );
}
