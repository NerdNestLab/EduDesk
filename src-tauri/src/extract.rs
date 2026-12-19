//! Plain text from stored files, for search. Runs in the background after an import.
//!
//! PDF (pdf-extract), Office Open XML and OpenDocument (zip + XML text nodes), and plain text
//! formats. Everything else has no text (`none`). Extraction never fails the import: a file
//! it cannot read is marked `failed` and stays searchable by title and notes.

use std::io::Read;
use std::path::Path;

/// Files larger than this are not read for text (still stored and searchable by title).
pub const MAX_EXTRACT_BYTES: u64 = 150 * 1024 * 1024;
/// At most this many characters are kept per file.
pub const MAX_TEXT_CHARS: usize = 1_000_000;

pub enum Extracted {
    Text(String),
    /// This kind of file holds no text EduDesk can read (images, audio, video…).
    NoText,
}

/// Which extractor applies to an extension, if any.
pub fn has_extractor(ext: &str) -> bool {
    matches!(
        ext,
        "pdf"
            | "docx"
            | "pptx"
            | "xlsx"
            | "odt"
            | "odp"
            | "ods"
            | "txt"
            | "md"
            | "markdown"
            | "csv"
            | "tsv"
            | "html"
            | "htm"
            | "rtf"
            | "tex"
            | "json"
            | "xml"
            | "srt"
            | "vtt"
    )
}

pub fn extract(path: &Path, ext: &str) -> Result<Extracted, String> {
    if !has_extractor(ext) {
        return Ok(Extracted::NoText);
    }
    let len = std::fs::metadata(path).map_err(|e| e.to_string())?.len();
    if len > MAX_EXTRACT_BYTES {
        return Err("too large to read for search".into());
    }
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    let text = match ext {
        "pdf" => pdf_text(&bytes)?,
        "docx" => office_text(&bytes, |n| {
            n == "word/document.xml" || n.starts_with("word/footnotes")
        })?,
        "pptx" => office_text(&bytes, |n| {
            (n.starts_with("ppt/slides/slide") || n.starts_with("ppt/notesSlides/"))
                && n.ends_with(".xml")
        })?,
        "xlsx" => office_text(&bytes, |n| n == "xl/sharedStrings.xml")?,
        "odt" | "odp" | "ods" => office_text(&bytes, |n| n == "content.xml")?,
        "html" | "htm" | "xml" => strip_tags(&String::from_utf8_lossy(&bytes)),
        "rtf" => rtf_text(&String::from_utf8_lossy(&bytes)),
        _ => String::from_utf8_lossy(&bytes).into_owned(),
    };
    Ok(Extracted::Text(tidy(&text)))
}

/// pdf-extract can panic on unusual files; that must never take the app down.
fn pdf_text(bytes: &[u8]) -> Result<String, String> {
    let bytes = bytes.to_vec();
    match std::panic::catch_unwind(move || pdf_extract::extract_text_from_mem(&bytes)) {
        Ok(Ok(text)) => Ok(text),
        Ok(Err(e)) => Err(format!("unreadable PDF ({e})")),
        Err(_) => Err("unreadable PDF".into()),
    }
}

/// Text nodes of the XML parts of a zip-based document, a line per paragraph.
fn office_text(bytes: &[u8], wanted: impl Fn(&str) -> bool) -> Result<String, String> {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes))
        .map_err(|e| format!("not a valid document ({e})"))?;
    let mut names: Vec<String> = zip
        .file_names()
        .filter_map(|n| n.ok().map(|n| n.into_owned()))
        .filter(|n| wanted(n))
        .collect();
    // slide2 before slide10
    names.sort_by_key(|n| {
        let digits: String = n.chars().filter(char::is_ascii_digit).collect();
        (
            n.chars()
                .filter(|c| !c.is_ascii_digit())
                .collect::<String>(),
            digits.parse::<u64>().unwrap_or(0),
        )
    });
    let mut out = String::new();
    for name in names {
        let mut xml = String::new();
        let mut part = zip.by_name(&name).map_err(|e| e.to_string())?;
        // A zip bomb guard: parts are read up to the text limit's worth of XML.
        (&mut part)
            .take((MAX_TEXT_CHARS * 20) as u64)
            .read_to_string(&mut xml)
            .map_err(|e| e.to_string())?;
        xml_text(&xml, &mut out);
        out.push('\n');
        if out.len() > MAX_TEXT_CHARS * 4 {
            break;
        }
    }
    Ok(out)
}

fn xml_text(xml: &str, out: &mut String) {
    use quick_xml::events::Event;
    let mut reader = quick_xml::Reader::from_str(xml);
    loop {
        match reader.read_event() {
            Ok(Event::Text(t)) => out.push_str(&t.xml10_content()),
            Ok(Event::CData(t)) => out.push_str(&t.into_inner()),
            Ok(Event::GeneralRef(r)) => {
                if let Ok(Some(c)) = r.resolve_char_ref() {
                    out.push(c);
                } else {
                    out.push_str(match &*r {
                        "amp" => "&",
                        "lt" => "<",
                        "gt" => ">",
                        "quot" => "\"",
                        "apos" => "'",
                        _ => " ",
                    });
                }
            }
            Ok(Event::End(e)) => {
                // Paragraphs, table cells and line breaks end a run of words.
                let name = e.local_name();
                let n = name.as_ref();
                if matches!(n, "p" | "tc" | "si" | "h" | "table-cell") {
                    out.push('\n');
                }
            }
            Ok(Event::Empty(e)) => {
                let name = e.local_name();
                let n = name.as_ref();
                if matches!(n, "tab" | "br" | "s" | "line-break") {
                    out.push(' ');
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
}

/// Visible text of an HTML page: tags, scripts and styles removed, common entities decoded.
pub fn strip_tags(html: &str) -> String {
    let mut out = String::with_capacity(html.len() / 2);
    let lower = html.to_ascii_lowercase();
    let mut i = 0;
    let b = html.as_bytes();
    while i < b.len() {
        if b[i] == b'<' {
            for skip in ["script", "style", "noscript"] {
                if lower[i + 1..].starts_with(skip) {
                    if let Some(end) = lower[i..].find(&format!("</{skip}")) {
                        i += end;
                    }
                    break;
                }
            }
            match html[i..].find('>') {
                Some(end) => {
                    i += end + 1;
                    out.push(' ');
                }
                None => break,
            }
        } else {
            let next = html[i..].find('<').map_or(html.len(), |n| i + n);
            out.push_str(&decode_entities(&html[i..next]));
            i = next;
        }
    }
    out
}

/// `&amp;`, `&#39;`, `&#x2019;` and a few named entities.
pub fn decode_entities(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(pos) = rest.find('&') {
        out.push_str(&rest[..pos]);
        rest = &rest[pos..];
        let Some(end) = rest[..rest.len().min(12)].find(';') else {
            out.push('&');
            rest = &rest[1..];
            continue;
        };
        let name = &rest[1..end];
        let decoded = match name {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            "nbsp" => Some(' '),
            "ndash" => Some('–'),
            "mdash" => Some('—'),
            "hellip" => Some('…'),
            "rsquo" => Some('’'),
            "lsquo" => Some('‘'),
            "ldquo" => Some('“'),
            "rdquo" => Some('”'),
            _ => {
                let num = name.strip_prefix('#');
                num.and_then(|n| match n.strip_prefix(['x', 'X']) {
                    Some(hex) => u32::from_str_radix(hex, 16).ok(),
                    None => n.parse().ok(),
                })
                .and_then(char::from_u32)
            }
        };
        match decoded {
            Some(c) => {
                out.push(c);
                rest = &rest[end + 1..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// Rough RTF reader: drops control words and groups like the font table, keeps the words.
fn rtf_text(rtf: &str) -> String {
    let mut out = String::new();
    let mut chars = rtf.chars().peekable();
    let mut skip_depth: Option<usize> = None;
    let mut depth = 0usize;
    while let Some(c) = chars.next() {
        match c {
            '{' => depth += 1,
            '}' => {
                if skip_depth == Some(depth) {
                    skip_depth = None;
                }
                depth = depth.saturating_sub(1);
            }
            '\\' => {
                let mut word = String::new();
                while let Some(&n) = chars.peek() {
                    if n.is_ascii_alphabetic() {
                        word.push(n);
                        chars.next();
                    } else {
                        break;
                    }
                }
                while let Some(&n) = chars.peek() {
                    if n.is_ascii_digit() || n == '-' {
                        chars.next();
                    } else {
                        break;
                    }
                }
                if chars.peek() == Some(&' ') {
                    chars.next();
                }
                if word.is_empty() {
                    if let Some(n) = chars.next()
                        && skip_depth.is_none()
                        && matches!(n, '\\' | '{' | '}')
                    {
                        out.push(n);
                    }
                } else if matches!(
                    word.as_str(),
                    "fonttbl" | "colortbl" | "stylesheet" | "info" | "pict" | "header" | "footer"
                ) {
                    skip_depth.get_or_insert(depth);
                } else if matches!(word.as_str(), "par" | "line" | "tab") && skip_depth.is_none() {
                    out.push(' ');
                }
            }
            '\r' | '\n' => {}
            _ if skip_depth.is_none() => out.push(c),
            _ => {}
        }
    }
    out
}

/// Collapse runs of spaces, keep line breaks, cap the length.
/// How a document's text is divided for page references.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PageKind {
    /// Real pages (PDF).
    Pages,
    /// Numbered parts of about [`PART_CHARS`] characters (documents without pages).
    Parts,
    /// No text.
    None,
}

impl PageKind {
    pub fn as_str(self) -> &'static str {
        match self {
            PageKind::Pages => "pages",
            PageKind::Parts => "parts",
            PageKind::None => "none",
        }
    }
}

/// Size of a part for documents without pages.
pub const PART_CHARS: usize = 3_000;
/// Most pages read from one file (a 2,000-page PDF is cut there).
pub const MAX_PAGES: usize = 2_000;

/// The text of a file page by page (PDF) or in numbered parts (everything else with text).
pub fn pages(path: &Path, ext: &str) -> Result<(PageKind, Vec<String>), String> {
    if ext == "pdf" {
        let len = std::fs::metadata(path).map_err(|e| e.to_string())?.len();
        if len > MAX_EXTRACT_BYTES {
            return Err("too large to read".into());
        }
        let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
        let pages = match std::panic::catch_unwind(move || {
            pdf_extract::extract_text_from_mem_by_pages(&bytes)
        }) {
            Ok(Ok(p)) => p,
            Ok(Err(e)) => return Err(format!("unreadable PDF ({e})")),
            Err(_) => return Err("unreadable PDF".into()),
        };
        let pages: Vec<String> = pages.iter().take(MAX_PAGES).map(|p| tidy(p)).collect();
        if pages.iter().all(|p| p.trim().is_empty()) {
            // A scanned PDF: pages but no text layer.
            return Ok((PageKind::None, Vec::new()));
        }
        return Ok((PageKind::Pages, pages));
    }
    match extract(path, ext)? {
        Extracted::NoText => Ok((PageKind::None, Vec::new())),
        Extracted::Text(t) if t.trim().is_empty() => Ok((PageKind::None, Vec::new())),
        Extracted::Text(t) => Ok((PageKind::Parts, split_parts(&t, PART_CHARS))),
    }
}

/// Split text into parts of about `size` characters, at line ends.
pub fn split_parts(text: &str, size: usize) -> Vec<String> {
    let mut parts = Vec::new();
    let mut cur = String::new();
    for line in text.lines() {
        if !cur.is_empty() && cur.chars().count() + line.chars().count() > size {
            parts.push(std::mem::take(&mut cur));
            if parts.len() >= MAX_PAGES {
                return parts;
            }
        }
        cur.push_str(line);
        cur.push('\n');
    }
    if !cur.trim().is_empty() {
        parts.push(cur);
    }
    parts
}

fn tidy(text: &str) -> String {
    let mut out = String::with_capacity(text.len().min(MAX_TEXT_CHARS * 4));
    let mut chars = 0usize;
    for line in text.lines() {
        let line = line.split_whitespace().collect::<Vec<_>>().join(" ");
        if line.is_empty() {
            continue;
        }
        chars += line.chars().count() + 1;
        if chars > MAX_TEXT_CHARS {
            break;
        }
        out.push_str(&line);
        out.push('\n');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn docx(xml: &str) -> Vec<u8> {
        let mut buf = std::io::Cursor::new(Vec::new());
        {
            let mut zip = zip::ZipWriter::new(&mut buf);
            let opts = zip::write::SimpleFileOptions::default();
            zip.start_file("word/document.xml", opts).unwrap();
            zip.write_all(xml.as_bytes()).unwrap();
            zip.start_file("word/styles.xml", opts).unwrap();
            zip.write_all(b"<w:styles>Ignored</w:styles>").unwrap();
            zip.finish().unwrap();
        }
        buf.into_inner()
    }

    #[test]
    fn reads_word_documents() {
        let xml = r#"<w:document xmlns:w="x"><w:body>
            <w:p><w:r><w:t>Cell </w:t></w:r><w:r><w:t>membranes &amp; transport</w:t></w:r></w:p>
            <w:p><w:r><w:t>Second</w:t><w:tab/><w:t>paragraph &#8212; ok</w:t></w:r></w:p>
            </w:body></w:document>"#;
        let text = office_text(&docx(xml), |n| n == "word/document.xml").unwrap();
        assert_eq!(
            tidy(&text),
            "Cell membranes & transport\nSecond paragraph — ok\n"
        );
    }

    #[test]
    fn broken_documents_fail_without_panicking() {
        let dir = tempfile::tempdir().unwrap();
        for (name, bytes) in [
            ("a.pdf", &b"%PDF-1.4 garbage"[..]),
            ("b.docx", &b"PK not a zip"[..]),
        ] {
            let p = dir.path().join(name);
            std::fs::write(&p, bytes).unwrap();
            let ext = name.rsplit('.').next().unwrap();
            assert!(extract(&p, ext).is_err(), "{name}");
        }
        let p = dir.path().join("photo.jpg");
        std::fs::write(&p, b"\xff\xd8").unwrap();
        assert!(matches!(extract(&p, "jpg"), Ok(Extracted::NoText)));
    }

    #[test]
    fn html_and_rtf_become_words() {
        let html = "<html><head><title>T</title><style>p{color:red}</style><script>var x='<p>';</script></head>\
                    <body><p>Fluid&nbsp;mosaic &ndash; model</p></body></html>";
        assert_eq!(tidy(&strip_tags(html)), "T Fluid mosaic – model\n");
        let rtf =
            r"{\rtf1\ansi{\fonttbl\f0\fswiss Helvetica;}\f0\pard Krebs cycle\par Glycolysis \{x\}}";
        assert_eq!(tidy(&rtf_text(rtf)), "Krebs cycle Glycolysis {x}\n");
        assert_eq!(
            decode_entities("a &amp; b &#x2019; &bogus; &"),
            "a & b ’ &bogus; &"
        );
    }
}
