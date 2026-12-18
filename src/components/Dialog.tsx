import { X } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { IconButton } from "./ui";

/** Modal dialog. With `dismissible={false}` it can only be closed by its own footer buttons. */
export function Dialog({ title, onClose, children, footer, width = 520, dismissible = true }: {
  title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: number; dismissible?: boolean;
}) {
  useEffect(() => {
    if (!dismissible) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, dismissible]);
  // Rendered on <body>, so a parent with a transform (e.g. an animated side panel) cannot trap it.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-6" onMouseDown={dismissible ? onClose : undefined}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="ed-fade-in flex max-h-[85vh] w-full flex-col rounded-2xl border border-line-strong bg-surface shadow-pop"
        style={{ maxWidth: width }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-line px-5 py-3">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          {dismissible && <span className="ml-auto"><IconButton icon={X} label="Close" onClick={onClose} /></span>}
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
