import clsx from "clsx";
import { Bold, ImageIcon, Italic, Library, LoaderCircle, Trash2, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Button, Field, IconButton, Toggle, inputCls } from "@/components/ui";
import { errorMessage, isDesktop } from "@/core/data/backend";
import { track } from "@/core/data/persist";
import { useWorkspace } from "@/core/data/store";
import { documentsApi } from "@/core/documents/api";
import { fitScale, height, INSET_Y } from "@/core/documents/fit";
import { LAYOUTS, layoutOf } from "@/core/documents/layouts";
import { setImage, setList, setText, withSlot } from "@/core/documents/model";
import type { ImageSlot, ListStyle, Slide, SlotDef, StoredImage } from "@/core/documents/types";
import { haystack, previewKind } from "@/modules/library/meta";
import { showToast } from "@/shell/Toasts";
import { SlotText, type SlotTextHandle } from "./SlotText";

const ROLE_LABEL: Record<SlotDef["role"], string> = { title: "Title", head: "Heading", body: "Text", image: "Picture" };

function slotLabel(layout: string, def: SlotDef): string {
  const defs = layoutOf(layout).slots;
  const same = defs.filter((d) => d.role === def.role);
  if (def.name === "subtitle") return "Subtitle";
  if (def.name === "caption") return "Caption";
  if (layout === "quote") return def.role === "title" ? "Quote" : "Who said it";
  if (same.length < 2) return ROLE_LABEL[def.role];
  return `${ROLE_LABEL[def.role]} (${same.indexOf(def) === 0 ? "left" : "right"})`;
}

/** The right-hand panel: the slide's layout, each box's text or picture, and whether it is shown. */
export function Inspector({ slide, courseId, activeSlot, focusTick, onChange, onLayout, onActive, onImageStored }: {
  slide: Slide;
  courseId: string | null;
  activeSlot: string | null;
  /** Changes when a box on the slide is clicked: its text is focused. */
  focusTick: number;
  onChange: (s: Slide, group?: string) => void;
  onLayout: (layout: string) => void;
  onActive: (name: string) => void;
  onImageStored: (img: StoredImage) => void;
}) {
  const def = layoutOf(slide.layout);
  const refs = useRef<Record<string, SlotTextHandle | null>>({});
  useEffect(() => {
    if (activeSlot) refs.current[activeSlot]?.focus();
  }, [focusTick, activeSlot]);

  return (
    <aside className="flex h-full w-[300px] shrink-0 flex-col overflow-y-auto border-l border-line bg-surface p-3" aria-label="Slide settings">
      <Field label="Layout">
        <select className={inputCls()} value={def.id} onChange={(e) => onLayout(e.target.value)}>
          {LAYOUTS.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </Field>
      <div className="mt-4 space-y-4">
        {def.slots.map((d) => {
          const content = slide.slots[d.name];
          const label = slotLabel(def.id, d);
          if (d.kind === "image") {
            return (
              <ImageBox key={`${slide.id}-${d.name}`} label={label} courseId={courseId} image={content?.type === "image" ? content : null}
                onFocus={() => onActive(d.name)}
                onPick={(img) => { onImageStored(img); onChange(setImage(slide, d.name, { sha256: img.sha256, ext: img.ext, w: img.w, h: img.h })); }}
                onChange={(img) => onChange(withSlot(slide, d.name, img), `img-${d.name}`)} />
            );
          }
          const text = content?.type === "text" ? content : null;
          const list: ListStyle = text?.list ?? d.list;
          const scale = text ? fitScale(d, list, text.paras) : 1;
          const overflow = !!text && scale === 0.6 && height(d, list, text.paras, 0.6) > d.h - 2 * INSET_Y;
          return (
            <div key={`${slide.id}-${d.name}`} className={clsx("rounded-lg", activeSlot === d.name && "ring-2 ring-accent/30 ring-offset-4 ring-offset-surface")}>
              <div className="mb-1.5 flex items-center gap-1">
                <span className="text-xs font-medium text-muted">{label}</span>
                {scale < 1 && (
                  <span className={clsx("ml-1 text-[11px]", overflow ? "text-warning" : "text-subtle")} title="Text shrinks to fit the box">
                    {overflow ? "Too much text for the box" : `Shrunk to ${Math.round(scale * 100)} %`}
                  </span>
                )}
                <span className="ml-auto flex items-center">
                  <IconButton icon={Bold} label="Bold" shortcut="Ctrl+B" className="h-6 w-6" onMouseDown={(e) => e.preventDefault()} onClick={() => refs.current[d.name]?.wrap("**")} />
                  <IconButton icon={Italic} label="Italic" shortcut="Ctrl+I" className="h-6 w-6" onMouseDown={(e) => e.preventDefault()} onClick={() => refs.current[d.name]?.wrap("*")} />
                  {d.role !== "title" && (
                    <select aria-label={`${label}: list style`} className="ml-1 h-6 rounded-md border border-line bg-input px-1 text-[11.5px]" value={list}
                      onChange={(e) => onChange(setList(slide, d.name, e.target.value as ListStyle))}>
                      <option value="bullet">• Bullets</option>
                      <option value="number">1. Numbers</option>
                      <option value="none">No markers</option>
                    </select>
                  )}
                </span>
              </div>
              <SlotText
                ref={(h) => { refs.current[d.name] = h; }}
                label={label}
                placeholder={d.role === "title" ? "Title" : d.role === "head" ? "Heading" : "One line per point. Tab indents."}
                rows={d.role === "body" ? 6 : 2}
                paras={text?.paras ?? []}
                onFocus={() => onActive(d.name)}
                onChange={(typed) => onChange(setText(slide, d.name, typed), `text-${slide.id}-${d.name}`)}
              />
            </div>
          );
        })}
        {def.slots.length === 0 && <p className="text-[12.5px] text-muted">A blank slide has no boxes. Choose another layout to add text or a picture.</p>}
      </div>
      <div className="mt-5 flex items-center justify-between border-t border-line pt-3">
        <span className="text-[13px]">
          Hide this slide
          <span className="block text-[11.5px] text-muted">Skipped when presenting; kept in the file.</span>
        </span>
        <Toggle label="Hide this slide" checked={slide.hidden} onChange={(v) => onChange({ ...slide, hidden: v })} />
      </div>
    </aside>
  );
}

function ImageBox({ label, image, courseId, onPick, onChange, onFocus }: {
  label: string; image: ImageSlot | null; courseId: string | null;
  onPick: (img: StoredImage) => void; onChange: (img: ImageSlot | null) => void; onFocus: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [library, setLibrary] = useState(false);
  const run = async (fn: () => Promise<StoredImage | null>) => {
    setBusy(true);
    try {
      const img = await track(fn);
      if (img) onPick(img);
    } catch (e) {
      showToast({ message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div onFocus={onFocus}>
      <div className="mb-1.5 text-xs font-medium text-muted">{label}</div>
      {!isDesktop ? (
        <p className="text-[12.5px] text-muted">Pictures can be added in the desktop app.</p>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" icon={busy ? LoaderCircle : Upload} disabled={busy} onClick={() => void run(() => documentsApi.pickImage())}>
              {image ? "Replace…" : "Choose a picture…"}
            </Button>
            <Button size="sm" icon={Library} disabled={busy} onClick={() => setLibrary(true)}>From Library</Button>
            {image && <IconButton icon={Trash2} label="Remove picture" className="h-7 w-7" onClick={() => onChange(null)} />}
          </div>
          <p className="text-[11.5px] text-subtle">PNG, JPEG or GIF. You can also paste a copied picture (Ctrl+V) while the slide is selected.</p>
          {image && (
            <>
              <Field label="Describe the picture (for screen readers)">
                <input className={inputCls()} value={image.alt} maxLength={500} placeholder="e.g. Diagram of a mitochondrion"
                  onChange={(e) => onChange({ ...image, alt: e.target.value })} />
              </Field>
              <div role="radiogroup" aria-label="Fit" className="flex rounded-lg border border-line p-0.5 text-[12px]">
                {(["contain", "cover"] as const).map((f) => (
                  <button key={f} role="radio" aria-checked={image.fit === f} onClick={() => onChange({ ...image, fit: f })}
                    className={clsx("flex-1 rounded-md py-1", image.fit === f ? "bg-accent-soft font-medium text-accent" : "text-muted hover:text-fg")}>
                    {f === "contain" ? "Show all of it" : "Fill the box (crop)"}
                  </button>
                ))}
              </div>
              <p className="text-[11.5px] text-subtle">{image.w} × {image.h} px</p>
            </>
          )}
        </div>
      )}
      {library && (
        <LibraryImagePicker courseId={courseId} onClose={() => setLibrary(false)}
          onPick={(resourceId) => { setLibrary(false); void run(() => documentsApi.imageFromResource(resourceId)); }} />
      )}
    </div>
  );
}

function LibraryImagePicker({ courseId, onClose, onPick }: { courseId: string | null; onClose: () => void; onPick: (id: string) => void }) {
  const resources = useWorkspace((s) => s.resources);
  const [q, setQ] = useState("");
  const images = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return resources
      .filter((r) => previewKind(r.blob) === "image")
      .filter((r) => words.every((w) => haystack(r).includes(w)))
      .sort((a, b) => Number(b.courseId === courseId) - Number(a.courseId === courseId) || a.title.localeCompare(b.title))
      .slice(0, 200);
  }, [resources, q, courseId]);
  return (
    <Dialog title="A picture from the Library" width={560} onClose={onClose} footer={<Button variant="ghost" onClick={onClose}>Cancel</Button>}>
      <input className={inputCls("mb-3")} autoFocus placeholder="Search pictures" value={q} onChange={(e) => setQ(e.target.value)} />
      {images.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-muted">{resources.length ? "No pictures match." : "The Library has no pictures yet."}</p>
      ) : (
        <ul className="max-h-[360px] divide-y divide-line overflow-y-auto rounded-lg border border-line">
          {images.map((r) => (
            <li key={r.id}>
              <button onClick={() => onPick(r.id)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] hover:bg-hover">
                <ImageIcon size={15} className="shrink-0 text-muted" />
                <span className="truncate">{r.title}</span>
                {r.originalName && <span className="ml-auto truncate text-[11.5px] text-subtle">{r.originalName}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
