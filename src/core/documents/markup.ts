import type { Run } from "@/core/export/document";
import type { Para } from "./types";

/**
 * The text of a slide box as the teacher types it: one line per paragraph, a tab (or two
 * spaces) per indent level, **bold** and *italic*. A backslash keeps a * as a star. This is the
 * only markup there is; everything else is plain text.
 */

type Tok = { t: "text"; s: string } | { t: "mark"; n: 1 | 2 | 3 };

function tokens(s: string): Tok[] {
  const out: Tok[] = [];
  let buf = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === "\\" && (s[i + 1] === "*" || s[i + 1] === "\\")) {
      buf += s[i + 1];
      i++;
    } else if (c === "*") {
      let n = 1;
      while (s[i + n] === "*" && n < 3) n++;
      if (buf) out.push({ t: "text", s: buf });
      buf = "";
      out.push({ t: "mark", n: n as 1 | 2 | 3 });
      i += n - 1;
    } else {
      buf += c;
    }
  }
  if (buf) out.push({ t: "text", s: buf });
  return out;
}

function runsOf(toks: Tok[]): { runs: Run[]; open: number } {
  let bold = false;
  let italic = false;
  let lastOpen = -1;
  const runs: Run[] = [];
  toks.forEach((t, i) => {
    if (t.t === "text") {
      const prev = runs[runs.length - 1];
      if (prev && !!prev.bold === bold && !!prev.italic === italic) prev.text += t.s;
      else runs.push({ text: t.s, ...(bold && { bold: true }), ...(italic && { italic: true }) });
      return;
    }
    if (t.n !== 1) bold = !bold;
    if (t.n !== 2) italic = !italic;
    if (bold || italic) lastOpen = i;
  });
  return { runs, open: bold || italic ? lastOpen : -1 };
}

/** Runs of one line of typed text. A marker that is never closed stays a plain star. */
export function parseRuns(line: string): Run[] {
  let toks = tokens(line);
  for (let guard = 0; guard < 50; guard++) {
    const { runs, open } = runsOf(toks);
    if (open < 0) return runs.filter((r) => r.text);
    const m = toks[open] as Extract<Tok, { t: "mark" }>;
    toks = [...toks.slice(0, open), { t: "text", s: "*".repeat(m.n) }, ...toks.slice(open + 1)];
  }
  return [{ text: line }];
}

export function parseParas(text: string): Para[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  while (lines.length && !lines[lines.length - 1]!.trim()) lines.pop();
  return lines.map((raw) => {
    let level = 0;
    let i = 0;
    while (level < 4) {
      if (raw[i] === "\t") i += 1;
      else if (raw.startsWith("  ", i)) i += 2;
      else break;
      level++;
    }
    while (raw[i] === "\t" || raw[i] === " ") i++;
    return { level, runs: parseRuns(raw.slice(i).trimEnd()) };
  });
}

const escape = (s: string) => s.replace(/\\/g, "\\\\").replace(/\*/g, "\\*");

export function formatRuns(runs: Run[]): string {
  const merged: Run[] = [];
  for (const r of runs) {
    if (!r.text) continue;
    const prev = merged[merged.length - 1];
    if (prev && !!prev.bold === !!r.bold && !!prev.italic === !!r.italic) prev.text += r.text;
    else merged.push({ ...r });
  }
  return merged
    .map((r) => {
      const mark = r.bold && r.italic ? "***" : r.bold ? "**" : r.italic ? "*" : "";
      // Markers hug the words: spaces at the edges stay outside them.
      const m = /^(\s*)(.*?)(\s*)$/s.exec(r.text)!;
      return m[2] ? `${m[1]}${mark}${escape(m[2])}${mark}${m[3]}` : r.text;
    })
    .join("");
}

export function formatParas(paras: Para[]): string {
  return paras.map((p) => "\t".repeat(Math.min(p.level, 4)) + formatRuns(p.runs)).join("\n");
}
