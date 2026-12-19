import clsx from "clsx";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type KeyboardEvent } from "react";
import { textareaClass } from "@/components/ui";
import { formatParas, parseParas } from "@/core/documents/markup";
import type { Para } from "@/core/documents/types";

export interface SlotTextHandle { focus: () => void; wrap: (mark: "**" | "*") => void }

const same = (raw: string, paras: Para[]) => formatParas(parseParas(raw)) === formatParas(paras);

/**
 * The text of one box, as typed: a line per paragraph, Tab / Shift+Tab to indent, **bold**
 * and *italic* (Ctrl+B, Ctrl+I). What is typed stays as typed while editing; the box only
 * takes the slide's text again when it changes from elsewhere (undo, another layout).
 */
export const SlotText = forwardRef<SlotTextHandle, {
  paras: Para[]; onChange: (typed: string) => void; label: string; placeholder: string; rows?: number; onFocus?: () => void;
}>(function SlotText({ paras, onChange, label, placeholder, rows = 3, onFocus }, ref) {
  const [raw, setRaw] = useState(() => formatParas(paras));
  const el = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!same(raw, paras)) setRaw(formatParas(paras));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paras]);

  const set = (next: string, selStart?: number, selEnd?: number) => {
    setRaw(next);
    onChange(next);
    if (selStart !== undefined) requestAnimationFrame(() => el.current?.setSelectionRange(selStart, selEnd ?? selStart));
  };

  const wrap = (mark: "**" | "*") => {
    const t = el.current;
    if (!t) return;
    const { selectionStart: a, selectionEnd: b } = t;
    const v = t.value;
    if (a === b) {
      set(v.slice(0, a) + mark + mark + v.slice(b), a + mark.length);
    } else {
      set(v.slice(0, a) + mark + v.slice(a, b) + mark + v.slice(b), a + mark.length, b + mark.length);
    }
    t.focus();
  };
  useImperativeHandle(ref, () => ({ focus: () => el.current?.focus(), wrap }));

  const indent = (out: boolean) => {
    const t = el.current!;
    const v = t.value;
    const start = v.lastIndexOf("\n", t.selectionStart - 1) + 1;
    const endNl = v.indexOf("\n", Math.max(t.selectionEnd - (t.selectionEnd > t.selectionStart ? 1 : 0), start));
    const end = endNl < 0 ? v.length : endNl;
    const lines = v.slice(start, end).split("\n");
    const next = lines.map((l) => {
      if (!out) return /^(\t| {2}){4}/.test(l) ? l : `\t${l}`;
      const m = /^(\t| {2})/.exec(l);
      return m ? l.slice(m[0].length) : l;
    }).join("\n");
    if (lines.length === 1) {
      // One line: keep the caret where it was in the text.
      const caret = Math.max(start, t.selectionStart + (next.length - (end - start)));
      set(v.slice(0, start) + next + v.slice(end), caret);
    } else {
      set(v.slice(0, start) + next + v.slice(end), start, start + next.length);
    }
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === "Tab" && !mod && !e.altKey) {
      e.preventDefault();
      indent(e.shiftKey);
    } else if (mod && !e.shiftKey && (e.key.toLowerCase() === "b" || e.key.toLowerCase() === "i")) {
      e.preventDefault();
      e.stopPropagation();
      wrap(e.key.toLowerCase() === "b" ? "**" : "*");
    }
  };

  return (
    <textarea
      ref={el}
      aria-label={label}
      placeholder={placeholder}
      value={raw}
      rows={rows}
      spellCheck
      onFocus={onFocus}
      onKeyDown={onKey}
      onChange={(e) => set(e.target.value)}
      className={clsx(textareaClass, "font-[inherit] [tab-size:3]")}
    />
  );
});
