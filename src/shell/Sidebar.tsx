import clsx from "clsx";
import { ChevronsLeft, ChevronsRight, Clock, HardDrive, Star } from "lucide-react";
import { useMemo } from "react";
import { Icon } from "@/components/Icon";
import { LogoMark, Wordmark } from "@/components/Logo";
import { Tooltip } from "@/components/ui";
import { GROUP_LABELS, GROUP_ORDER, MODULE_MAP } from "@/core/modules/registry";
import type { ModuleManifest } from "@/core/modules/types";
import { useUI } from "@/core/state/ui";

export function Sidebar() {
  const collapsed = useUI((s) => s.sidebarCollapsed);
  const toggle = useUI((s) => s.toggleSidebar);
  const enabled = useUI((s) => s.enabledModules);
  const order = useUI((s) => s.moduleOrder);
  const favorites = useUI((s) => s.favorites);
  const recent = useUI((s) => s.recent);
  const navigate = useUI((s) => s.navigate);

  const groups = useMemo(() => {
    const en = new Set(enabled);
    const ordered = order.map((id) => MODULE_MAP[id]).filter((m): m is ModuleManifest => !!m && en.has(m.id) && !m.navHidden);
    return GROUP_ORDER.filter((g) => g !== "system")
      .map((g) => ({ group: g, items: ordered.filter((m) => m.group === g) }))
      .filter((g) => g.items.length > 0);
  }, [enabled, order]);

  const openItem = (kind: string, id: string) => {
    if (kind === "course") navigate("courses", { courseId: id });
    else if (kind === "lesson") navigate("lessons", { lessonId: id });
    else navigate(id);
  };

  return (
    <aside
      className={clsx(
        "flex h-full shrink-0 flex-col border-r border-line bg-sidebar transition-[width] duration-200",
        collapsed ? "w-16" : "w-62",
      )}
      aria-label="Main navigation"
    >
      {/* Brand */}
      <div className={clsx("flex h-13 shrink-0 items-center gap-2.5 border-b border-line", collapsed ? "justify-center px-0" : "px-4")}>
        <button onClick={() => navigate("dashboard")} className="flex items-center gap-2.5 rounded-lg" aria-label="EduDesk home">
          <LogoMark size={28} />
          {!collapsed && <Wordmark className="text-[17px]" />}
        </button>
      </div>

      {/* Modules */}
      <nav className="flex-1 overflow-y-auto overflow-x-hidden px-2.5 py-3">
        {groups.map(({ group, items }) => (
          <div key={group} className="mb-3">
            {!collapsed ? (
              <div className="px-2 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-subtle">{GROUP_LABELS[group]}</div>
            ) : (
              <div className="mx-3 mb-2 border-t border-line first:hidden" />
            )}
            <ul className="space-y-0.5">
              {items.map((m) => (
                <li key={m.id}>
                  <NavItem module={m} collapsed={collapsed} />
                </li>
              ))}
            </ul>
          </div>
        ))}

        {!collapsed && favorites.length > 0 && (
          <div className="mb-3">
            <div className="flex items-center gap-1.5 px-2 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-subtle">
              <Star size={11} /> Favorites
            </div>
            <ul className="space-y-0.5">
              {favorites.map((f) => (
                <li key={`${f.kind}-${f.id}`}>
                  <button
                    onClick={() => openItem(f.kind, f.id)}
                    className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2 text-left text-[13px] text-muted hover:bg-hover hover:text-fg"
                  >
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: f.color ?? "var(--ed-accent)" }} />
                    <span className="truncate">{f.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {!collapsed && recent.length > 0 && (
          <div className="mb-3">
            <div className="flex items-center gap-1.5 px-2 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-subtle">
              <Clock size={11} /> Recent
            </div>
            <ul className="space-y-0.5">
              {recent.slice(0, 4).map((r) => (
                <li key={`${r.kind}-${r.id}`}>
                  <button
                    onClick={() => openItem(r.kind, r.id)}
                    className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2 text-left text-[13px] text-muted hover:bg-hover hover:text-fg"
                  >
                    <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: r.color ?? "var(--ed-text-subtle)" }} />
                    <span className="truncate">{r.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </nav>

      {/* System */}
      <div className="shrink-0 border-t border-line px-2.5 py-2.5">
        <ul className="space-y-0.5">
          {["module-manager", "settings"].map((id) => {
            const m = MODULE_MAP[id];
            return m ? (
              <li key={id}>
                <NavItem module={m} collapsed={collapsed} />
              </li>
            ) : null;
          })}
        </ul>
        <div className={clsx("mt-2 flex items-center", collapsed ? "flex-col gap-2" : "justify-between px-2")}>
          <Tooltip label="All data is stored on this computer" side={collapsed ? "right" : "top"}>
            <span className="flex items-center gap-1.5 text-[11px] text-subtle">
              <HardDrive size={13} className="text-success" />
              {!collapsed && "Local workspace"}
            </span>
          </Tooltip>
          <Tooltip label={collapsed ? "Expand sidebar" : "Collapse sidebar"} shortcut="Ctrl B" side={collapsed ? "right" : "top"}>
            <button
              onClick={toggle}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-subtle hover:bg-hover hover:text-fg"
            >
              {collapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
            </button>
          </Tooltip>
        </div>
      </div>
    </aside>
  );
}

function NavItem({ module: m, collapsed }: { module: ModuleManifest; collapsed: boolean }) {
  const active = useUI((s) => s.route.page === m.id);
  const navigate = useUI((s) => s.navigate);
  const iconStyle = useUI((s) => s.iconStyle);
  const label = m.shortName ?? m.name;
  const btn = (
    <button
      onClick={() => navigate(m.id)}
      aria-current={active ? "page" : undefined}
      className={clsx(
        "relative flex h-8.5 w-full items-center gap-2.5 rounded-lg text-[13px] font-medium transition-colors",
        collapsed ? "justify-center px-0" : "px-2",
        active ? "bg-accent-soft text-fg" : "text-muted hover:bg-hover hover:text-fg",
      )}
    >
      {active && <span className="absolute -left-2.5 top-1.5 bottom-1.5 w-0.75 rounded-r-full bg-accent" />}
      <Icon name={m.icon} size={iconStyle === "color" ? 20 : 17} strokeWidth={1.9} className={clsx("shrink-0", active && "text-accent")} />
      {!collapsed && <span className="truncate">{label}</span>}
      {!collapsed && m.status === "planned" && (
        <span className="ml-auto rounded px-1 text-[10px] font-medium text-subtle" title={`Planned for phase ${m.phase}`}>
          P{m.phase}
        </span>
      )}
    </button>
  );
  return collapsed ? (
    <Tooltip label={m.status === "planned" ? `${label} · phase ${m.phase}` : label} side="right">
      <span className="block w-full">{btn}</span>
    </Tooltip>
  ) : (
    btn
  );
}
