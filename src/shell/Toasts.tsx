import { X } from "lucide-react";
import { useEffect } from "react";
import { create } from "zustand";

/**
 * Short-lived messages at the bottom of the window, optionally with one action (e.g. Undo).
 * Lasting messages belong in the notifications panel instead.
 */
export interface Toast {
  id: number;
  message: string;
  action?: { label: string; run: () => void };
}

let next = 1;

export const useToasts = create<{ toasts: Toast[]; dismiss: (id: number) => void }>((set) => ({
  toasts: [],
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

export function showToast(t: Omit<Toast, "id">) {
  const toast = { ...t, id: next++ };
  useToasts.setState((s) => ({ toasts: [...s.toasts.slice(-2), toast] }));
  return toast.id;
}

function ToastItem({ t }: { t: Toast }) {
  const dismiss = useToasts((s) => s.dismiss);
  useEffect(() => {
    const timer = setTimeout(() => dismiss(t.id), t.action ? 8000 : 4000);
    return () => clearTimeout(timer);
  }, [t.id, t.action, dismiss]);
  return (
    <div role="status" className="ed-fade-in flex min-w-72 max-w-md items-center gap-3 rounded-xl border border-line bg-surface-2 py-2 pl-4 pr-2 text-[13px] text-fg shadow-pop">
      <span className="min-w-0 flex-1">{t.message}</span>
      {t.action && (
        <button
          onClick={() => { dismiss(t.id); t.action!.run(); }}
          className="shrink-0 rounded-md px-2 py-1 text-[13px] font-semibold text-accent hover:bg-hover"
        >
          {t.action.label}
        </button>
      )}
      <button onClick={() => dismiss(t.id)} aria-label="Dismiss" className="shrink-0 rounded-md p-1 text-subtle hover:bg-hover hover:text-fg">
        <X size={14} />
      </button>
    </div>
  );
}

export function Toasts() {
  const toasts = useToasts((s) => s.toasts);
  if (!toasts.length) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-5 z-40 flex flex-col items-center gap-2">
      {toasts.map((t) => (
        <div key={t.id} className="pointer-events-auto"><ToastItem t={t} /></div>
      ))}
    </div>
  );
}
