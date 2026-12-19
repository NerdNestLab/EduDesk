//! Library files as AI sources: their text page by page, printed page numbers, a chapter outline
//! found without AI, and the check that a quotation really is on the page it names.

use std::sync::LazyLock;

use regex::Regex;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use super::redact::fold;
use crate::error::{AppError, AppResult};
use crate::extract::PageKind;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutlineEntry {
    pub title: String,
    /// Physical page where it starts.
    pub page: u32,
}

/// What an AI module needs to know about a library file before using it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceInfo {
    pub resource_id: String,
    pub title: String,
    /// `pages`, `parts` or `none`.
    pub page_kind: String,
    pub page_count: u32,
    /// Printed page = physical page + offset.
    pub offset: i64,
    /// The offset was worked out from the citation (not set by the teacher).
    pub auto_offset: bool,
    pub chars: u64,
    pub outline: Vec<OutlineEntry>,
}

/// The stored file of a resource, for splitting into pages.
pub struct BlobRef {
    pub sha256: String,
    pub ext: String,
    pub split: bool,
}

pub fn blob_of(conn: &Connection, resource_id: &str) -> AppResult<BlobRef> {
    let row: Option<(Option<String>, Option<String>, Option<String>)> = conn
        .query_row(
            "SELECT r.blob_sha256, b.ext, b.page_kind FROM resources r
             LEFT JOIN file_blobs b ON b.sha256 = r.blob_sha256
             WHERE r.id = ?1 AND r.deleted_at IS NULL",
            [resource_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((sha, ext, kind)) = row else {
        return Err(AppError::NotFound("library item".into()));
    };
    let Some(sha) = sha else {
        return Err(AppError::Validation(
            "This library item has no stored file to read. Add the PDF or document to it first."
                .into(),
        ));
    };
    Ok(BlobRef {
        sha256: sha,
        ext: ext.unwrap_or_default(),
        split: kind.is_some(),
    })
}

pub fn store_pages(
    conn: &mut Connection,
    sha: &str,
    kind: PageKind,
    pages: &[String],
) -> AppResult<()> {
    let tx = conn.transaction()?;
    tx.execute("DELETE FROM resource_pages WHERE blob_sha256 = ?1", [sha])?;
    {
        let mut ins =
            tx.prepare("INSERT INTO resource_pages (blob_sha256, page, text) VALUES (?1, ?2, ?3)")?;
        for (i, text) in pages.iter().enumerate() {
            ins.execute(params![sha, (i + 1) as i64, text])?;
        }
    }
    tx.execute(
        "UPDATE file_blobs SET page_kind = ?2 WHERE sha256 = ?1",
        params![sha, kind.as_str()],
    )?;
    tx.commit()?;
    Ok(())
}

/// Pages `from..=to` (physical numbers), in order.
pub fn pages(conn: &Connection, sha: &str, from: u32, to: u32) -> AppResult<Vec<(u32, String)>> {
    let mut stmt = conn.prepare(
        "SELECT page, text FROM resource_pages WHERE blob_sha256 = ?1 AND page BETWEEN ?2 AND ?3 ORDER BY page",
    )?;
    let rows = stmt.query_map(params![sha, from, to], |r| {
        Ok((r.get::<_, i64>(0)? as u32, r.get::<_, String>(1)?))
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// First and last number of a citation's page range ("816-821", "e1002", "816–21").
fn page_range(page: &str) -> Option<(i64, i64)> {
    let mut nums = page
        .split(|c: char| !c.is_ascii_digit())
        .filter(|s| !s.is_empty());
    let start: i64 = nums.next()?.parse().ok()?;
    let end_raw = nums.next();
    let end: i64 = match end_raw {
        None => start,
        Some(e) => {
            let e_num: i64 = e.parse().ok()?;
            // "816-21" means 816-821.
            if e.len() < start.to_string().len() {
                let base = 10i64.pow(e.len() as u32);
                start - start % base + e_num
            } else {
                e_num
            }
        }
    };
    (end >= start).then_some((start, end))
}

pub fn info(conn: &Connection, resource_id: &str) -> AppResult<SourceInfo> {
    let (title, sha, kind, csl, offset): (
        String,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<i64>,
    ) = conn
        .query_row(
            "SELECT r.title, r.blob_sha256, b.page_kind, r.csl_json, r.page_offset FROM resources r
             LEFT JOIN file_blobs b ON b.sha256 = r.blob_sha256 WHERE r.id = ?1",
            [resource_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound("library item".into()))?;
    let sha = sha.unwrap_or_default();
    let (count, chars): (i64, i64) = conn.query_row(
        "SELECT count(*), coalesce(sum(length(text)), 0) FROM resource_pages WHERE blob_sha256 = ?1",
        [&sha],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let kind = kind.unwrap_or_else(|| "none".into());
    let (offset, auto) = match offset {
        Some(o) => (o, false),
        None if kind == "pages" => {
            let cited = csl
                .as_deref()
                .and_then(|c| serde_json::from_str::<serde_json::Value>(c).ok())
                .and_then(|v| v.get("page").and_then(|p| p.as_str().map(String::from)))
                .and_then(|p| page_range(&p));
            match cited {
                // An article PDF: its pages, plus at most a cover and a back page.
                Some((start, end)) if count >= 1 && count <= end - start + 3 => (start - 1, true),
                _ => (0, true),
            }
        }
        None => (0, true),
    };
    let outline = if kind == "pages" && count > 0 {
        detect_outline(&pages(conn, &sha, 1, count as u32)?)
    } else {
        Vec::new()
    };
    Ok(SourceInfo {
        resource_id: resource_id.to_string(),
        title,
        page_kind: kind,
        page_count: count as u32,
        offset,
        auto_offset: auto,
        chars: chars as u64,
        outline,
    })
}

/// How a page is named to the model and the teacher: "817" (printed), or "part 3".
pub fn label(kind: &str, physical: u32, offset: i64) -> String {
    if kind == "parts" {
        format!("part {physical}")
    } else {
        (i64::from(physical) + offset).to_string()
    }
}

/// The physical page a cited label means ("817", "p. 817", "pp. 817–818", "part 3").
pub fn physical_of(kind: &str, cited: &str, offset: i64) -> Option<u32> {
    let n: i64 = cited
        .split(|c: char| !c.is_ascii_digit())
        .find(|s| !s.is_empty())?
        .parse()
        .ok()?;
    let p = if kind == "parts" { n } else { n - offset };
    u32::try_from(p).ok().filter(|p| *p >= 1)
}

static HEADING: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)^(chapter|unit|part|module)\s+([0-9]{1,3}|[ivxlc]{1,7})\b[\s:.\-–—]*(.{0,90})$",
    )
    .unwrap()
});

/// Chapters found at the top of pages ("Chapter 3 Cell membranes"). Running headers repeat
/// the same chapter on every page, so each number counts once, at its first page.
pub fn detect_outline(pages: &[(u32, String)]) -> Vec<OutlineEntry> {
    let mut out: Vec<OutlineEntry> = Vec::new();
    let mut seen: Vec<(String, String)> = Vec::new();
    for (page, text) in pages {
        // A contents page lists many chapters: it is not where they start.
        if text.lines().filter(|l| HEADING.is_match(l.trim())).count() >= 3 {
            continue;
        }
        let lines: Vec<&str> = text
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .take(6)
            .collect();
        for (i, line) in lines.iter().enumerate() {
            let Some(c) = HEADING.captures(line) else {
                continue;
            };
            let key = (c[1].to_lowercase(), c[2].to_lowercase());
            if seen.contains(&key) {
                break;
            }
            seen.push(key);
            let mut title = line.to_string();
            if c[3].trim().is_empty()
                && let Some(next) = lines.get(i + 1)
            {
                title = format!("{title}: {next}");
            }
            out.push(OutlineEntry {
                title: super::providers::truncate(&title, 120),
                page: *page,
            });
            break;
        }
        if out.len() >= 200 {
            break;
        }
    }
    out
}

// ── Quotation checks ─────────────────────────────────────────────────

/// Result of checking a quotation against the source.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CheckStatus {
    /// The words are on the page cited.
    Exact,
    /// Nearly the same words are on the page cited (small differences in wording or spacing).
    Close,
    /// The words are in the source, but on another page (shown in `page`).
    OtherPage,
    /// The words are not in the pages that were sent.
    NotFound,
    /// No quotation (or too short to check).
    NoQuote,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Check {
    pub status: CheckStatus,
    /// Where the words were found (label), when found.
    pub found_on: Option<String>,
}

impl Check {
    /// The exact words are in the source (on the cited page, or on another page EduDesk names).
    /// A close match still needs the teacher's eye: one changed word can change the meaning.
    pub fn verified(&self) -> bool {
        matches!(self.status, CheckStatus::Exact | CheckStatus::OtherPage)
    }
}

const WILDCARD: &str = "\u{1}";

static PLACEHOLDER: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\[(?:NAME|EMAIL|PHONE|ID)_\d+\]").unwrap());

/// Words of a text, for comparing wording: accents and case folded, ligatures and hyphenation
/// at line ends undone, punctuation ignored. Placeholders become wildcards.
pub fn words(text: &str) -> Vec<String> {
    let text = PLACEHOLDER.replace_all(text, format!(" {WILDCARD} ").as_str());
    let text = text
        .replace('\u{ad}', "")
        .replace(['\u{fb01}'], "fi")
        .replace(['\u{fb02}'], "fl")
        .replace(['\u{fb00}'], "ff");
    // "mem-\nbrane" → "membrane"
    static HYPHEN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(\w)-\s*\n\s*(\w)").unwrap());
    let text = HYPHEN.replace_all(&text, "$1$2");
    fold(&text)
        .to_lowercase()
        .split(|c: char| !(c.is_alphanumeric() || c == '\u{1}'))
        .filter(|w| !w.is_empty())
        .map(String::from)
        .collect()
}

/// The quotation's words appear in a row (a wildcard stands for one to four words), starting
/// before `max_start`.
fn seq_from(hay: &[String], needle: &[String], max_start: usize) -> bool {
    fn at(hay: &[String], needle: &[String]) -> bool {
        match needle.first() {
            None => true,
            Some(w) if w == WILDCARD => {
                (1..=4).any(|k| k <= hay.len() && at(&hay[k..], &needle[1..]))
            }
            Some(w) => hay.first() == Some(w) && at(&hay[1..], &needle[1..]),
        }
    }
    !needle.is_empty() && (0..hay.len().min(max_start)).any(|i| at(&hay[i..], needle))
}

/// Nearly the same words: at least 80 % of the quotation's words, in order, within a window
/// a little longer than the quotation that starts before `max_start`.
fn close_from(hay: &[String], needle: &[String], max_start: usize) -> bool {
    let n: Vec<&String> = needle.iter().filter(|w| *w != WILDCARD).collect();
    if n.len() < 6 {
        return false;
    }
    let width = n.len() + n.len() / 3 + 2;
    let heads: Vec<&String> = n.iter().take(3).copied().collect();
    for i in 0..hay.len().min(max_start) {
        if !heads.contains(&&hay[i]) {
            continue;
        }
        let window = &hay[i..(i + width).min(hay.len())];
        // Longest common subsequence of the quotation and the window.
        let mut prev = vec![0usize; window.len() + 1];
        for q in &n {
            let mut cur = vec![0usize; window.len() + 1];
            for (j, w) in window.iter().enumerate() {
                cur[j + 1] = if *q == w {
                    prev[j] + 1
                } else {
                    cur[j].max(prev[j + 1])
                };
            }
            prev = cur;
        }
        if prev[window.len()] * 100 >= n.len() * 80 {
            return true;
        }
    }
    false
}

/// Check a quotation against the pages that were sent. `cited` is the page as the model gave it.
pub fn check_quote(
    pages: &[(u32, String)],
    kind: &str,
    offset: i64,
    quote: &str,
    cited: &str,
) -> Check {
    let q = words(quote);
    if q.iter().filter(|w| *w != WILDCARD).count() < 4 {
        return Check {
            status: CheckStatus::NoQuote,
            found_on: None,
        };
    }
    let cited_page = physical_of(kind, cited, offset);
    let words_of: Vec<(u32, Vec<String>)> = pages.iter().map(|(p, t)| (*p, words(t))).collect();
    // A quotation can run over a page break: it starts on a page and may continue on the next.
    let with_next = |p: u32| -> (Vec<String>, usize) {
        let mut w: Vec<String> = Vec::new();
        let mut own = 0;
        for (n, ws) in &words_of {
            if *n == p {
                own = ws.len();
                w.extend(ws.iter().cloned());
            } else if *n == p + 1 {
                w.extend(ws.iter().cloned());
            }
        }
        (w, own)
    };
    if let Some(p) = cited_page.filter(|p| words_of.iter().any(|(n, _)| n == p)) {
        let (hay, own) = with_next(p);
        if seq_from(&hay, &q, own) {
            return Check {
                status: CheckStatus::Exact,
                found_on: Some(label(kind, p, offset)),
            };
        }
        if close_from(&hay, &q, own) {
            return Check {
                status: CheckStatus::Close,
                found_on: Some(label(kind, p, offset)),
            };
        }
    }
    for (p, _) in &words_of {
        if Some(*p) == cited_page {
            continue;
        }
        let (hay, own) = with_next(*p);
        if seq_from(&hay, &q, own) || close_from(&hay, &q, own) {
            return Check {
                status: CheckStatus::OtherPage,
                found_on: Some(label(kind, *p, offset)),
            };
        }
    }
    Check {
        status: CheckStatus::NotFound,
        found_on: None,
    }
}

/// A key term occurs in the given pages (folded, whole words).
pub fn term_in(pages: &[(u32, String)], from: u32, to: u32, term: &str) -> bool {
    let t = words(term);
    if t.is_empty() {
        return false;
    }
    pages
        .iter()
        .filter(|(p, _)| *p >= from && *p <= to)
        .any(|(_, text)| seq_from(&words(text), &t, usize::MAX))
}

/// "112-118", "pp. 112–118", "112" → physical range, clamped to what was sent.
pub fn range_of(kind: &str, cited: &str, offset: i64) -> Option<(u32, u32)> {
    let nums: Vec<&str> = cited
        .split(|c: char| !c.is_ascii_digit())
        .filter(|s| !s.is_empty())
        .collect();
    let first = physical_of(kind, nums.first()?, offset)?;
    let last = nums
        .get(1)
        .and_then(|n| physical_of(kind, n, offset))
        .unwrap_or(first);
    (last >= first).then_some((first, last))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pages() -> Vec<(u32, String)> {
        vec![
            (1, "Title page\nThe fluid mosaic model of the structure of cell membranes".into()),
            (
                2,
                "The proteins are amphipathic and are em-\nbedded in the lipid bilayer, which is a \
                 two-dimensional ﬂuid. Lateral diffusion is rapid.\nTom Chen measured it."
                    .into(),
            ),
            (
                3,
                "Results. Membrane proteins diffuse freely in the plane of the membrane, as shown by \
                 cell fusion experiments."
                    .into(),
            ),
        ]
    }

    #[test]
    fn quotes_are_found_on_their_page() {
        let p = pages();
        // Printed pages 721–723 (offset 720); hyphenation and the ﬂ ligature are undone.
        let c = check_quote(
            &p,
            "pages",
            720,
            "embedded in the lipid bilayer, which is a two-dimensional fluid",
            "p. 722",
        );
        assert_eq!(c.status, CheckStatus::Exact);
        assert_eq!(c.found_on.as_deref(), Some("722"));
        // Same words, wrong page: found elsewhere, page given.
        let c = check_quote(
            &p,
            "pages",
            720,
            "Membrane proteins diffuse freely in the plane of the membrane",
            "722",
        );
        assert_eq!(
            (c.status, c.found_on.as_deref()),
            (CheckStatus::OtherPage, Some("723"))
        );
        // Slightly different wording still counts as close.
        let c = check_quote(
            &p,
            "pages",
            720,
            "Membrane proteins diffuse freely within the plane of the cell membrane",
            "723",
        );
        assert_eq!(c.status, CheckStatus::Close);
        // Capitals do not matter ("Membrane" on the page, "membrane" in the quotation).
        let c = check_quote(
            &p,
            "pages",
            720,
            "results. membrane PROTEINS diffuse freely in the plane",
            "723",
        );
        assert_eq!(c.status, CheckStatus::Exact);
        assert!(term_in(&p, 3, 3, "membrane proteins"));
        // Invented words are not found.
        let c = check_quote(
            &p,
            "pages",
            720,
            "cholesterol makes up half of every membrane by weight",
            "722",
        );
        assert_eq!(c.status, CheckStatus::NotFound);
        // Too short to check.
        assert_eq!(
            check_quote(&p, "pages", 720, "the membrane", "722").status,
            CheckStatus::NoQuote
        );
    }

    #[test]
    fn placeholders_match_the_redacted_name() {
        let p = pages();
        let c = check_quote(
            &p,
            "pages",
            0,
            "Lateral diffusion is rapid. [NAME_1] measured it.",
            "2",
        );
        assert_eq!(c.status, CheckStatus::Exact);
    }

    #[test]
    fn quotes_across_a_page_break() {
        let p = pages();
        let c = check_quote(
            &p,
            "pages",
            0,
            "Tom Chen measured it. Results. Membrane proteins diffuse",
            "2",
        );
        assert_eq!(c.status, CheckStatus::Exact);
        // Entirely on the next page: not "on page 2", but found on page 3.
        let c = check_quote(
            &p,
            "pages",
            0,
            "Membrane proteins diffuse freely in the plane",
            "2",
        );
        assert_eq!(
            (c.status, c.found_on.as_deref()),
            (CheckStatus::OtherPage, Some("3"))
        );
    }

    #[test]
    fn page_labels_and_ranges() {
        assert_eq!(page_range("816-821"), Some((816, 821)));
        assert_eq!(page_range("816–21"), Some((816, 821)));
        assert_eq!(page_range("e1002"), Some((1002, 1002)));
        assert_eq!(physical_of("pages", "pp. 817–818", 815), Some(2));
        assert_eq!(physical_of("pages", "10", 815), None);
        assert_eq!(physical_of("parts", "part 3", 0), Some(3));
        assert_eq!(label("parts", 3, 0), "part 3");
        assert_eq!(range_of("pages", "pp. 112–118", 100), Some((12, 18)));
        assert!(term_in(&pages(), 2, 3, "lipid bilayer"));
        assert!(!term_in(&pages(), 3, 3, "lipid bilayer"));
    }

    #[test]
    fn chapters_found_once_despite_running_headers() {
        let p = vec![
            (
                1,
                "Contents\nChapter 1 Cells 3\nChapter 2 Energy 9\nChapter 3 Genes 20".into(),
            ),
            (3, "CHAPTER 1\nCells and their membranes\ntext".into()),
            (4, "Chapter 1 Cells and their membranes\nmore text".into()),
            (9, "Chapter 2: Energy\ntext".into()),
            (10, "text without heading".into()),
        ];
        let o = detect_outline(&p);
        let got: Vec<(&str, u32)> = o.iter().map(|e| (e.title.as_str(), e.page)).collect();
        // The contents page is skipped; running headers do not repeat a chapter.
        assert_eq!(
            got,
            vec![
                ("CHAPTER 1: Cells and their membranes", 3),
                ("Chapter 2: Energy", 9)
            ]
        );
    }
}
