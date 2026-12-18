//! Citation lookup: a DOI or a web address in, CSL-JSON out.
//!
//! DOIs go to doi.org with content negotiation (Crossref, DataCite and mEDRA all answer with
//! CSL-JSON). Web pages are read for the `citation_*` tags publishers and Google Scholar use,
//! then Dublin Core and Open Graph tags; a DOI found on the page is looked up instead.
//! Only what the teacher typed is sent, with a generic user agent, and only when they ask.
//! Nothing is invented: fields the source does not give stay empty for the teacher to fill in.

use std::time::Duration;

use serde::Serialize;
use serde_json::{Map, Value, json};

use crate::error::{AppError, AppResult, invalid};
use crate::extract::decode_entities;
use crate::repo::normalize_doi;

const TIMEOUT: Duration = Duration::from_secs(15);
const MAX_PAGE_BYTES: u64 = 4 * 1024 * 1024;

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Lookup {
    /// CSL-JSON item.
    pub citation: Value,
    pub doi: Option<String>,
    pub url: Option<String>,
    /// `doi` (registry metadata) or `page` (read from the web page's tags).
    pub source: &'static str,
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(TIMEOUT))
        .user_agent(concat!(
            "EduDesk/",
            env!("CARGO_PKG_VERSION"),
            " (citation lookup)"
        ))
        .http_status_as_error(false)
        .build()
        .into()
}

fn network_error(e: ureq::Error) -> AppError {
    use ureq::Error as E;
    match e {
        E::HostNotFound
        | E::ConnectionFailed
        | E::Timeout(_)
        | E::Io(_)
        | E::Tls(_)
        | E::Rustls(_) => AppError::Offline(
            "Could not reach the internet. Check the connection, or fill in the details by hand."
                .into(),
        ),
        E::BodyExceedsLimit(_) => AppError::Validation("That page is too large to read.".into()),
        other => AppError::Unavailable(format!("the lookup failed ({other})")),
    }
}

pub fn lookup(input: &str) -> AppResult<Lookup> {
    let input = input.trim();
    if let Some(doi) =
        normalize_doi(input).filter(|_| !input.starts_with("http") || input.contains("doi.org/"))
    {
        return lookup_doi(&doi, None);
    }
    if input.starts_with("http://") || input.starts_with("https://") {
        return lookup_page(input);
    }
    invalid("Paste a DOI (it starts with 10.) or a web address (https://…).")
}

fn lookup_doi(doi: &str, page_url: Option<&str>) -> AppResult<Lookup> {
    // Keep the DOI's own characters but escape what would break the path.
    let path: String = doi
        .chars()
        .map(|c| match c {
            '#' | '?' | '%' | ' ' | '"' | '<' | '>' => format!("%{:02X}", c as u32),
            c => c.to_string(),
        })
        .collect();
    let mut resp = agent()
        .get(&format!("https://doi.org/{path}"))
        .header("Accept", "application/vnd.citationstyles.csl+json")
        .call()
        .map_err(network_error)?;
    let status = resp.status().as_u16();
    if status == 404 {
        return Err(AppError::NotFound(format!(
            "No record was found for the DOI {doi}."
        )));
    }
    if status != 200 {
        return Err(AppError::Unavailable(format!(
            "the DOI service answered with status {status}"
        )));
    }
    let body = resp
        .body_mut()
        .with_config()
        .limit(MAX_PAGE_BYTES)
        .read_to_string()
        .map_err(network_error)?;
    let raw: Value = serde_json::from_str(&body).map_err(|_| {
        AppError::Unavailable("the DOI service did not return citation data".into())
    })?;
    let mut citation = clean_csl(&raw);
    // The DOI link is the stable address; registries still send the old dx.doi.org form.
    let doi_url = format!("https://doi.org/{doi}");
    let url = page_url
        .map(String::from)
        .unwrap_or_else(|| doi_url.clone());
    if let Some(obj) = citation.as_object_mut() {
        obj.insert("DOI".into(), json!(doi));
        obj.insert("URL".into(), json!(doi_url));
    }
    Ok(Lookup {
        citation,
        doi: Some(doi.into()),
        url: Some(url),
        source: "doi",
    })
}

fn lookup_page(url: &str) -> AppResult<Lookup> {
    let mut resp = agent()
        .get(url)
        .header("Accept", "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5")
        .call()
        .map_err(network_error)?;
    let status = resp.status().as_u16();
    if !(200..300).contains(&status) {
        return Err(AppError::NotFound(format!(
            "The page answered with status {status}."
        )));
    }
    let html = resp
        .body_mut()
        .with_config()
        .limit(MAX_PAGE_BYTES)
        .lossy_utf8(true)
        .read_to_string()
        .map_err(network_error)?;
    let meta = page_meta(&html);
    if let Some(doi) = meta.doi.as_deref().and_then(normalize_doi)
        && let Ok(found) = lookup_doi(&doi, Some(url))
    {
        return Ok(found);
    }
    let today = chrono::Local::now().date_naive();
    let citation = meta.to_csl(url, today);
    if citation.get("title").is_none() {
        return Err(AppError::NotFound(
            "That page has no title EduDesk can read. Fill in the details by hand.".into(),
        ));
    }
    Ok(Lookup {
        citation,
        doi: None,
        url: Some(url.into()),
        source: "page",
    })
}

/// The CSL fields EduDesk keeps (registries also send reference lists, licences, funders…).
const KEEP: &[&str] = &[
    "type",
    "title",
    "subtitle",
    "author",
    "editor",
    "translator",
    "issued",
    "container-title",
    "collection-title",
    "volume",
    "issue",
    "page",
    "number",
    "edition",
    "publisher",
    "publisher-place",
    "DOI",
    "URL",
    "ISBN",
    "ISSN",
    "language",
    "abstract",
    "accessed",
    "genre",
    "medium",
    "event",
];

pub fn clean_csl(raw: &Value) -> Value {
    let mut out = Map::new();
    let Some(obj) = raw.as_object() else {
        return Value::Object(out);
    };
    for key in KEEP {
        let Some(v) = obj.get(*key) else { continue };
        let v = match (*key, v) {
            // Registries send arrays where styles expect one string.
            (
                "container-title" | "collection-title" | "ISBN" | "ISSN" | "subtitle" | "publisher",
                Value::Array(a),
            ) => match a.first() {
                Some(first) => first.clone(),
                None => continue,
            },
            // Abstracts arrive as JATS XML.
            ("abstract", Value::String(s)) => json!(
                crate::extract::strip_tags(s)
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ")
            ),
            ("author" | "editor" | "translator", Value::Array(a)) => Value::Array(
                a.iter()
                    .filter_map(|p| {
                        let p = p.as_object()?;
                        let mut q = Map::new();
                        for k in [
                            "family",
                            "given",
                            "literal",
                            "suffix",
                            "non-dropping-particle",
                            "dropping-particle",
                        ] {
                            if let Some(Value::String(s)) = p.get(k)
                                && !s.trim().is_empty()
                            {
                                q.insert(k.into(), json!(s.trim()));
                            }
                        }
                        // Older records shout ("WATSON, J. D."): names in capitals are written normally.
                        for k in ["family", "given"] {
                            if let Some(Value::String(s)) = q.get(k)
                                && is_shouted(s)
                            {
                                let fixed = name_case(s);
                                q.insert(k.into(), json!(fixed));
                            }
                        }
                        (!q.is_empty()).then_some(Value::Object(q))
                    })
                    .collect(),
            ),
            // Crossref's own type names are not CSL types.
            ("type", Value::String(t)) => json!(csl_type(t)),
            ("title", Value::Array(a)) => match a.first() {
                Some(first) => first.clone(),
                None => continue,
            },
            _ => v.clone(),
        };
        if v.is_null() || v.as_str().is_some_and(|s| s.trim().is_empty()) {
            continue;
        }
        out.insert((*key).into(), v);
    }
    Value::Object(out)
}

fn csl_type(t: &str) -> &str {
    match t {
        "journal-article" => "article-journal",
        "book-chapter" | "book-section" | "book-part" => "chapter",
        "proceedings-article" => "paper-conference",
        "posted-content" => "article",
        "monograph" | "edited-book" | "reference-book" | "book-set" | "book-series" => "book",
        "reference-entry" => "entry",
        "dissertation" => "thesis",
        "journal-issue" | "journal" | "journal-volume" => "periodical",
        "component" | "other" | "standard" | "grant" | "peer-review" => "document",
        other => other,
    }
}

#[derive(Debug, Default, PartialEq)]
pub struct PageMeta {
    pub title: Option<String>,
    pub authors: Vec<String>,
    pub date: Option<String>,
    pub journal: Option<String>,
    pub site: Option<String>,
    pub publisher: Option<String>,
    pub volume: Option<String>,
    pub issue: Option<String>,
    pub first_page: Option<String>,
    pub last_page: Option<String>,
    pub doi: Option<String>,
    pub isbn: Option<String>,
    pub kind: Option<String>,
}

/// Attributes of one tag (`name="x" content='y'`), names lower-cased, values decoded.
fn attributes(tag: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let b = tag.as_bytes();
    let mut i = 0;
    while i < b.len() {
        while i < b.len() && (b[i].is_ascii_whitespace() || b[i] == b'/') {
            i += 1;
        }
        let start = i;
        while i < b.len() && !b[i].is_ascii_whitespace() && b[i] != b'=' && b[i] != b'>' {
            i += 1;
        }
        let name = tag[start..i].to_ascii_lowercase();
        while i < b.len() && b[i].is_ascii_whitespace() {
            i += 1;
        }
        if i < b.len() && b[i] == b'=' {
            i += 1;
            while i < b.len() && b[i].is_ascii_whitespace() {
                i += 1;
            }
            let value = if i < b.len() && (b[i] == b'"' || b[i] == b'\'') {
                let q = b[i];
                let s = i + 1;
                i = s;
                while i < b.len() && b[i] != q {
                    i += 1;
                }
                let v = &tag[s..i.min(tag.len())];
                i += 1;
                v
            } else {
                let s = i;
                while i < b.len() && !b[i].is_ascii_whitespace() {
                    i += 1;
                }
                &tag[s..i]
            };
            out.push((name, decode_entities(value).trim().to_string()));
        } else if !name.is_empty() {
            out.push((name, String::new()));
        } else {
            i += 1;
        }
    }
    out
}

pub fn page_meta(html: &str) -> PageMeta {
    let head_end = html
        .to_ascii_lowercase()
        .find("</head>")
        .unwrap_or(html.len());
    let head = &html[..head_end];
    let lower = head.to_ascii_lowercase();
    let mut m = PageMeta::default();
    let mut og_title = None;
    let mut dc_title = None;
    let mut fallback_authors = Vec::new();
    let mut pos = 0;
    while let Some(found) = lower[pos..].find("<meta") {
        let start = pos + found + 5;
        let Some(end) = head[start..].find('>') else {
            break;
        };
        let attrs = attributes(&head[start..start + end]);
        pos = start + end;
        let get = |k: &str| attrs.iter().find(|(n, _)| n == k).map(|(_, v)| v.clone());
        let Some(key) = get("name").or_else(|| get("property")) else {
            continue;
        };
        let Some(content) = get("content").filter(|c| !c.is_empty()) else {
            continue;
        };
        let set = |slot: &mut Option<String>| {
            if slot.is_none() {
                *slot = Some(content.clone());
            }
        };
        match key.to_ascii_lowercase().as_str() {
            "citation_title" => set(&mut m.title),
            "dc.title" | "dcterms.title" => set(&mut dc_title),
            "og:title" | "twitter:title" => set(&mut og_title),
            "citation_author" => m.authors.push(content.clone()),
            "dc.creator" | "dcterms.creator" | "author" | "article:author" | "parsely-author" => {
                if !content.starts_with("http") {
                    fallback_authors.push(content.clone());
                }
            }
            "citation_publication_date" | "citation_date" | "citation_online_date" => {
                set(&mut m.date)
            }
            "dc.date" | "dcterms.date" | "dcterms.issued" | "article:published_time" | "date" => {
                if m.date.is_none() {
                    m.date = Some(content.clone());
                }
            }
            "citation_journal_title" | "citation_conference_title" => set(&mut m.journal),
            "og:site_name" => set(&mut m.site),
            "citation_publisher" | "dc.publisher" | "dcterms.publisher" => set(&mut m.publisher),
            "citation_volume" => set(&mut m.volume),
            "citation_issue" => set(&mut m.issue),
            "citation_firstpage" => set(&mut m.first_page),
            "citation_lastpage" => set(&mut m.last_page),
            "citation_doi" | "dc.identifier" | "dcterms.identifier" | "prism.doi" => {
                if m.doi.is_none() && normalize_doi(&content).is_some() {
                    m.doi = Some(content.clone());
                }
            }
            "citation_isbn" => set(&mut m.isbn),
            "og:type" => set(&mut m.kind),
            _ => {}
        }
    }
    if m.title.is_none() {
        m.title = dc_title.or(og_title).or_else(|| {
            let s = lower.find("<title")?;
            let open = head[s..].find('>')? + s + 1;
            let close = lower[open..].find("</title")? + open;
            Some(decode_entities(&head[open..close]))
        });
    }
    if m.authors.is_empty() {
        m.authors = fallback_authors;
    }
    m.title = m
        .title
        .map(|t| t.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|t| !t.is_empty());
    m
}

/// "Doudna, Jennifer A." / "Jennifer A. Doudna" → {family, given}; one word or an organisation → literal.
pub fn person(name: &str) -> Value {
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    if let Some((family, given)) = name.split_once(',') {
        return json!({"family": family.trim(), "given": given.trim()});
    }
    let words: Vec<&str> = name.split(' ').collect();
    let looks_like_org = words.len() == 1
        || words.len() > 4
        || words.iter().any(|w| {
            matches!(
                w.to_ascii_lowercase().as_str(),
                "university"
                    | "institute"
                    | "association"
                    | "society"
                    | "team"
                    | "staff"
                    | "news"
                    | "inc."
                    | "ltd"
            )
        });
    if looks_like_org {
        return json!({"literal": name});
    }
    let (family, given) = words.split_last().expect("non-empty");
    json!({"family": family, "given": given.join(" ")})
}

/// All letters are capitals, and there are at least two of them in a row ("WATSON", not "J. D.").
fn is_shouted(s: &str) -> bool {
    s.chars().any(char::is_alphabetic)
        && !s.chars().any(char::is_lowercase)
        && s.split(|c: char| !c.is_alphabetic())
            .any(|w| w.chars().count() > 1)
}

/// "O'BRIEN-SMITH" → "O'Brien-Smith": a capital after anything that is not a letter.
fn name_case(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut start = true;
    for c in s.chars() {
        if start {
            out.extend(c.to_uppercase());
        } else {
            out.extend(c.to_lowercase());
        }
        start = !c.is_alphabetic();
    }
    out
}

/// "2012-08-17", "2012/08/17", "2012-08-17T10:00:00Z", "2012" → CSL date-parts.
pub fn date_parts(s: &str) -> Option<Value> {
    let parts: Vec<i64> = s
        .split(|c: char| !c.is_ascii_digit())
        .filter(|p| !p.is_empty())
        .take(3)
        .filter_map(|p| p.parse().ok())
        .collect();
    let year = *parts.first()?;
    if !(1000..=2999).contains(&year) {
        return None;
    }
    let mut dp = vec![year];
    if let Some(&m) = parts.get(1).filter(|m| (1..=12).contains(*m)) {
        dp.push(m);
        if let Some(&d) = parts.get(2).filter(|d| (1..=31).contains(*d)) {
            dp.push(d);
        }
    }
    Some(json!({"date-parts": [dp]}))
}

impl PageMeta {
    pub fn to_csl(&self, url: &str, today: chrono::NaiveDate) -> Value {
        use chrono::Datelike;
        let mut c = Map::new();
        let article = self.journal.is_some();
        let book = self.isbn.is_some() || self.kind.as_deref() == Some("book");
        c.insert(
            "type".into(),
            json!(if article {
                "article-journal"
            } else if book {
                "book"
            } else {
                "webpage"
            }),
        );
        if let Some(t) = &self.title {
            c.insert("title".into(), json!(t));
        }
        if !self.authors.is_empty() {
            c.insert(
                "author".into(),
                Value::Array(self.authors.iter().map(|a| person(a)).collect()),
            );
        }
        if let Some(d) = self.date.as_deref().and_then(date_parts) {
            c.insert("issued".into(), d);
        }
        if let Some(j) = self.journal.as_ref().or(self.site.as_ref()) {
            c.insert("container-title".into(), json!(j));
        }
        if let Some(p) = &self.publisher {
            c.insert("publisher".into(), json!(p));
        }
        for (k, v) in [
            ("volume", &self.volume),
            ("issue", &self.issue),
            ("ISBN", &self.isbn),
        ] {
            if let Some(v) = v {
                c.insert(k.into(), json!(v));
            }
        }
        match (&self.first_page, &self.last_page) {
            (Some(f), Some(l)) => c.insert("page".into(), json!(format!("{f}-{l}"))),
            (Some(f), None) => c.insert("page".into(), json!(f)),
            _ => None,
        };
        c.insert("URL".into(), json!(url));
        c.insert(
            "accessed".into(),
            json!({"date-parts": [[today.year(), today.month(), today.day()]]}),
        );
        Value::Object(c)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_scholarly_meta_tags() {
        let html = r#"<html><head>
            <title>Ignored &amp; generic</title>
            <meta name="citation_title" content="Hallmarks of Cancer: The Next Generation">
            <meta name="citation_author" content="Hanahan, Douglas">
            <meta name="citation_author" content="Robert A. Weinberg">
            <meta name="citation_publication_date" content="2011/03/04">
            <meta name="citation_journal_title" content="Cell">
            <meta name="citation_volume" content="144"><meta name="citation_issue" content="5">
            <meta name="citation_firstpage" content="646"><meta name="citation_lastpage" content="674">
            <meta name='citation_doi' content='10.1016/j.cell.2011.02.013'>
            </head><body><meta name="citation_title" content="not in head"></body></html>"#;
        let m = page_meta(html);
        assert_eq!(
            m.title.as_deref(),
            Some("Hallmarks of Cancer: The Next Generation")
        );
        assert_eq!(m.doi.as_deref(), Some("10.1016/j.cell.2011.02.013"));
        let csl = m.to_csl(
            "https://example.org/a",
            chrono::NaiveDate::from_ymd_opt(2026, 12, 18).unwrap(),
        );
        assert_eq!(csl["type"], "article-journal");
        assert_eq!(
            csl["author"][0],
            json!({"family": "Hanahan", "given": "Douglas"})
        );
        assert_eq!(
            csl["author"][1],
            json!({"family": "Weinberg", "given": "Robert A."})
        );
        assert_eq!(csl["issued"], json!({"date-parts": [[2011, 3, 4]]}));
        assert_eq!(csl["page"], "646-674");
        assert_eq!(csl["accessed"], json!({"date-parts": [[2026, 12, 18]]}));
    }

    #[test]
    fn ordinary_pages_fall_back_to_open_graph_and_title() {
        let m = page_meta(
            r#"<head><meta property="og:site_name" content="OpenStax"><title>
              Biology 2e | OpenStax </title><meta name="author" content="https://x.org/p">
              <meta property="article:published_time" content="2018-03-07T00:00:00Z"></head>"#,
        );
        assert_eq!(m.title.as_deref(), Some("Biology 2e | OpenStax"));
        assert!(m.authors.is_empty(), "profile links are not names");
        let csl = m.to_csl(
            "https://openstax.org",
            chrono::NaiveDate::from_ymd_opt(2026, 1, 2).unwrap(),
        );
        assert_eq!(csl["type"], "webpage");
        assert_eq!(csl["container-title"], "OpenStax");
        assert_eq!(csl["issued"], json!({"date-parts": [[2018, 3, 7]]}));
    }

    #[test]
    fn registry_records_are_trimmed_to_citation_fields() {
        let raw = json!({
            "type": "article-journal",
            "title": "A Programmable Dual-RNA–Guided DNA Endonuclease in Adaptive Bacterial Immunity",
            "author": [{"family": "Jinek", "given": "Martin", "sequence": "first", "affiliation": []}],
            "container-title": ["Science"],
            "ISSN": ["0036-8075", "1095-9203"],
            "abstract": "<jats:p>Clustered regularly interspaced <jats:italic>short</jats:italic> repeats</jats:p>",
            "reference": [{"key": "1"}],
            "page": "816-821",
            "publisher": "",
            "type": "journal-article"
        });
        let c = clean_csl(&raw);
        assert_eq!(c["container-title"], "Science");
        assert_eq!(c["ISSN"], "0036-8075");
        assert_eq!(c["author"], json!([{"family": "Jinek", "given": "Martin"}]));
        assert_eq!(
            c["abstract"],
            "Clustered regularly interspaced short repeats"
        );
        assert!(c.get("reference").is_none() && c.get("publisher").is_none());
        assert_eq!(c["type"], "article-journal");

        let shouting = json!({"author": [
            {"family": "WATSON", "given": "J. D."},
            {"family": "O'BRIEN-SMITH", "given": "MARY ANN"},
            {"family": "McClintock", "given": "Barbara"},
            {"literal": "WHO"}
        ]});
        assert_eq!(
            clean_csl(&shouting)["author"],
            json!([
                {"family": "Watson", "given": "J. D."},
                {"family": "O'Brien-Smith", "given": "Mary Ann"},
                {"family": "McClintock", "given": "Barbara"},
                {"literal": "WHO"}
            ])
        );
    }

    /// Needs the internet: `cargo test live_ -- --ignored`.
    #[test]
    #[ignore]
    fn live_doi_and_page_lookups() {
        let found = lookup("https://doi.org/10.1126/science.1225829").unwrap();
        assert_eq!(found.source, "doi");
        assert_eq!(found.citation["container-title"], "Science");
        assert_eq!(found.citation["author"][0]["family"], "Jinek");
        assert_eq!(found.citation["type"], "article-journal");
        assert_eq!(
            found.citation["URL"],
            "https://doi.org/10.1126/science.1225829"
        );
        println!("{}", serde_json::to_string_pretty(&found.citation).unwrap());
        assert!(matches!(
            lookup("10.9999/edudesk.does.not.exist"),
            Err(AppError::NotFound(_))
        ));
        let page = lookup("https://openstax.org/details/books/biology-2e").unwrap();
        println!("{}", serde_json::to_string_pretty(&page.citation).unwrap());
    }

    /// No network (here: a closed local port) must say "offline", so the UI offers manual entry.
    #[test]
    fn unreachable_servers_count_as_offline() {
        match lookup("http://127.0.0.1:9/article") {
            Err(AppError::Offline(msg)) => assert!(msg.contains("by hand")),
            other => panic!("expected offline, got {other:?}"),
        }
    }

    #[test]
    fn names_dates_and_inputs() {
        assert_eq!(person("UNESCO"), json!({"literal": "UNESCO"}));
        assert_eq!(
            person("World Health Organization Team"),
            json!({"literal": "World Health Organization Team"})
        );
        assert_eq!(
            person("Jennifer  Doudna"),
            json!({"family": "Doudna", "given": "Jennifer"})
        );
        assert_eq!(date_parts("2012"), Some(json!({"date-parts": [[2012]]})));
        assert_eq!(
            date_parts("March 2012"),
            Some(json!({"date-parts": [[2012]]}))
        );
        assert_eq!(date_parts("yesterday"), None);
        assert!(lookup("just some words").is_err());
        assert!(lookup("ftp://example.org/file").is_err());
    }
}
