import clsx from "clsx";
import { BookMarked, CalendarClock, CornerDownLeft, FileText, FolderOpen, Library, ListTree, Moon, PanelLeft, Search, Sparkles, StickyNote, Sun, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { Kbd } from "@/components/ui";
import { MODULES } from "@/core/modules/registry";
import { useUI } from "@/core/state/ui";
import { useWorkspace } from "@/core/data/store";
import { api, isDesktop, type SearchHit } from "@/core/data/backend";

interface Cmd { id: string; group: string; label: string; hint?: string; detail?: ReactNode; icon: ReactNode; run: () => void }

const HIT_ICON = { course: FolderOpen, unit: ListTree, chapter: BookMarked, lesson: FileText, deadline: CalendarClock, resource: Library, note: StickyNote } as const;

/** Render a search snippet, highlighting the parts between \u0002 and \u0003. */
function Snippet({ text }: { text: string }) {
  const parts = text.split(/(\u0002[^\u0003]*\u0003)/);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("\u0002") ? <mark key={i} className="rounded-sm bg-accent/25 px-0.5 text-fg">{p.slice(1, -1)}</mark> : <span key={i}>{p}</span>,
      )}
    </>
  );
}

/** Full-text matches from the database (desktop), debounced while typing. */
function useContentSearch(q: string): SearchHit[] {
  const [hits, setHits] = useState<SearchHit[]>([]);
  useEffect(() => {
    const query = q.trim();
    if (!isDesktop || query.length < 2) { setHits([]); return; }
    let live = true;
    const t = setTimeout(() => {
      api.search(query, 15).then((h) => { if (live) setHits(h); }, () => { if (live) setHits([]); });
    }, 150);
    return () => { live = false; clearTimeout(t); };
  }, [q]);
  return hits;
}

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
      { id: "a-trash", group: "Actions", label: "Open Trash", icon: <Trash2 size={16} />, run: () => navigate("settings", { section: "trash" }) },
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

  const hits = useContentSearch(q);
  const units = useWorkspace((s) => s.units);
  const chapters = useWorkspace((s) => s.chapters);

  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = s ? all.filter((c) => `${c.label} ${c.hint ?? ""} ${c.group}`.toLowerCase().includes(s)) : all.filter((c) => c.group !== "Lessons");
    const shown = list.slice(0, 30);
    // Matches inside content (objectives, notes, sections…) that the name search did not already list.
    const seen = new Set(shown.map((c) => c.id));
    const content: Cmd[] = hits
      // Already listed by name: only worth repeating when the match is in its content.
      .filter((h) => !seen.has(h.kind === "course" ? `c-${h.id}` : `l-${h.id}`) || h.snippet.includes("\u0002"))
      .map((h) => {
        const course = courses.find((c) => c.id === h.courseId);
        const I = HIT_ICON[h.kind];
        const unitId = h.kind === "unit" ? h.id : h.kind === "chapter" ? chapters.find((c) => c.id === h.id)?.unitId : undefined;
        return {
          id: `h-${h.kind}-${h.id}`,
          group: "In your content",
          label: h.title || "Untitled",
          hint: course?.code,
          detail: h.snippet.includes("\u0002") ? <Snippet text={h.snippet} /> : undefined,
          icon: <I size={16} style={course ? { color: course.color } : undefined} />,
          run: () => {
            if (h.kind === "lesson") navigate("lessons", { lessonId: h.id });
            else if (h.kind === "resource") navigate("library", { resourceId: h.id });
            else if (h.kind === "note") navigate("workspace", { noteId: h.id });
            else if (h.kind === "course") navigate("courses", { courseId: h.id });
            else if (h.courseId) navigate("courses", { courseId: h.courseId, tab: "curriculum", ...(unitId && units.some((u) => u.id === unitId) ? { focus: unitId } : {}) });
            else navigate("dashboard");
          },
        };
      });
    return [...shown, ...content];
  }, [q, all, hits, courses, units, chapters, navigate]);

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
            placeholder={isDesktop ? "Search courses, lessons, objectives, notes and actions…" : "Search modules, courses, lessons and actions…"}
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
                    "flex w-full items-center gap-3 rounded-lg px-3 text-left text-[13px]",
                    c.detail ? "py-1.5" : "h-9.5",
                    i === idx ? "bg-accent-soft text-fg" : "text-muted",
                  )}
                >
                  <span className={i === idx ? "text-accent" : "text-subtle"}>{c.icon}</span>
                  <span className="min-w-0">
                    <span className="block truncate">{c.label}</span>
                    {c.detail && <span className="block truncate text-[11.5px] text-subtle">{c.detail}</span>}
                  </span>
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
