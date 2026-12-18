import clsx from "clsx";
import { BellOff, CheckCheck } from "lucide-react";
import { useEffect, useRef } from "react";
import { useWorkspace } from "@/core/data/store";
import { relativeTime } from "@/core/util/format";

export function NotificationsPopover({ onClose }: { onClose: () => void }) {
  const notifications = useWorkspace((s) => s.notifications);
  const markAll = useWorkspace((s) => s.markAllNotificationsRead);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (!ref.current?.parentElement?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return (
    <div ref={ref} className="ed-fade-in absolute right-0 top-full z-40 mt-1.5 w-90 rounded-xl border border-line-strong bg-surface shadow-pop">
      <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <span className="text-[13px] font-semibold">Notifications</span>
        <button onClick={markAll} className="inline-flex items-center gap-1 text-xs text-accent hover:underline">
          <CheckCheck size={14} /> Mark all read
        </button>
      </div>
      {notifications.length === 0 ? (
        <div className="flex flex-col items-center gap-2 px-4 py-8 text-[13px] text-muted">
          <BellOff size={18} /> You're all caught up.
        </div>
      ) : (
        <ul className="max-h-96 overflow-y-auto p-1">
          {notifications.map((n) => (
            <li key={n.id} className="flex gap-3 rounded-lg px-3 py-2.5 hover:bg-hover">
              <span
                className={clsx(
                  "mt-1.5 h-2 w-2 shrink-0 rounded-full",
                  n.read ? "bg-line-strong" : n.tone === "warning" ? "bg-warning" : n.tone === "success" ? "bg-success" : "bg-accent",
                )}
              />
              <div className="min-w-0">
                <p className={clsx("text-[13px]", n.read ? "text-muted" : "font-medium text-fg")}>{n.title}</p>
                <p className="text-xs text-muted">{n.body}</p>
                <p className="mt-0.5 text-[11px] text-subtle">{relativeTime(n.at)}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
