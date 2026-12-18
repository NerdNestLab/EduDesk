import { CircleCheck, Info } from "lucide-react";
import { Dialog } from "@/components/Dialog";
import { Button } from "@/components/ui";
import type { ImportResult, ReportKind } from "@/core/documents/types";

/** What each kind of change means, in the teacher's words. */
const TEXT: Record<ReportKind, string> = {
  master_replaced: "The design (background, fonts and colours) was replaced with an EduDesk theme. The text keeps its place.",
  aspect_converted: "The slides were not widescreen (16:9); they are widescreen now.",
  text_boxes_merged: "Several text boxes on a slide were joined into one box.",
  table_flattened: "Tables became lines of text, with cells separated by “|”.",
  image_dropped: "Some pictures were left out: only one picture per slide is kept, and only PNG, JPEG and GIF pictures.",
  chart_dropped: "Charts were left out.",
  smartart_dropped: "SmartArt diagrams were left out.",
  media_dropped: "Video and sound were left out.",
  shape_dropped: "Drawn shapes, lines and arrows without text were left out.",
  formatting_simplified: "Text formatting was simplified to bold and italic (colours, sizes and fonts come from the theme).",
  animations_ignored: "Animations and transitions were left out.",
  notes_trimmed: "Very long speaker notes were shortened.",
};

function slidesText(slides: number[]): string {
  if (!slides.length) return "";
  if (slides.length > 8) return ` (slides ${slides.slice(0, 8).join(", ")} and ${slides.length - 8} more)`;
  return slides.length === 1 ? ` (slide ${slides[0]})` : ` (slides ${slides.join(", ")})`;
}

export function ImportReportDialog({ result, onClose, onOpen }: { result: ImportResult; onClose: () => void; onOpen: () => void }) {
  const { document: d, report } = result;
  const changes = report.filter((r) => r.kind !== "master_replaced");
  return (
    <Dialog title="PowerPoint imported" onClose={onClose} width={560}
      footer={<>
        <Button variant="ghost" onClick={onClose}>Close</Button>
        <Button variant="primary" onClick={onOpen}>Open presentation</Button>
      </>}>
      <div className="space-y-3 text-[13px]">
        <p className="flex items-start gap-2">
          <CircleCheck size={16} className="mt-0.5 shrink-0 text-success" />
          <span><b>{d.meta.title}</b>: {d.slides.length} {d.slides.length === 1 ? "slide" : "slides"} with their titles, text, speaker notes and pictures.</span>
        </p>
        <p className="text-muted">What changed on the way in:</p>
        <ul className="space-y-1.5">
          {report.map((r) => (
            <li key={r.kind} className="flex items-start gap-2">
              <Info size={14} className="mt-0.5 shrink-0 text-info" />
              <span>{TEXT[r.kind] ?? r.kind}{slidesText(r.slides)}</span>
            </li>
          ))}
        </ul>
        {changes.length === 0 && <p className="text-muted">Nothing else was lost.</p>}
        <p className="text-[12px] text-muted">The original file is kept unchanged: open it any time from the presentation's menu.</p>
      </div>
    </Dialog>
  );
}
