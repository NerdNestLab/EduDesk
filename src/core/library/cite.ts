import type { Citation, CslName, Resource, ResourceKind } from "@/core/data/types";

/**
 * Reference formatting from CSL-JSON: APA 7th and MLA 9th for the common kinds teachers cite
 * (journal articles, books, chapters, web pages). Titles are kept as the source gives them.
 * Nothing is made up: a missing year shows as "n.d.", missing parts are left out.
 * Full CSL style support (any journal style) can come with document export (Milestone 4).
 */

export type CiteStyle = "apa" | "mla";
export const CITE_STYLES: Array<{ id: CiteStyle; label: string }> = [
  { id: "apa", label: "APA 7" },
  { id: "mla", label: "MLA 9" },
];

/** A run of reference text; `italic` marks titles of journals, books and sites. */
export interface Segment { text: string; italic?: boolean }

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MLA_MONTHS = ["Jan.", "Feb.", "Mar.", "Apr.", "May", "June", "July", "Aug.", "Sept.", "Oct.", "Nov.", "Dec."];

/** The citation of a resource, or a minimal one built from what the resource itself knows. */
export function citationOf(r: Resource): Citation {
  if (r.citation && Object.keys(r.citation).length) return r.citation;
  const type = r.kind === "article" ? "article-journal" : r.kind === "book" ? "book" : r.kind === "chapter" ? "chapter" : r.url ? "webpage" : "document";
  return { type, title: r.title, ...(r.url ? { URL: r.url } : {}), ...(r.doi ? { DOI: r.doi } : {}) };
}

export function resourceKindFor(type: string | undefined): ResourceKind {
  switch (type) {
    case "article-journal": case "article": case "article-magazine": case "article-newspaper": case "paper-conference": case "review": return "article";
    case "book": case "thesis": case "report": return "book";
    case "chapter": case "entry": case "entry-encyclopedia": case "entry-dictionary": return "chapter";
    case "webpage": case "post": case "post-weblog": return "webpage";
    case "motion_picture": case "broadcast": return "video";
    case "song": case "interview": return "audio";
    default: return "document";
  }
}

const clean = (s: unknown): string => (s === undefined || s === null ? "" : String(s).replace(/\s+/g, " ").trim());
const pages = (p: unknown) => clean(p).replace(/\s*[-‐‑–—]\s*/g, "–");
const endWith = (s: string, mark: string) => (/[.?!]$/.test(s) ? s : s + mark);

export function yearOf(c: Citation): string | null {
  const y = c.issued?.["date-parts"]?.[0]?.[0];
  if (y !== undefined && y !== null && String(y).trim()) return String(y);
  const raw = c.issued?.raw ?? c.issued?.literal;
  const m = raw ? /\b(1\d{3}|2\d{3})\b/.exec(raw) : null;
  return m ? m[1]! : null;
}

function dateParts(d: Citation["issued"]): number[] {
  return (d?.["date-parts"]?.[0] ?? []).map((x) => Number(x)).filter((x) => Number.isFinite(x));
}

function initials(given: string): string {
  return given
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.split("-").map((p) => (p.endsWith(".") && p.length <= 3 ? p : `${p[0]!.toUpperCase()}.`)).join("-"))
    .join(" ");
}

function familyOf(n: CslName): string {
  return clean([n["non-dropping-particle"], n.family].filter(Boolean).join(" "));
}

/** "Doudna, J. A." (APA) */
function apaName(n: CslName): string {
  if (n.literal) return clean(n.literal);
  const family = familyOf(n);
  const given = n.given ? initials(clean(n.given)) : "";
  return [family, given].filter(Boolean).join(", ") + (n.suffix ? `, ${n.suffix}` : "");
}

function apaAuthors(names: CslName[]): string {
  const list = names.map(apaName).filter(Boolean);
  if (list.length === 0) return "";
  if (list.length === 1) return list[0]!;
  if (list.length <= 20) return `${list.slice(0, -1).join(", ")}, & ${list[list.length - 1]}`;
  return `${list.slice(0, 19).join(", ")}, . . . ${list[list.length - 1]}`;
}

/** "Jennifer A. Doudna" (editors in APA, second author in MLA) */
function fullName(n: CslName): string {
  if (n.literal) return clean(n.literal);
  return clean([n.given, n["dropping-particle"], familyOf(n)].filter(Boolean).join(" "));
}

function link(c: Citation): string {
  const doi = clean(c.DOI).replace(/^https?:\/\/(dx\.)?doi\.org\//i, "");
  if (doi) return `https://doi.org/${doi}`;
  return clean(c.URL);
}

export function formatReference(c: Citation, style: CiteStyle): Segment[] {
  return style === "apa" ? apa(c) : mla(c);
}

function apa(c: Citation): Segment[] {
  const out: Segment[] = [];
  const push = (text: string, italic = false) => text && out.push({ text, italic });
  const type = c.type ?? "document";
  const title = clean(c.title) || "Untitled";
  const authors = apaAuthors(c.author ?? []);
  const year = yearOf(c) ?? "n.d.";
  const dp = dateParts(c.issued);
  const dateText = type === "webpage" && dp.length >= 2
    ? `${year}, ${MONTHS[dp[1]! - 1]}${dp[2] ? ` ${dp[2]}` : ""}`
    : year;
  const container = clean(c["container-title"]);
  const url = link(c);

  const isPart = type === "article-journal" || type === "article" || type === "article-magazine" || type === "article-newspaper" || type === "paper-conference" || type === "chapter" || type === "entry";
  if (authors) {
    push(`${endWith(authors, "")} (${dateText}). `);
    if (isPart) push(`${endWith(title, ".")} `);
    else push(endWith(title, ""), true), push(". ");
  } else {
    // No author: the title moves to the author position.
    if (isPart) push(`${endWith(title, ".")} `);
    else push(endWith(title, ""), true), push(". ");
    push(`(${dateText}). `);
  }

  if (type === "chapter" || type === "entry") {
    const eds = (c.editor ?? []).map(fullName).filter(Boolean);
    const edText = eds.length ? `${eds.length > 1 ? `${eds.slice(0, -1).join(", ")}${eds.length > 2 ? "," : ""} & ${eds[eds.length - 1]}` : eds[0]} (${eds.length > 1 ? "Eds." : "Ed."}), ` : "";
    if (container) {
      push(`In ${edText}`);
      push(container, true);
      push(c.page ? ` (pp. ${pages(c.page)}). ` : ". ");
    }
    if (c.publisher) push(`${endWith(clean(c.publisher), ".")} `);
  } else if (isPart) {
    if (container) {
      push(container, true);
      if (c.volume) { push(", "); push(clean(c.volume), true); }
      if (c.issue) push(`(${clean(c.issue)})`);
      if (c.page) push(`, ${pages(c.page)}`);
      push(". ");
    }
  } else if (type === "webpage" || type === "post-weblog" || type === "post") {
    if (container && container !== authors) push(`${endWith(container, ".")} `);
  } else {
    if (c.edition) out.splice(out.length - 1, 1, { text: ` (${ordinal(c.edition)} ed.). ` });
    if (c.publisher && c.publisher !== authors) push(`${endWith(clean(c.publisher), ".")} `);
  }
  push(url);
  return trimEnd(out);
}

function mla(c: Citation): Segment[] {
  const out: Segment[] = [];
  const push = (text: string, italic = false) => text && out.push({ text, italic });
  const type = c.type ?? "document";
  const title = clean(c.title) || "Untitled";
  const names = (c.author ?? []).filter((n) => n.literal || n.family || n.given);
  const first = names[0];
  const firstName = first ? (first.literal ? clean(first.literal) : [familyOf(first), clean(first.given)].filter(Boolean).join(", ")) : "";
  const authors = names.length === 0 ? "" : names.length === 1 ? firstName : names.length === 2 ? `${firstName}, and ${fullName(names[1]!)}` : `${firstName}, et al`;
  const container = clean(c["container-title"]);
  const year = yearOf(c);
  const dp = dateParts(c.issued);
  const url = link(c).replace(/^https?:\/\/(?!doi\.org)/, "");
  const isPart = type !== "book" && type !== "document" && type !== "report" && type !== "thesis" && (container !== "" || type === "webpage");

  if (authors) push(`${endWith(authors, ".")} `);
  if (isPart) push(`“${endWith(title, ".")}” `);
  else push(endWith(title, ""), true), push(". ");

  const parts: Segment[][] = [];
  if (container) parts.push([{ text: container, italic: true }]);
  if (type === "book" && c.edition) parts.push([{ text: `${ordinal(c.edition)} ed.` }]);
  if (c.volume) parts.push([{ text: `vol. ${clean(c.volume)}` }]);
  if (c.issue) parts.push([{ text: `no. ${clean(c.issue)}` }]);
  if (c.publisher && !isPart) parts.push([{ text: clean(c.publisher) }]);
  if (year) {
    const d = dp.length >= 2 && type === "webpage" ? `${dp[2] ? `${dp[2]} ` : ""}${MLA_MONTHS[dp[1]! - 1]} ${year}` : year;
    parts.push([{ text: d }]);
  }
  if (c.page) parts.push([{ text: `${/[–-]/.test(pages(c.page)) ? "pp." : "p."} ${pages(c.page)}` }]);
  if (url) parts.push([{ text: url }]);
  parts.forEach((p, i) => {
    out.push(...p);
    out.push({ text: i < parts.length - 1 ? ", " : "." });
  });
  return trimEnd(out);
}

function ordinal(e: string | number): string {
  const n = Number(e);
  if (!Number.isInteger(n)) return clean(e);
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th";
  return `${n}${suffix}`;
}

function trimEnd(out: Segment[]): Segment[] {
  const last = out[out.length - 1];
  if (last && !last.italic) last.text = last.text.replace(/\s+$/, "");
  return out.filter((s) => s.text);
}

export function plainText(segments: Segment[]): string {
  return segments.map((s) => s.text).join("");
}

/** The reference with italics as HTML, for pasting into Word or Google Docs with formatting kept. */
export function html(segments: Segment[]): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return segments.map((s) => (s.italic ? `<i>${esc(s.text)}</i>` : esc(s.text))).join("");
}

/** The citation in running text: APA "(Jinek et al., 2012, p. 817)", MLA "(Jinek et al. 817)". */
export function inText(c: Citation, style: CiteStyle, locator = ""): string {
  const names = (c.author ?? []).filter((n) => n.literal || n.family);
  const fam = (n: CslName) => (n.literal ? clean(n.literal) : familyOf(n));
  const shortTitle = (() => {
    const t = clean(c.title) || "Untitled";
    const s = t.split(/[:.?]/)[0]!.split(" ").slice(0, 4).join(" ");
    const book = c.type === "book" || c.type === "document";
    return book ? s : `“${s}”`;
  })();
  const loc = clean(locator);
  if (style === "apa") {
    const who = names.length === 0 ? shortTitle : names.length === 1 ? fam(names[0]!) : names.length === 2 ? `${fam(names[0]!)} & ${fam(names[1]!)}` : `${fam(names[0]!)} et al.`;
    return `(${who}, ${yearOf(c) ?? "n.d."}${loc ? `, ${apaLocator(loc)}` : ""})`;
  }
  const who = names.length === 0 ? shortTitle : names.length === 1 ? fam(names[0]!) : names.length === 2 ? `${fam(names[0]!)} and ${fam(names[1]!)}` : `${fam(names[0]!)} et al.`;
  return `(${who}${loc ? ` ${loc.replace(/^pp?\.\s*/i, "")}` : ""})`;
}

/** "12" → "p. 12", "12-14" → "pp. 12–14"; anything else ("ch. 3", "00:14:20") is kept. */
function apaLocator(loc: string): string {
  if (/^\d+$/.test(loc)) return `p. ${loc}`;
  if (/^\d+\s*[-–]\s*\d+$/.test(loc)) return `pp. ${pages(loc)}`;
  return loc;
}

/** Authors as one line each: "Family, Given" or an organisation's name. */
export function authorsToText(names: CslName[] | undefined): string {
  return (names ?? []).map((n) => (n.literal ? n.literal : [familyOf(n), n.given].filter(Boolean).join(", "))).join("\n");
}

export function parseAuthors(text: string): CslName[] {
  return text
    .split(/\n|;/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l): CslName => {
      const comma = l.indexOf(",");
      if (comma > 0) return { family: l.slice(0, comma).trim(), given: l.slice(comma + 1).trim() };
      return { literal: l };
    });
}

/** The sort key of a reference list: first author's family name, then year, then title. */
export function sortKey(c: Citation): string {
  const n = c.author?.[0];
  const who = n ? (n.literal ?? familyOf(n)) : clean(c.title);
  return `${who.toLowerCase()}|${yearOf(c) ?? "0000"}|${clean(c.title).toLowerCase()}`;
}

/** A reference list for a set of citations, sorted as APA and MLA both expect. */
export function bibliography(citations: Citation[], style: CiteStyle): Segment[][] {
  return [...citations].sort((a, b) => sortKey(a).localeCompare(sortKey(b))).map((c) => formatReference(c, style));
}
