import clsx from "clsx";
import {
  ArrowLeft, Bell, BookPlus, ChevronDown, ChevronRight, CloudCheck, CloudOff, FilePlus2, FolderPlus, LoaderCircle, Lock, Moon,
  PanelLeft, Plus, Search, Sparkles, Sun, TriangleAlert,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { IconButton, Kbd, Tooltip } from "@/components/ui";
import { getModule } from "@/core/modules/registry";
import { useToolbar } from "@/core/state/toolbar";
import { useIsEnabled, useUI } from "@/core/state/ui";
import { useMasterCourseId, useWorkspace } from "@/core/data/store";
import { isDesktop } from "@/core/data/backend";
import { useSaveStatus } from "@/core/data/persist";
import { useStudents } from "@/core/students/store";
import { useResolvedTheme } from "@/shell/theme";
import { NotificationsPopover } from "./NotificationsPopover";
import { NewCourseDialog } from "@/modules/courses/NewCourseDialog";

export function Toolbar() {
  const route = useUI((s) => s.route);
  const history = useUI((s) => s.history);
  const back = useUI((s) => s.back);
  const setCommandOpen = useUI((s) => s.setCommandOpen);
  const toggleSidebar = useUI((s) => s.toggleSidebar);
  const rightPanelOpen = useUI((s) => s.rightPanelOpen);
  const setRightPanel = useUI((s) => s.setRightPanel);
  const setTheme = useUI((s) => s.setTheme);
  const aiEnabled = useIsEnabled("ai-assistant");
  const ctx = useToolbar((s) => s.ctx);
  const unread = useWorkspace((s) => s.notifications.filter((n) => !n.read).length);
  const resolved = useResolvedTheme();
  const [notifOpen, setNotifOpen] = useState(false);

  const mod = getModule(route.page);

  return (
    <header className="flex h-13 shrink-0 items-center gap-2 border-b border-line bg-app/80 px-3 backdrop-blur">
      <IconButton icon={PanelLeft} label="Toggle sidebar" shortcut="Ctrl B" onClick={toggleSidebar} />
      <IconButton icon={ArrowLeft} label="Back" shortcut="Alt ←" onClick={back} disabled={history.length === 0} />

      {/* Breadcrumb */}
      <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-1 pl-1 text-[13px]">
        <span className={clsx("truncate font-medium", ctx.crumbs?.length ? "text-muted" : "text-fg")}>{mod?.name ?? "EduDesk"}</span>
        {ctx.crumbs?.map((c, i) => (
          <span key={i} className="flex min-w-0 items-center gap-1">
            <ChevronRight size={14} className="shrink-0 text-subtle" />
            {c.onClick ? (
              <button onClick={c.onClick} className="truncate text-muted hover:text-fg">{c.label}</button>
            ) : (
              <span className="truncate font-medium text-fg">{c.label}</span>
            )}
          </span>
        ))}
        {ctx.status && <span className="ml-2 hidden shrink-0 text-[11px] text-subtle 2xl:inline">{ctx.status}</span>}
      </nav>

      {/* Search */}
      <button
        onClick={() => setCommandOpen(true)}
        className="mx-2 flex h-8.5 w-[clamp(170px,24vw,380px)] shrink-0 items-center gap-2 rounded-lg border border-line bg-surface px-3 text-[13px] text-subtle hover:border-line-strong hover:text-muted"
      >
        <Search size={15} />
        <span className="truncate">Search or jump to…</span>
        <span className="ml-auto hidden lg:inline"><Kbd>Ctrl K</Kbd></span>
      </button>

      {/* Contextual actions */}
      <div className="flex items-center gap-0.5">
        {ctx.actions?.map((a) => (
          <IconButton
            key={a.id}
            icon={a.icon}
            label={a.disabled && a.reason ? `${a.label} — ${a.reason}` : a.label}
            shortcut={a.shortcut}
            disabled={a.disabled}
            onClick={a.onClick}
          />
        ))}
        {ctx.actions?.length ? <span className="mx-1.5 h-5 w-px bg-line" /> : null}
        <NewMenu />
      </div>

      <span className="mx-1 h-5 w-px bg-line" />

      <div className="relative flex items-center gap-0.5">
        <SaveIndicator />
        {aiEnabled && (
          <IconButton
            icon={Sparkles}
            label="AI assistant"
            shortcut="Ctrl J"
            active={rightPanelOpen}
            onClick={() => setRightPanel(!rightPanelOpen)}
            className={rightPanelOpen ? "" : "text-spark hover:text-spark"}
          />
        )}
        <LockButton />
        <span className="relative">
          <IconButton icon={Bell} label="Notifications" active={notifOpen} onClick={() => setNotifOpen((v) => !v)} />
          {unread > 0 && (
            <span className="pointer-events-none absolute right-1 top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-danger px-0.5 text-[9px] font-bold text-white">
              {unread}
            </span>
          )}
          {notifOpen && <NotificationsPopover onClose={() => setNotifOpen(false)} />}
        </span>
        <IconButton
          icon={resolved === "dark" ? Sun : Moon}
          label={resolved === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          onClick={() => setTheme(resolved === "dark" ? "light" : "dark")}
        />
      </div>
    </header>
  );
}

/** Shown once a passphrase is set: locks EduDesk at once (e.g. before leaving the room). */
function LockButton() {
  const enabled = useStudents((s) => s.lock.enabled);
  const lockNow = useStudents((s) => s.lockNow);
  if (!enabled) return null;
  return <IconButton icon={Lock} label="Lock EduDesk" onClick={() => void lockNow()} />;
}

/** Honest save state: preview (never saved), saving, saved to the local database, or failed. */
function SaveIndicator() {
  const { state, error, savedAt } = useSaveStatus();
  const base = "mr-1 flex h-7 items-center gap-1.5 rounded-md px-2 text-[11px] font-medium";
  if (!isDesktop) {
    return (
      <Tooltip label="Browser preview: changes stay in this tab only">
        <span className={clsx(base, "bg-warning/10 text-warning")}><CloudOff size={13} /> Preview — not saved</span>
      </Tooltip>
    );
  }
  if (state === "error") {
    return (
      <Tooltip label={`Not saved: ${error ?? "unknown error"}`}>
        <span role="status" className={clsx(base, "bg-danger/12 text-danger")}><TriangleAlert size={13} /> Not saved</span>
      </Tooltip>
    );
  }
  if (state === "pending" || state === "saving") {
    return <span role="status" className={clsx(base, "text-subtle")}><LoaderCircle size={13} className="animate-spin" /> Saving…</span>;
  }
  return (
    <Tooltip label={savedAt ? `All changes saved on this computer · ${new Date(savedAt).toLocaleTimeString()}` : "All changes are saved on this computer"}>
      <span role="status" className={clsx(base, "text-subtle")}><CloudCheck size={13} className="text-success" /> Saved</span>
    </Tooltip>
  );
}

function NewMenu() {
  const [open, setOpen] = useState(false);
  const [courseDialog, setCourseDialog] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const navigate = useUI((s) => s.navigate);
  const route = useUI((s) => s.route);
  const createLesson = useWorkspace((s) => s.createLesson);
  const createUnit = useWorkspace((s) => s.createUnit);
  const courses = useWorkspace((s) => s.courses);
  const masterId = useMasterCourseId();

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const contextCourseId =
    route.params?.courseId ??
    courses.find((c) => !c.archived && !c.isMaster)?.id;

  const items = [
    { label: "New course", icon: FolderPlus, run: () => setCourseDialog(true) },
    {
      label: "New lesson",
      icon: FilePlus2,
      run: () => {
        if (!contextCourseId) return;
        const l = createLesson({ courseId: contextCourseId, title: "Untitled lesson" });
        navigate("lessons", { lessonId: l.id });
      },
    },
    ...(masterId ? [{
      label: "New unit in master course",
      icon: BookPlus,
      run: () => {
        const u = createUnit(masterId, "New unit");
        navigate("courses", { courseId: masterId, tab: "curriculum", focus: u.id });
      },
    }] : []),
  ];

  return (
    <div ref={ref} className="relative">
      <Tooltip label="Create">
        <button
          onClick={() => setOpen((v) => !v)}
          aria-haspopup="menu"
          aria-expanded={open}
          className="inline-flex h-8.5 items-center gap-1 rounded-lg bg-accent pl-2.5 pr-2 text-[13px] font-medium text-accent-fg hover:bg-accent-hover"
        >
          <Plus size={16} strokeWidth={2.2} /> New <ChevronDown size={14} />
        </button>
      </Tooltip>
      {open && (
        <div role="menu" className="ed-fade-in absolute right-0 top-full z-40 mt-1.5 w-60 rounded-xl border border-line-strong bg-surface p-1 shadow-pop">
          {items.map((it) => (
            <button
              key={it.label}
              role="menuitem"
              onClick={() => { setOpen(false); it.run(); }}
              className="flex h-8.5 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13px] text-fg hover:bg-hover"
            >
              <it.icon size={16} className="text-muted" /> {it.label}
            </button>
          ))}
        </div>
      )}
      {courseDialog && <NewCourseDialog onClose={() => setCourseDialog(false)} />}
    </div>
  );
}
