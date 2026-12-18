import clsx from "clsx";
import { Copy, EyeOff, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { IconButton } from "@/components/ui";
import { slideTitle } from "@/core/documents/layouts";
import type { Slide } from "@/core/documents/types";
import { SlideView } from "./SlideView";

/**
 * The slide list down the left: click to select, drag to reorder (plain HTML drag and drop),
 * Alt+↑/↓ to move the selected slide, Delete to remove it.
 */
export function SlideSorter({ slides, themeId, current, mediaUrl, onSelect, onMove, onAdd, onDuplicate, onDelete }: {
  slides: Slide[];
  themeId: string;
  current: number;
  mediaUrl: (sha: string) => string | null;
  onSelect: (i: number) => void;
  onMove: (from: number, to: number) => void;
  onAdd: () => void;
  onDuplicate: (i: number) => void;
  onDelete: (i: number) => void;
}) {
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);

  const drop = (to: number) => {
    if (drag !== null) onMove(drag, to > drag ? to - 1 : to);
    setDrag(null);
    setOver(null);
  };

  return (
    <div
      className="flex h-full w-[196px] shrink-0 flex-col border-r border-line bg-surface"
      onKeyDown={(e) => {
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
        if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
          e.preventDefault();
          const to = current + (e.key === "ArrowUp" ? -1 : 1);
          if (to >= 0 && to < slides.length) onMove(current, to);
        } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          onSelect(Math.max(0, Math.min(slides.length - 1, current + (e.key === "ArrowUp" ? -1 : 1))));
        } else if (e.key === "Delete" && slides.length > 1) {
          e.preventDefault();
          onDelete(current);
        }
      }}
    >
      <ol className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2" aria-label="Slides">
        {slides.map((s, i) => (
          <li
            key={s.id || i}
            draggable
            onDragStart={(e) => { setDrag(i); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(i)); }}
            onDragEnd={() => { setDrag(null); setOver(null); }}
            onDragOver={(e) => {
              if (drag === null) return;
              e.preventDefault();
              const r = e.currentTarget.getBoundingClientRect();
              setOver(e.clientY < r.top + r.height / 2 ? i : i + 1);
            }}
            onDrop={(e) => { e.preventDefault(); if (over !== null) drop(over); }}
            className="group relative"
          >
            {over === i && drag !== null && <div className="absolute -top-1 left-0 right-0 h-0.5 rounded bg-accent" />}
            {over === i + 1 && i === slides.length - 1 && drag !== null && <div className="absolute -bottom-1 left-0 right-0 h-0.5 rounded bg-accent" />}
            <button
              onClick={() => onSelect(i)}
              aria-current={i === current}
              aria-label={`Slide ${i + 1}${slideTitle(s) ? `: ${slideTitle(s)}` : ""}${s.hidden ? " (hidden)" : ""}`}
              className={clsx("flex w-full items-start gap-1.5 rounded-lg p-1 text-left", i === current ? "bg-accent-soft" : "hover:bg-hover", drag === i && "opacity-40")}
            >
              <span className={clsx("w-4 shrink-0 pt-0.5 text-right text-[11px] tabular-nums", i === current ? "text-accent" : "text-subtle")}>{i + 1}</span>
              <span className={clsx("relative overflow-hidden rounded border", i === current ? "border-accent" : "border-line", s.hidden && "opacity-45")}>
                <SlideView slide={s} themeId={themeId} width={150} mediaUrl={mediaUrl} />
                {s.hidden && <EyeOff size={14} className="absolute right-1 top-1 rounded bg-surface/90 p-px text-muted" />}
              </span>
            </button>
            <div className="absolute bottom-1.5 right-1.5 hidden gap-0.5 rounded-md bg-surface/95 shadow-sm group-hover:flex">
              <IconButton icon={Copy} label="Duplicate slide" className="h-6 w-6" onClick={() => onDuplicate(i)} />
              {slides.length > 1 && <IconButton icon={Trash2} label="Delete slide" className="h-6 w-6" onClick={() => onDelete(i)} />}
            </div>
          </li>
        ))}
      </ol>
      <div className="border-t border-line p-2">
        <button onClick={onAdd} className="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-line-strong text-[12.5px] text-muted hover:bg-hover hover:text-fg">
          <Plus size={14} /> New slide <span className="text-subtle">Ctrl+M</span>
        </button>
      </div>
    </div>
  );
}
