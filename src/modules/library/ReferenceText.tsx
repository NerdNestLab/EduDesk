import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { IconButton } from "@/components/ui";
import { html, plainText, type Segment } from "@/core/library/cite";

export function ReferenceText({ segments }: { segments: Segment[] }) {
  return <>{segments.map((s, i) => (s.italic ? <i key={i}>{s.text}</i> : <span key={i}>{s.text}</span>))}</>;
}

/** Copy references with italics kept where the target supports it (Word, Google Docs), plain text elsewhere. */
export async function copyReferences(list: Segment[][]): Promise<void> {
  const text = list.map(plainText).join("\n");
  const markup = list.map((s) => `<p>${html(s)}</p>`).join("");
  try {
    await navigator.clipboard.write([
      new ClipboardItem({ "text/plain": new Blob([text], { type: "text/plain" }), "text/html": new Blob([markup], { type: "text/html" }) }),
    ]);
  } catch {
    await navigator.clipboard.writeText(text);
  }
}

export function CopyButton({ list, label = "Copy reference" }: { list: Segment[][]; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <IconButton
      icon={done ? Check : Copy}
      label={done ? "Copied" : label}
      onClick={() => void copyReferences(list).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); })}
    />
  );
}
