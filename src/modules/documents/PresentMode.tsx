import { X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { STAGE_H, STAGE_W } from "@/core/documents/layouts";
import type { Slide } from "@/core/documents/types";
import { SlideView } from "./SlideView";

/**
 * The deck full-screen, hidden slides skipped. → / Space / click: next; ← / Backspace: back;
 * Home / End; Esc ends. Starts at the selected slide (or the next shown one).
 */
export function PresentMode({ slides, themeId, start, mediaUrl, onClose }: {
  slides: Slide[]; themeId: string; start: number; mediaUrl: (sha: string) => string | null; onClose: (lastIndex: number) => void;
}) {
  const shown = useMemo(() => slides.map((s, i) => ({ s, i })).filter((x) => !x.s.hidden), [slides]);
  const [at, setAt] = useState(() => Math.max(0, shown.findIndex((x) => x.i >= start)));
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });

  useEffect(() => {
    const el = document.documentElement;
    if (!document.fullscreenElement) void el.requestFullscreen?.().catch(() => undefined);
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, []);

  const end = () => onClose(shown[at]?.i ?? start);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const last = shown.length - 1;
      if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter", "n"].includes(e.key)) setAt((a) => Math.min(last, a + 1));
      else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace", "p"].includes(e.key)) setAt((a) => Math.max(0, a - 1));
      else if (e.key === "Home") setAt(0);
      else if (e.key === "End") setAt(last);
      else if (e.key === "Escape") end();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });
  // Leaving full screen with the system's own key ends the show too.
  useEffect(() => {
    const onFs = () => { if (!document.fullscreenElement) end(); };
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  });

  const width = Math.min(size.w, (size.h * STAGE_W) / STAGE_H);
  const cur = shown[at];
  return createPortal(
    <div role="dialog" aria-label="Presenting" className="fixed inset-0 z-[100] flex cursor-none items-center justify-center bg-black"
      onClick={() => setAt((a) => Math.min(shown.length - 1, a + 1))}
      onContextMenu={(e) => { e.preventDefault(); setAt((a) => Math.max(0, a - 1)); }}
      onMouseMove={(e) => e.currentTarget.classList.remove("cursor-none")}>
      {cur ? (
        <SlideView slide={cur.s} themeId={themeId} width={width} mediaUrl={mediaUrl} />
      ) : (
        <p className="text-white/70">Every slide is hidden.</p>
      )}
      <div className="group absolute right-3 top-3">
        <button aria-label="End the show (Esc)" onClick={(e) => { e.stopPropagation(); end(); }}
          className="rounded-full bg-white/10 p-2 text-white/60 opacity-0 transition-opacity hover:bg-white/20 hover:text-white group-hover:opacity-100 focus:opacity-100">
          <X size={18} />
        </button>
      </div>
      <div className="absolute bottom-3 right-4 text-[12px] tabular-nums text-white/40">{shown.length ? `${at + 1} / ${shown.length}` : ""}</div>
    </div>,
    document.body,
  );
}
