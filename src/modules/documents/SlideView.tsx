import { convertFileSrc } from "@tauri-apps/api/core";
import clsx from "clsx";
import { ImageIcon } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { LibraryInfo } from "@/core/data/backend";
import { fitScale, indent, INSET_X, INSET_Y, LINE, MARKER_INDENT, SPACE_BEFORE } from "@/core/documents/fit";
import { layoutOf, STAGE_H, STAGE_W, themeOf } from "@/core/documents/layouts";
import type { Slide, SlotDef, TextSlot, Theme } from "@/core/documents/types";
import { libraryInfo } from "@/modules/library/meta";

/** A slide as wide as its container (list cards). */
export function FluidSlide({ slide, themeId }: { slide: Slide; themeId: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  const mediaUrl = useMediaUrl({});
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={box} className="pointer-events-none aspect-[16/9] w-full">
      {w > 0 && <SlideView slide={slide} themeId={themeId} width={w} mediaUrl={mediaUrl} />}
    </div>
  );
}

/** Where a stored picture can be loaded from (desktop); null in the browser preview. */
export function useMediaUrl(media: Record<string, string>): (sha: string) => string | null {
  const [li, setLi] = useState<LibraryInfo | null>(null);
  useEffect(() => {
    void libraryInfo().then(setLi).catch(() => setLi(null));
  }, []);
  return (sha) => {
    const ext = media[sha];
    if (!li || ext === undefined) return null;
    const name = ext ? `${sha}.${ext}` : sha;
    return convertFileSrc([li.filesDir, sha.slice(0, 2), name].join(li.pathSeparator));
  };
}

const PROMPT: Record<SlotDef["role"], string> = {
  title: "Click to add a title",
  head: "Add a heading",
  body: "Click to add text",
  image: "Add a picture",
};

const font = (name: string) => `"${name}", Calibri, Carlito, "Segoe UI", "Helvetica Neue", Arial, sans-serif`;

function TextBox({ def, slot, theme }: { def: SlotDef; slot: TextSlot; theme: Theme }) {
  const scale = fitScale(def, slot.list, slot.paras);
  const color = def.role === "title" ? theme.heading : def.accent ? theme.accent : def.muted ? theme.muted : theme.text;
  const counters = [0, 0, 0, 0, 0];
  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden"
      style={{
        padding: `${INSET_Y}px ${INSET_X}px`,
        justifyContent: def.anchor === "b" ? "flex-end" : def.anchor === "ctr" ? "center" : "flex-start",
        textAlign: def.align === "ctr" ? "center" : def.align === "r" ? "right" : "left",
        color: `#${color}`,
        fontFamily: font(def.role === "title" || def.role === "head" ? theme.headingFont : theme.bodyFont),
        fontWeight: def.bold ? 700 : 400,
        fontStyle: def.italic ? "italic" : "normal",
      }}
    >
      {slot.paras.map((p, i) => {
        const level = Math.min(p.level, 4);
        const size = def.sizes[level]! * scale;
        counters[level]! += 1;
        for (let k = level + 1; k < 5; k++) counters[k] = 0;
        const marker = slot.list === "number" ? `${counters[level]}.` : slot.list === "bullet" ? "•" : "";
        return (
          <div
            key={i}
            className="relative"
            style={{ fontSize: size, lineHeight: LINE, marginTop: i ? size * SPACE_BEFORE : 0, paddingLeft: indent(slot.list, level), minHeight: size * LINE, overflowWrap: "anywhere" }}
          >
            {marker && (
              <span aria-hidden className="absolute" style={{ left: indent(slot.list, level) - MARKER_INDENT, color: `#${theme.accent}`, fontWeight: 400, fontStyle: "normal" }}>
                {marker}
              </span>
            )}
            {p.runs.map((r, j) => (
              <span key={j} style={{ fontWeight: r.bold ? 700 : undefined, fontStyle: r.italic ? "italic" : undefined }}>{r.text}</span>
            ))}
          </div>
        );
      })}
    </div>
  );
}

/**
 * One slide, drawn on its 960 × 540 stage and scaled to `width` pixels. The same layouts,
 * theme colours and shrink-to-fit as the PDF and PowerPoint exports. In the editor
 * (`onSlot`), empty boxes show what goes there and can be clicked.
 */
export const SlideView = memo(function SlideView({ slide, themeId, width, mediaUrl, onSlot, activeSlot, className }: {
  slide: Slide;
  themeId: string;
  width: number;
  mediaUrl?: (sha: string) => string | null;
  onSlot?: (name: string) => void;
  activeSlot?: string | null;
  className?: string;
}) {
  const theme = themeOf(themeId);
  const def = layoutOf(slide.layout);
  const k = width / STAGE_W;
  return (
    <div className={clsx("relative shrink-0 overflow-hidden", className)} style={{ width, height: STAGE_H * k, background: `#${theme.background}` }}>
      <div className="absolute left-0 top-0 origin-top-left" style={{ width: STAGE_W, height: STAGE_H, transform: `scale(${k})` }}>
        {def.slots.map((s) => {
          const content = slide.slots[s.name];
          const empty = !content || (content.type === "text" && !content.paras.length);
          const editable = !!onSlot;
          if (empty && !editable) return null;
          return (
            <div
              key={s.name}
              onMouseDown={editable ? (e) => { e.preventDefault(); onSlot(s.name); } : undefined}
              className={clsx("absolute", editable && "cursor-text rounded-[3px]", editable && (activeSlot === s.name ? "outline outline-2 outline-accent" : "hover:outline hover:outline-1 hover:outline-accent/60"))}
              style={{ left: s.x, top: s.y, width: s.w, height: s.h }}
            >
              {content?.type === "text" && content.paras.length > 0 && <TextBox def={s} slot={content} theme={theme} />}
              {content?.type === "image" && (() => {
                const src = mediaUrl?.(content.sha256);
                return src ? (
                  <img src={src} alt={content.alt} draggable={false} className="h-full w-full" style={{ objectFit: content.fit }} />
                ) : (
                  <div className="flex h-full w-full items-center justify-center" style={{ background: `#${theme.muted}22`, color: `#${theme.muted}` }}>
                    <ImageIcon size={48} />
                  </div>
                );
              })()}
              {empty && editable && (
                <div
                  className="flex h-full w-full items-center justify-center rounded-[3px] border-2 border-dashed text-center"
                  style={{ borderColor: `#${theme.muted}66`, color: `#${theme.muted}`, fontSize: s.role === "title" ? 28 : 20, fontFamily: font(theme.bodyFont) }}
                >
                  {s.kind === "image" ? <span className="flex flex-col items-center gap-2"><ImageIcon size={44} />{PROMPT.image}</span> : PROMPT[s.role]}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
});
