//! A small Excel (.xlsx) writer: plain sheets of text and numbers, a bold header row, frozen
//! panes and column widths. Enough for grade sheets; reading stays with `calamine`.
//!
//! Text is written as inline strings (no shared-string table) and every value is XML-escaped,
//! so cell text can never be read as a formula or as markup.

use std::io::{Cursor, Write};

use zip::CompressionMethod;
use zip::write::SimpleFileOptions;

use crate::error::{AppResult, invalid};

#[derive(Debug, Clone, PartialEq)]
pub enum Cell {
    Empty,
    Text(String),
    Number(f64),
}

impl From<&str> for Cell {
    fn from(s: &str) -> Self {
        Cell::Text(s.to_string())
    }
}

impl From<String> for Cell {
    fn from(s: String) -> Self {
        Cell::Text(s)
    }
}

impl From<f64> for Cell {
    fn from(n: f64) -> Self {
        Cell::Number(n)
    }
}

impl From<Option<f64>> for Cell {
    fn from(n: Option<f64>) -> Self {
        n.map_or(Cell::Empty, Cell::Number)
    }
}

#[derive(Debug, Clone, Default)]
pub struct Sheet {
    pub name: String,
    pub rows: Vec<Vec<Cell>>,
    /// Rows and columns kept in view while scrolling (e.g. 1 and 1: header row and name column).
    pub freeze_rows: u32,
    pub freeze_cols: u32,
    /// Widths in characters, by column; missing columns keep Excel's default.
    pub widths: Vec<f64>,
}

fn esc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            // Control characters other than tab and newlines are not allowed in XML 1.0.
            c if (c as u32) < 0x20 && !matches!(c, '\t' | '\n' | '\r') => {}
            c => out.push(c),
        }
    }
    out
}

/// "A", "B", … "Z", "AA", …
pub fn column_name(mut i: u32) -> String {
    let mut s = Vec::new();
    loop {
        s.push(b'A' + (i % 26) as u8);
        if i < 26 {
            break;
        }
        i = i / 26 - 1;
    }
    s.reverse();
    String::from_utf8(s).unwrap_or_default()
}

/// Excel forbids some characters in sheet names and limits them to 31 characters.
fn sheet_name(name: &str, i: usize, used: &mut Vec<String>) -> String {
    let mut n: String = name
        .chars()
        .filter(|c| !matches!(c, '\\' | '/' | '?' | '*' | '[' | ']' | ':'))
        .collect::<String>()
        .trim()
        .trim_matches('\'')
        .chars()
        .take(31)
        .collect();
    if n.is_empty() {
        n = format!("Sheet{}", i + 1);
    }
    let base = n.clone();
    let mut k = 2;
    while used.iter().any(|u| u.eq_ignore_ascii_case(&n)) {
        let suffix = format!(" ({k})");
        n = format!(
            "{}{suffix}",
            base.chars()
                .take(31 - suffix.chars().count())
                .collect::<String>()
        );
        k += 1;
    }
    used.push(n.clone());
    n
}

fn sheet_xml(s: &Sheet) -> String {
    let mut x = String::from(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">"#,
    );
    if s.freeze_rows > 0 || s.freeze_cols > 0 {
        let top_left = format!("{}{}", column_name(s.freeze_cols), s.freeze_rows + 1);
        let pane = match (s.freeze_rows > 0, s.freeze_cols > 0) {
            (true, true) => "bottomRight",
            (true, false) => "bottomLeft",
            _ => "topRight",
        };
        x.push_str("<sheetViews><sheetView workbookViewId=\"0\"><pane");
        if s.freeze_cols > 0 {
            x.push_str(&format!(" xSplit=\"{}\"", s.freeze_cols));
        }
        if s.freeze_rows > 0 {
            x.push_str(&format!(" ySplit=\"{}\"", s.freeze_rows));
        }
        x.push_str(&format!(
            " topLeftCell=\"{top_left}\" activePane=\"{pane}\" state=\"frozen\"/></sheetView></sheetViews>"
        ));
    }
    if !s.widths.is_empty() {
        x.push_str("<cols>");
        for (i, w) in s.widths.iter().enumerate() {
            x.push_str(&format!(
                "<col min=\"{n}\" max=\"{n}\" width=\"{w:.1}\" customWidth=\"1\"/>",
                n = i + 1
            ));
        }
        x.push_str("</cols>");
    }
    x.push_str("<sheetData>");
    for (r, row) in s.rows.iter().enumerate() {
        x.push_str(&format!("<row r=\"{}\">", r + 1));
        // The first `freeze_rows` rows are headings: bold.
        let style = if (r as u32) < s.freeze_rows {
            " s=\"1\""
        } else {
            ""
        };
        for (c, cell) in row.iter().enumerate() {
            let at = format!("{}{}", column_name(c as u32), r + 1);
            match cell {
                Cell::Empty => {}
                Cell::Text(t) => x.push_str(&format!(
                    "<c r=\"{at}\" t=\"inlineStr\"{style}><is><t xml:space=\"preserve\">{}</t></is></c>",
                    esc(t)
                )),
                Cell::Number(n) if n.is_finite() => {
                    x.push_str(&format!("<c r=\"{at}\"{style}><v>{n}</v></c>"))
                }
                Cell::Number(_) => {}
            }
        }
        x.push_str("</row>");
    }
    x.push_str("</sheetData></worksheet>");
    x
}

const STYLES: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>"#;

/// The bytes of an .xlsx workbook with these sheets, in order.
pub fn write(sheets: &[Sheet]) -> AppResult<Vec<u8>> {
    if sheets.is_empty() {
        return invalid("A workbook needs at least one sheet.");
    }
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    let mut types = String::from(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>"#,
    );
    let mut book = String::from(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>"#,
    );
    let mut rels = String::from(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#,
    );
    let mut used = Vec::new();
    for (i, s) in sheets.iter().enumerate() {
        let n = i + 1;
        types.push_str(&format!(
            "<Override PartName=\"/xl/worksheets/sheet{n}.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>"
        ));
        book.push_str(&format!(
            "<sheet name=\"{}\" sheetId=\"{n}\" r:id=\"rId{n}\"/>",
            esc(&sheet_name(&s.name, i, &mut used))
        ));
        rels.push_str(&format!(
            "<Relationship Id=\"rId{n}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet{n}.xml\"/>"
        ));
        zip.start_file(format!("xl/worksheets/sheet{n}.xml"), opts)?;
        zip.write_all(sheet_xml(s).as_bytes())?;
    }
    types.push_str("</Types>");
    book.push_str("</sheets></workbook>");
    rels.push_str(&format!(
        "<Relationship Id=\"rId{}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/></Relationships>",
        sheets.len() + 1
    ));

    zip.start_file("[Content_Types].xml", opts)?;
    zip.write_all(types.as_bytes())?;
    zip.start_file("_rels/.rels", opts)?;
    zip.write_all(
        br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>"#,
    )?;
    zip.start_file("xl/workbook.xml", opts)?;
    zip.write_all(book.as_bytes())?;
    zip.start_file("xl/_rels/workbook.xml.rels", opts)?;
    zip.write_all(rels.as_bytes())?;
    zip.start_file("xl/styles.xml", opts)?;
    zip.write_all(STYLES.as_bytes())?;
    Ok(zip.finish()?.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;
    use calamine::{Data, Reader, Xlsx};

    #[test]
    fn column_names() {
        assert_eq!(column_name(0), "A");
        assert_eq!(column_name(25), "Z");
        assert_eq!(column_name(26), "AA");
        assert_eq!(column_name(27), "AB");
        assert_eq!(column_name(701), "ZZ");
        assert_eq!(column_name(702), "AAA");
    }

    #[test]
    fn a_written_workbook_reads_back_with_the_same_values() {
        let sheets = vec![
            Sheet {
                name: "Grades: BIO/201".into(),
                rows: vec![
                    vec!["Student".into(), "Quiz <1> & \"2\"".into(), "Final".into()],
                    vec!["López, María".into(), 8.5.into(), 91.25.into()],
                    vec!["=1+1".into(), Cell::Empty, Cell::Number(f64::NAN)],
                ],
                freeze_rows: 1,
                freeze_cols: 1,
                widths: vec![24.0, 10.0],
            },
            Sheet {
                name: "Grades: BIO/201".into(),
                rows: vec![vec!["second".into()]],
                ..Default::default()
            },
        ];
        let bytes = write(&sheets).unwrap();
        let mut book = Xlsx::new(Cursor::new(bytes)).unwrap();
        let names = book.sheet_names();
        assert_eq!(names, vec!["Grades BIO201", "Grades BIO201 (2)"]);
        let r = book.worksheet_range("Grades BIO201").unwrap();
        assert_eq!(
            r.get((0, 1)),
            Some(&Data::String("Quiz <1> & \"2\"".into()))
        );
        assert_eq!(r.get((1, 0)), Some(&Data::String("López, María".into())));
        assert_eq!(r.get((1, 1)), Some(&Data::Float(8.5)));
        assert_eq!(r.get((1, 2)), Some(&Data::Float(91.25)));
        // Text that looks like a formula stays text.
        assert_eq!(r.get((2, 0)), Some(&Data::String("=1+1".into())));
        assert!(matches!(r.get((2, 1)), None | Some(Data::Empty)));
    }

    #[test]
    fn an_empty_workbook_is_refused() {
        assert!(write(&[]).is_err());
    }
}
