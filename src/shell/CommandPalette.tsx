import clsx from "clsx";
import { CornerDownLeft, FileText, FolderOpen, Moon, PanelLeft, Search, Sparkles, Sun } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { Kbd } from "@/components/ui";
import { MODULES } from "@/core/modules/registry";
import { useUI } from "@/core/state/ui";
import { useWorkspace } from "@/core/data/store";

interface Cmd { id: string; group: string; label: string; hint?: string; icon: ReactNode; run: () => void }

export function CommandPalette() {
  const open = useUI((s) => s.commandOpen);
  const setOpen = useUI((s) => s.setCommandOpen);
  if (!open) return null;
  return <PaletteInner onClose={() => setOpen(false)} />;
}

function PaletteInner({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const navigate = useUI((s) => s.navigate);
  const enabled = useUI((s) => s.enabledModules);
  const setTheme = useUI((s) => s.setTheme);
  const toggleSidebar = useUI((s) => s.toggleSidebar);
  const setRightPanel = useUI((s) => s.setRightPanel);
  const courses = useWorkspace((s) => s.courses);
  const lessons = useWorkspace((s) => s.lessons);

  useEffect(() => inputRef.current?.focus(), []);

  const all = useMemo<Cmd[]>(() => {
    const cmds: Cmd[] = [];
    for (const m of MODULES) {
      if (!enabled.includes(m.id) || m.navHidden) continue;
      cmds.push({ id: `m-${m.id}`, group: "Go to", label: m.name, icon: <Icon name={m.icon} size={16} />, run: () => navigate(m.id) });
    }
    cmds.push(
      { id: "a-dark", group: "Actions", label: "Use dark theme", icon: <Moon size={16} />, run: () => setTheme("dark") },
      { id: "a-light", group: "Actions", label: "Use light theme", icon: <Sun size={16} />, run: () => setTheme("light") },
      { id: "a-sidebar", group: "Actions", label: "Toggle sidebar", hint: "Ctrl B", icon: <PanelLeft size={16} />, run: toggleSidebar },
    );
    if (enabled.includes("ai-assistant")) {
      cmds.push({ id: "a-ai", group: "Actions", label: "Open AI assistant", hint: "Ctrl J", icon: <Sparkles size={16} />, run: () => setRightPanel(true) });
    }
    for (const c of courses.filter((c) => !c.archived)) {
      cmds.push({
        id: `c-${c.id}`, group: "Courses", label: `${c.code} · ${c.name}`,
        icon: <FolderOpen size={16} style={{ color: c.color }} />, run: () => navigate("courses", { courseId: c.id }),
      });
    }
    for (const l of lessons) {
      const c = courses.find((x) => x.id === l.courseId);
      cmds.push({
        id: `l-${l.id}`, group: "Lessons", label: l.title, hint: c?.code,
        icon: <FileText size={16} />, run: () => navigate("lessons", { lessonId: l.id }),
      });
    }
    return cmds;
  }, [enabled, courses, lessons, navigate, setTheme, toggleSidebar, setRightPanel]);

  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = s ? all.filter((c) => `${c.label} ${c.hint ?? ""} ${c.group}`.toLowerCase().includes(s)) : all.filter((c) => c.group !== "Lessons");
    return list.slice(0, 40);
  }, [q, all]);

  useEffect(() => setIdx(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-idx="${idx}"]`)?.scrollIntoView({ block: "nearest" });
  }, [idx]);

  const run = (c: Cmd | undefined) => {
    if (!c) return;
    onClose();
    c.run();
  };

  let lastGroup = "";
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 pt-[12vh]" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-label="Command palette"
        className="ed-fade-in w-[min(620px,92vw)] overflow-hidden rounded-2xl border border-line-strong bg-surface shadow-pop"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
          else if (e.key === "ArrowDown") { e.preventDefault(); setIdx((i) => Math.min(i + 1, results.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)); }
          else if (e.key === "Enter") { e.preventDefault(); run(results[idx]); }
        }}
      >
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Search size={18} className="text-subtle" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search modules, courses, lessons and actions…"
            className="h-13 flex-1 bg-transparent text-[15px] text-fg outline-none placeholder:text-subtle"
            aria-label="Search"
          />
          <Kbd>Esc</Kbd>
        </div>
        <ul ref={listRef} className="max-h-[50vh] overflow-y-auto p-2" role="listbox">
          {results.length === 0 && <li className="px-3 py-8 text-center text-[13px] text-muted">No results for “{q}”.</li>}
          {results.map((c, i) => {
            const header = c.group !== lastGroup ? c.group : null;
            lastGroup = c.group;
            return (
              <li key={c.id}>
                {header && <div className="px-3 pb-1 pt-2.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-subtle">{header}</div>}
                <button
                  data-idx={i}
                  role="option"
                  aria-selected={i === idx}
                  onMouseMove={() => setIdx(i)}
                  onClick={() => run(c)}
                  className={clsx(
                    "flex h-9.5 w-full items-center gap-3 rounded-lg px-3 text-left text-[13px]",
                    i === idx ? "bg-accent-soft text-fg" : "text-muted",
                  )}
                >
                  <span className={i === idx ? "text-accent" : "text-subtle"}>{c.icon}</span>
                  <span className="truncate">{c.label}</span>
                  {c.hint && <span className="ml-auto text-[11px] text-subtle">{c.hint}</span>}
                  {i === idx && <CornerDownLeft size={14} className="ml-2 text-subtle" />}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
