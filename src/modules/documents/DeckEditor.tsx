import clsx from "clsx";
import {
  ArrowLeft, Check, Copy, Download, FileText, FolderOpen, History, LoaderCircle, MoreHorizontal, Palette, Play, Redo2, Trash2, Undo2,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, IconButton } from "@/components/ui";
import { errorMessage, isDesktop } from "@/core/data/backend";
import { track } from "@/core/data/persist";
import { useWorkspace } from "@/core/data/store";
import { documentsApi } from "@/core/documents/api";
import { deckToHandout } from "@/core/documents/generate";
import { changeLayout, layoutOf, STAGE_H, STAGE_W, THEMES } from "@/core/documents/layouts";
import { addSlide, deleteSlide, duplicateSlide, moveSlide, setImage, updateSlide } from "@/core/documents/model";
import { useDocuments } from "@/core/documents/store";
import type { Slide, StoredImage } from "@/core/documents/types";
import { useUI } from "@/core/state/ui";
import { CourseSelect } from "@/modules/assessments/shared";
import { showToast } from "@/shell/Toasts";
import { ExportDialog } from "./ExportDialog";
import { Inspector } from "./Inspector";
import { PresentMode } from "./PresentMode";
import { SlideSorter } from "./SlideSorter";
import { SlideView, useMediaUrl } from "./SlideView";
import { ThemeSwatch } from "./ThemeSwatch";
import { VersionsDialog } from "./VersionsDialog";

/** Saved / saving, for the editor's header. */
export function SaveState() {
  const dirty = useDocuments((s) => s.dirty.length > 0);
  const saving = useDocuments((s) => s.saving);
  return (
    <span className="flex items-center gap-1 text-[12px] text-muted" aria-live="polite">
      {saving || dirty ? <><LoaderCircle size={13} className="animate-spin" /> Saving…</> : <><Check size={13} /> {isDesktop ? "Saved" : "Kept in this tab"}</>}
    </span>
  );
}

export function TitleInput() {
  const title = useDocuments((s) => s.doc?.meta.title ?? "");
  const edit = useDocuments((s) => s.edit);
  return (
    <input aria-label="Title" value={title} maxLength={200} onChange={(e) => edit({ title: e.target.value }, "title")}
      className="min-w-0 flex-1 truncate rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-[15px] font-semibold outline-none hover:border-line focus:border-accent" />
  );
}

export function MoreMenu({ items }: { items: Array<{ label: string; icon: typeof Copy; run: () => void; danger?: boolean } | false> }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <IconButton icon={MoreHorizontal} label="More" onClick={() => setOpen((o) => !o)} />
      {open && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-30 mt-1 w-56 rounded-lg border border-line bg-surface py-1 shadow-pop">
            {items.filter(Boolean).map((it) => it && (
              <button key={it.label} onClick={() => { setOpen(false); it.run(); }}
                className={clsx("flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] hover:bg-hover", it.danger && "text-danger")}>
                <it.icon size={14} /> {it.label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export function DeckEditor() {
  const { doc, edit, undo, redo, past, future, duplicate, trash, create, noteMedia } = useDocuments();
  const navigate = useUI((s) => s.navigate);
  const lessons = useWorkspace((s) => s.lessons);
  const [current, setCurrent] = useState(0);
  const [activeSlot, setActiveSlot] = useState<string | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  const [dialog, setDialog] = useState<"export" | "versions" | "theme" | null>(null);
  const [presenting, setPresenting] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const [stageW, setStageW] = useState(720);
  const mediaUrl = useMediaUrl(doc?.media ?? {});

  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setStageW(Math.max(320, Math.min(r.width - 48, ((r.height - 40) * STAGE_W) / STAGE_H)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const slides = doc?.slides ?? [];
  const index = Math.min(current, Math.max(0, slides.length - 1));
  const slide = slides[index];
  // A box highlighted on one slide is not highlighted on the next.
  const slideId = slide?.id;
  useEffect(() => setActiveSlot(null), [slideId]);
  const setSlides = (next: Slide[], group?: string) => edit({ slides: next }, group);
  const changeSlide = (s: Slide, group?: string) => setSlides(updateSlide(slides, index, () => s), group);
  const add = () => {
    const r = addSlide(slides, index, slide?.layout === "title" || slide?.layout === "section" ? "title_content" : (slide?.layout ?? "title_content"));
    setSlides(r.slides);
    setCurrent(r.index);
  };
  const dup = (i: number) => {
    const r = duplicateSlide(slides, i);
    setSlides(r.slides);
    setCurrent(r.index);
  };
  const del = (i: number) => {
    if (slides.length < 2) return;
    const r = deleteSlide(slides, i);
    setSlides(r.slides);
    setCurrent(r.index);
    showToast({ message: `Deleted slide ${i + 1}.`, action: { label: "Undo", run: () => useDocuments.getState().undo() } });
  };
  const move = (from: number, to: number) => {
    setSlides(moveSlide(slides, from, to));
    setCurrent(to);
  };

  // Paste a copied picture onto the slide (when not typing in a text box).
  const stored = (img: StoredImage) => noteMedia(img.sha256, img.storedExt);
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (!isDesktop || !slide || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const file = [...(e.clipboardData?.files ?? [])].find((f) => /^image\/(png|jpeg|gif)$/.test(f.type));
      if (!file) return;
      e.preventDefault();
      // A slide without a picture box becomes "Text and picture" (its text keeps its place).
      const target = layoutOf(slide.layout).slots.some((d) => d.name === "image") ? slide : changeLayout(slide, "content_image").slide;
      void file.arrayBuffer()
        .then((buf) => track(() => documentsApi.addImage([...new Uint8Array(buf)])))
        .then((img) => {
          stored(img);
          changeSlide(setImage(target, "image", { sha256: img.sha256, ext: img.ext, w: img.w, h: img.h }));
        })
        .catch((err) => showToast({ message: errorMessage(err) }));
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (presenting || dialog) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && key === "z" && !e.shiftKey) { e.preventDefault(); undo(); }
      else if (mod && (key === "y" || (key === "z" && e.shiftKey))) { e.preventDefault(); redo(); }
      else if (mod && key === "m") { e.preventDefault(); add(); }
      else if (mod && key === "d" && !(e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement)) { e.preventDefault(); dup(index); }
      else if (e.key === "F5") { e.preventDefault(); setPresenting(true); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!doc) return null;
  const lesson = lessons.find((l) => l.id === doc.meta.lessonId);

  const makeHandout = async () => {
    try {
      const d = await create({ kind: "handout", title: `${doc.meta.title}: notes handout`, courseId: doc.meta.courseId, lessonId: doc.meta.lessonId, source: "deck", paper: doc.meta.paper, body: deckToHandout(slides) });
      navigate("documents", { id: d.meta.id });
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center gap-2 border-b border-line bg-surface px-3 py-2">
        <IconButton icon={ArrowLeft} label="All documents" onClick={() => navigate("documents", doc.meta.courseId ? { courseId: doc.meta.courseId } : undefined)} />
        <TitleInput />
        <SaveState />
        <div className="mx-1 h-5 w-px bg-line" />
        <IconButton icon={Undo2} label="Undo" shortcut="Ctrl+Z" disabled={!past.length} onClick={undo} />
        <IconButton icon={Redo2} label="Redo" shortcut="Ctrl+Y" disabled={!future.length} onClick={redo} />
        <div className="relative">
          <IconButton icon={Palette} label="Theme" active={dialog === "theme"} onClick={() => setDialog(dialog === "theme" ? null : "theme")} />
          {dialog === "theme" && (
            <>
              <div className="fixed inset-0 z-20" onClick={() => setDialog(null)} />
              <div role="radiogroup" aria-label="Theme" className="absolute right-0 z-30 mt-1 grid w-[330px] grid-cols-3 gap-2 rounded-lg border border-line bg-surface p-2 shadow-pop">
                {THEMES.map((t) => (
                  <button key={t.id} role="radio" aria-checked={doc.meta.themeId === t.id} onClick={() => edit({ themeId: t.id })}
                    className={clsx("rounded-md border p-1 text-left", doc.meta.themeId === t.id ? "border-accent ring-2 ring-accent/25" : "border-line hover:border-line-strong")}>
                    <ThemeSwatch theme={t} />
                    <div className="mt-0.5 text-[11.5px]">{t.name}</div>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
        <Button icon={Play} onClick={() => setPresenting(true)} title="Present (F5)">Present</Button>
        {isDesktop && <Button variant="primary" icon={Download} onClick={() => setDialog("export")}>Export</Button>}
        <MoreMenu items={[
          isDesktop && { label: "Versions…", icon: History, run: () => setDialog("versions") },
          { label: "Make a notes handout", icon: FileText, run: () => void makeHandout() },
          { label: "Duplicate presentation", icon: Copy, run: () => void duplicate(doc.meta.id).then((d) => navigate("documents", { id: d.meta.id })).catch((e) => showToast({ message: errorMessage(e) })) },
          doc.meta.hasOriginal && { label: "Open the original file", icon: FolderOpen, run: () => void documentsApi.openOriginal(doc.meta.id).catch((e) => showToast({ message: errorMessage(e) })) },
          { label: "Move to Trash", icon: Trash2, danger: true, run: () => { const { id, title, courseId } = doc.meta; void trash(id, title).then(() => navigate("documents", courseId ? { courseId } : undefined)); } },
        ]} />
      </header>
      <div className="flex min-h-0 flex-1">
        <SlideSorter slides={slides} themeId={doc.meta.themeId} current={index} mediaUrl={mediaUrl}
          onSelect={(i) => { setCurrent(i); setActiveSlot(null); }} onMove={move} onAdd={add} onDuplicate={dup} onDelete={del} />
        <div className="flex min-w-0 flex-1 flex-col bg-app">
          <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 pt-3 text-[12px] text-muted">
            <span>Slide {index + 1} of {slides.length}</span>
            {lesson && <span>· From the lesson <button className="text-accent hover:underline" onClick={() => navigate("lessons", { lessonId: lesson.id })}>{lesson.title}</button></span>}
            {doc.meta.source === "import" && doc.meta.sourceName && <span>· Imported from {doc.meta.sourceName}</span>}
            <span className="ml-auto flex items-center gap-2">
              <span>Course</span>
              <CourseSelect value={doc.meta.courseId ?? ""} onChange={(v) => edit({ courseId: v || null })} allowShared className="h-7 w-56 text-[12px]" />
            </span>
          </div>
          <div ref={stage} className="flex min-h-0 flex-1 items-center justify-center p-4">
            {slide ? (
              <SlideView slide={slide} themeId={doc.meta.themeId} width={stageW} mediaUrl={mediaUrl} activeSlot={activeSlot}
                className="rounded-md shadow-pop ring-1 ring-line"
                onSlot={(name) => { setActiveSlot(name); setFocusTick((t) => t + 1); }} />
            ) : (
              <Button variant="primary" onClick={add}>Add a slide</Button>
            )}
          </div>
          {slide && (
            <div className="shrink-0 border-t border-line bg-surface px-4 py-2">
              <label className="mb-1 block text-xs font-medium text-muted" htmlFor="slide-notes">Speaker notes</label>
              <textarea id="slide-notes" rows={3} value={slide.notes} placeholder="What to say on this slide. Only you see these."
                onChange={(e) => changeSlide({ ...slide, notes: e.target.value }, `notes-${slide.id}`)}
                className="w-full resize-y rounded-lg border border-line bg-input px-3 py-2 text-[13px] leading-relaxed outline-none focus:border-accent focus:ring-2 focus:ring-accent/25" />
            </div>
          )}
        </div>
        {slide && (
          <Inspector slide={slide} courseId={doc.meta.courseId} activeSlot={activeSlot} focusTick={focusTick}
            onChange={changeSlide} onActive={setActiveSlot} onImageStored={stored}
            onLayout={(layout) => {
              const r = changeLayout(slide, layout);
              changeSlide(r.slide);
              if (r.lostPicture) showToast({ message: "This layout has no picture, so the picture was removed.", action: { label: "Undo", run: () => useDocuments.getState().undo() } });
            }} />
        )}
      </div>
      {dialog === "export" && <ExportDialog doc={doc} onClose={() => setDialog(null)} />}
      {dialog === "versions" && <VersionsDialog id={doc.meta.id} onClose={() => setDialog(null)} />}
      {presenting && <PresentMode slides={slides} themeId={doc.meta.themeId} start={index} mediaUrl={mediaUrl}
        onClose={(last) => { setPresenting(false); setCurrent(last); }} />}
    </div>
  );
}
