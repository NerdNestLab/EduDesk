import { Field, inputClass, textareaClass } from "@/components/ui";
import { authorsToText, parseAuthors } from "@/core/library/cite";
import type { Citation } from "@/core/data/types";

export const CSL_TYPES: Array<{ id: string; label: string; container?: string }> = [
  { id: "article-journal", label: "Journal article", container: "Journal" },
  { id: "book", label: "Book" },
  { id: "chapter", label: "Book chapter", container: "Book title" },
  { id: "webpage", label: "Web page", container: "Website" },
  { id: "report", label: "Report" },
  { id: "thesis", label: "Thesis" },
  { id: "paper-conference", label: "Conference paper", container: "Proceedings" },
  { id: "article-magazine", label: "Magazine article", container: "Magazine" },
  { id: "article-newspaper", label: "Newspaper article", container: "Newspaper" },
  { id: "motion_picture", label: "Video or film", container: "Platform or series" },
  { id: "document", label: "Other document" },
];

/** "2012", "2012-08" or "2012-08-17" ⇄ CSL date-parts. */
export function dateToText(d: Citation["issued"]): string {
  const p = d?.["date-parts"]?.[0];
  if (!p?.length) return d?.raw ?? d?.literal ?? "";
  return p.map((x, i) => (i === 0 ? String(x) : String(x).padStart(2, "0"))).join("-");
}

export function textToDate(s: string): Citation["issued"] | undefined {
  const t = s.trim();
  if (!t) return undefined;
  const m = /^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?$/.exec(t);
  if (!m) return { raw: t };
  return { "date-parts": [[Number(m[1]), ...(m[2] ? [Number(m[2])] : []), ...(m[3] ? [Number(m[3])] : [])]] };
}

/** Editable citation details (CSL-JSON). Empty fields are removed, never stored as blanks. */
export function CitationFields({ value, onChange }: { value: Citation; onChange: (c: Citation) => void }) {
  const type = value.type ?? "article-journal";
  const meta = CSL_TYPES.find((t) => t.id === type);
  const set = (key: string, v: unknown) => {
    const next: Citation = { ...value };
    if (v === undefined || v === "" || (Array.isArray(v) && v.length === 0)) delete next[key];
    else next[key] = v;
    onChange(next);
  };
  const text = (key: string) => (value[key] === undefined ? "" : String(value[key]));
  const isArticle = ["article-journal", "article-magazine", "article-newspaper", "paper-conference"].includes(type);
  const isBookish = ["book", "chapter", "report", "thesis", "document"].includes(type);

  return (
    <div className="grid grid-cols-6 gap-3">
      <div className="col-span-2">
        <Field label="Type">
          <select className={inputClass} value={type} onChange={(e) => set("type", e.target.value)}>
            {CSL_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            {!meta && <option value={type}>{type}</option>}
          </select>
        </Field>
      </div>
      <div className="col-span-4">
        <Field label="Title"><input className={inputClass} value={text("title")} onChange={(e) => set("title", e.target.value)} /></Field>
      </div>
      <div className="col-span-6">
        <Field label="Authors" hint="One per line: Family name, Given names. An organisation on its own line.">
          <textarea className={textareaClass} rows={3} value={authorsToText(value.author)}
            onChange={(e) => set("author", parseAuthors(e.target.value))} placeholder={"Doudna, Jennifer A.\nWorld Health Organization"} />
        </Field>
      </div>
      <div className="col-span-2">
        <Field label="Date" hint="YYYY, YYYY-MM or YYYY-MM-DD"><input className={inputClass} value={dateToText(value.issued)} onChange={(e) => set("issued", textToDate(e.target.value))} placeholder="2012" /></Field>
      </div>
      {meta?.container && (
        <div className="col-span-4">
          <Field label={meta.container}><input className={inputClass} value={text("container-title")} onChange={(e) => set("container-title", e.target.value)} /></Field>
        </div>
      )}
      {type === "chapter" && (
        <div className="col-span-6">
          <Field label="Editors" hint="One per line: Family name, Given names">
            <textarea className={textareaClass} rows={2} value={authorsToText(value.editor)} onChange={(e) => set("editor", parseAuthors(e.target.value))} />
          </Field>
        </div>
      )}
      {isArticle && (
        <>
          <div className="col-span-2"><Field label="Volume"><input className={inputClass} value={text("volume")} onChange={(e) => set("volume", e.target.value)} /></Field></div>
          <div className="col-span-2"><Field label="Issue"><input className={inputClass} value={text("issue")} onChange={(e) => set("issue", e.target.value)} /></Field></div>
        </>
      )}
      {(isArticle || type === "chapter") && (
        <div className="col-span-2"><Field label="Pages"><input className={inputClass} value={text("page")} onChange={(e) => set("page", e.target.value)} placeholder="816-821" /></Field></div>
      )}
      {isBookish && (
        <>
          <div className="col-span-4"><Field label="Publisher"><input className={inputClass} value={text("publisher")} onChange={(e) => set("publisher", e.target.value)} /></Field></div>
          {type === "book" && <div className="col-span-2"><Field label="Edition"><input className={inputClass} value={text("edition")} onChange={(e) => set("edition", e.target.value)} placeholder="7" /></Field></div>}
        </>
      )}
      <div className="col-span-3"><Field label="DOI"><input className={inputClass} value={text("DOI")} onChange={(e) => set("DOI", e.target.value.trim())} placeholder="10.1126/science.1225829" /></Field></div>
      <div className="col-span-3"><Field label="Web address"><input className={inputClass} value={text("URL")} onChange={(e) => set("URL", e.target.value.trim())} placeholder="https://…" /></Field></div>
    </div>
  );
}
