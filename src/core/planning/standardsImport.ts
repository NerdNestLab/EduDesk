/**
 * Read a list of standards pasted from a document, a web page or a spreadsheet, or opened from a
 * CSV file. Understood:
 *   - spreadsheet rows (tab- or comma-separated) with a header naming the columns (code, text or
 *     standard or description, group or strand or domain), or without one: code, text or
 *     group, code, text;
 *   - plain lines "LS.1 Explain …", "LS.1: Explain …", "LS.1 – Explain …", or just the text;
 *   - heading lines ("Life science:" or "# Life science") that group the lines after them.
 */
import { parseCSV } from "@/core/export/csv";

export interface ParsedStandard { code: string; text: string; grouping: string }
export interface ParsedStandards { standards: ParsedStandard[]; skipped: number }

const CODE = /^([A-Za-z]{0,12}[\w]*[\d][\w.\-/]*|[A-Z]{1,6}[.\-]?[A-Z\d]{1,6}(?:[.\-][A-Za-z\d]+)*)$/;

function looksLikeCode(s: string): boolean {
  return s.length > 0 && s.length <= 24 && !/\s/.test(s) && CODE.test(s) && /\d/.test(s);
}

function headerIndex(header: string[]): { code: number; text: number; group: number } | null {
  const h = header.map((x) => x.trim().toLowerCase());
  const find = (...names: string[]) => h.findIndex((x) => names.some((n) => x === n || x.startsWith(n)));
  const text = find("text", "standard", "description", "statement", "outcome");
  if (text < 0) return null;
  return { code: find("code", "id", "number", "ref"), text, group: find("group", "strand", "domain", "category", "heading", "area") };
}

export function parseStandards(raw: string): ParsedStandards {
  const text = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (!text) return { standards: [], skipped: 0 };
  const lines = text.split("\n");
  const tabbed = lines.filter((l) => l.includes("\t")).length >= Math.max(1, Math.ceil(lines.length / 2));
  const csvLike = !tabbed && lines.length > 1 && headerIndex(parseCSV(lines[0]!)[0] ?? []) !== null;
  if (tabbed || csvLike) return fromRows(tabbed ? lines.map((l) => l.split("\t")) : parseCSV(text));
  return fromLines(lines);
}

function fromRows(rows: string[][]): ParsedStandards {
  const cells = rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean));
  if (!cells.length) return { standards: [], skipped: 0 };
  const idx = headerIndex(cells[0]!);
  let body = cells;
  if (idx) body = cells.slice(1);
  const out: ParsedStandard[] = [];
  let skipped = 0;
  for (const r of body) {
    let code = "", t = "", grouping = "";
    if (idx) {
      code = idx.code >= 0 ? r[idx.code] ?? "" : "";
      t = r[idx.text] ?? "";
      grouping = idx.group >= 0 ? r[idx.group] ?? "" : "";
    } else {
      const filled = r.filter(Boolean);
      const [a = "", b = ""] = filled;
      if (filled.length >= 3) [grouping, code, t] = [a, b, filled.slice(2).join(" ")];
      else if (filled.length === 2) [code, t] = looksLikeCode(a) || a.length <= 24 ? [a, b] : ["", filled.join(" ")];
      else t = filled[0] ?? "";
    }
    if (!t.trim()) { skipped++; continue; }
    out.push({ code: code.trim(), text: t.trim(), grouping: grouping.trim() });
  }
  return { standards: out, skipped };
}

function fromLines(lines: string[]): ParsedStandards {
  const out: ParsedStandard[] = [];
  let grouping = "";
  for (const line0 of lines) {
    const line = line0.trim().replace(/^[-*•·▪]\s+/, "");
    if (!line) continue;
    const heading = /^#{1,6}\s+(.+)$/.exec(line) ?? (/^([^:]{2,80}):$/.exec(line));
    if (heading) { grouping = heading[1]!.trim(); continue; }
    const m = /^(\S+?)[:.)]?\s+[-–—:]?\s*(.+)$/.exec(line);
    if (m && looksLikeCode(m[1]!.replace(/[:)]$/, ""))) {
      out.push({ code: m[1]!.replace(/[:)]$/, ""), text: m[2]!.trim(), grouping });
    } else {
      out.push({ code: "", text: line, grouping });
    }
  }
  return { standards: out, skipped: 0 };
}
