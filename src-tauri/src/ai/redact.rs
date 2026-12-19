//! Redactor (docs/06 §6.5), always on, as defense in depth behind the policy gate. Before anything
//! leaves the computer it replaces
//! - names from the private list (and, from the Students milestone, the class lists) with
//!   `[NAME_n]`, where n is the name's place in the list, so a name keeps its placeholder across
//!   the turns of a conversation; parts of a full name ("Maria" of "Maria López") count too, and
//!   matching ignores case and accents;
//! - e-mail addresses with `[EMAIL_n]`, phone numbers with `[PHONE_n]` and ID-like numbers
//!   (S1234567, 20231234) with `[ID_n]`, numbered in order of appearance in the request.
//!
//! The placeholder map stays on this computer, so replies can show the real names again.

use std::collections::{BTreeMap, HashMap};
use std::sync::LazyLock;

use regex::Regex;

static EMAIL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b").unwrap()
});
// Digits with spaces, dashes or brackets between them; dots are left out so DOIs, versions and
// decimals stay intact. Checked further in `is_phone`.
static PHONE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\+?\(?\d[\d\s()\-]{6,}\d").unwrap());
static ID: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\b(?:[A-Za-z]{1,3}-?\d{5,10}|\d{7,10})\b").unwrap());
static DATE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\d{4}-\d{2}-\d{2}").unwrap());
// "12 (1981) 721": volume, year, page in a reference. Area codes in brackets have 3 digits or
// start with 0, so a bracketed year never hides a phone number.
static CITED_YEAR: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\((?:1[5-9]|20)\d\d\)").unwrap());

/// Map common accented Latin letters to their base letter, one character for one character.
fn fold_char(c: char) -> char {
    const FROM: &str = "àáâãäåāăąçćčďèéêëēėęěìíîïīįñńňòóôõöøōőřśšşťùúûüūůűųýÿźżžÀÁÂÃÄÅĀĂĄÇĆČĎÈÉÊËĒĖĘĚÌÍÎÏĪĮÑŃŇÒÓÔÕÖØŌŐŘŚŠŞŤÙÚÛÜŪŮŰŲÝŸŹŻŽ";
    const TO: &str = "aaaaaaaaacccdeeeeeeeeiiiiiinnnoooooooorsssstuuuuuuuuyyzzzAAAAAAAAACCCDEEEEEEEEIIIIIINNNOOOOOOOORSSSTUUUUUUUUYYZZZ";
    match FROM.chars().position(|f| f == c) {
        Some(i) => TO.chars().nth(i).unwrap_or(c),
        None => c,
    }
}

pub fn fold(s: &str) -> String {
    s.chars().map(fold_char).collect()
}

pub struct Redactor {
    /// One alternation of every name and name part, longest first.
    names: Option<Regex>,
    /// Folded, lower-case name text → placeholder.
    placeholders: HashMap<String, String>,
    /// Placeholder → the full name, for showing replies.
    full: BTreeMap<String, String>,
}

/// Placeholders handed out during one request, and how many replacements were made.
#[derive(Debug, Default, Clone)]
pub struct RedactState {
    pub map: BTreeMap<String, String>,
    pub count: u64,
    seen: HashMap<String, String>,
    counters: HashMap<&'static str, usize>,
}

impl RedactState {
    fn placeholder(&mut self, kind: &'static str, original: &str) -> String {
        let key = format!("{kind}:{}", original.to_lowercase());
        if let Some(p) = self.seen.get(&key) {
            return p.clone();
        }
        let n = self.counters.entry(kind).or_insert(0);
        *n += 1;
        let p = format!("[{kind}_{n}]");
        self.seen.insert(key, p.clone());
        self.map.insert(p.clone(), original.to_string());
        p
    }
}

fn is_phone(m: &str) -> bool {
    let digits = m.chars().filter(char::is_ascii_digit).count();
    if !(9..=15).contains(&digits) || DATE.is_match(m) || CITED_YEAR.is_match(m) {
        return false;
    }
    // ISBN-13 (978/979 prefix) is a book number, not a phone number.
    let plain: String = m.chars().filter(char::is_ascii_digit).collect();
    !(plain.len() == 13 && (plain.starts_with("978") || plain.starts_with("979")))
}

impl Redactor {
    pub fn new(terms: &[String]) -> Self {
        let mut placeholders = HashMap::new();
        let mut full = BTreeMap::new();
        for (i, term) in terms.iter().enumerate() {
            let term = term.trim();
            if term.chars().count() < 2 {
                continue;
            }
            let p = format!("[NAME_{}]", i + 1);
            full.insert(p.clone(), term.to_string());
            placeholders
                .entry(fold(term).to_lowercase())
                .or_insert_with(|| p.clone());
            let parts: Vec<&str> = term.split_whitespace().collect();
            if parts.len() > 1 {
                for part in parts {
                    let part = part.trim_matches(|c: char| !c.is_alphanumeric());
                    if part.chars().count() >= 3 {
                        placeholders
                            .entry(fold(part).to_lowercase())
                            .or_insert_with(|| p.clone());
                    }
                }
            }
        }
        let mut keys: Vec<&String> = placeholders.keys().collect();
        keys.sort_by_key(|k| std::cmp::Reverse(k.len()));
        let names = (!keys.is_empty()).then(|| {
            let alternation = keys
                .iter()
                .map(|k| regex::escape(k).replace(' ', r"\s+"))
                .collect::<Vec<_>>()
                .join("|");
            Regex::new(&format!(r"(?i)\b(?:{alternation})\b"))
                .expect("escaped names form a valid pattern")
        });
        Self {
            names,
            placeholders,
            full,
        }
    }

    pub fn redact(&self, text: &str, st: &mut RedactState) -> String {
        let mut count = 0;
        // E-mail addresses first: they often contain a name.
        let mut out = replace(
            &EMAIL,
            text,
            |m| Some(st.placeholder("EMAIL", m)),
            &mut count,
        );
        out = replace_phones(&out, st, &mut count);
        out = replace(&ID, &out, |m| Some(st.placeholder("ID", m)), &mut count);
        if let Some(names) = &self.names {
            let (text, c) = self.replace_names(names, &out, st);
            out = text;
            count += c;
        }
        st.count += count;
        out
    }

    /// Find names in the accent-folded text and replace them in the original.
    fn replace_names(&self, names: &Regex, text: &str, st: &mut RedactState) -> (String, u64) {
        // Folding keeps one character for one character, so offsets map by character.
        let mut folded = String::with_capacity(text.len());
        let mut starts: Vec<(usize, usize)> = Vec::with_capacity(text.len()); // (folded byte, original byte)
        for (orig, c) in text.char_indices() {
            starts.push((folded.len(), orig));
            folded.push(fold_char(c));
        }
        let to_orig = |f: usize| -> usize {
            match starts.binary_search_by_key(&f, |(fb, _)| *fb) {
                Ok(i) => starts[i].1,
                Err(_) => text.len(),
            }
        };
        let mut out = String::with_capacity(text.len());
        let mut last = 0;
        let mut count = 0;
        for m in names.find_iter(&folded) {
            let key = m
                .as_str()
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .to_lowercase();
            let Some(p) = self.placeholders.get(&key) else {
                continue;
            };
            let (a, b) = (to_orig(m.start()), to_orig(m.end()));
            out.push_str(&text[last..a]);
            out.push_str(p);
            if let Some(name) = self.full.get(p) {
                st.map.insert(p.clone(), name.clone());
            }
            last = b;
            count += 1;
        }
        out.push_str(&text[last..]);
        (out, count)
    }
}

/// Phone numbers: a run of digit groups can hold a phone number followed by other numbers
/// ("+44 20 7946 0958 20231234"), so the longest leading groups that form a phone number are taken,
/// and scanning goes on after them.
fn replace_phones(text: &str, st: &mut RedactState, count: &mut u64) -> String {
    let mut out = String::with_capacity(text.len());
    let (mut pos, mut last) = (0, 0);
    while let Some(m) = PHONE.find_at(text, pos) {
        let s = m.as_str();
        let mut ends: Vec<usize> = s
            .char_indices()
            .filter(|(_, c)| c.is_whitespace())
            .map(|(i, _)| i)
            .collect();
        ends.push(s.len());
        let best = ends
            .iter()
            .rev()
            .map(|e| s[..*e].trim_end())
            .find(|c| c.ends_with(|ch: char| ch.is_ascii_digit()) && is_phone(c));
        match best {
            Some(found) => {
                out.push_str(&text[last..m.start()]);
                out.push_str(&st.placeholder("PHONE", found));
                *count += 1;
                last = m.start() + found.len();
                pos = last;
            }
            // Not a phone number: look again from the next group.
            None => pos = m.start() + ends.first().copied().filter(|e| *e > 0).unwrap_or(s.len()),
        }
    }
    out.push_str(&text[last..]);
    out
}

fn replace(
    re: &Regex,
    text: &str,
    mut f: impl FnMut(&str) -> Option<String>,
    count: &mut u64,
) -> String {
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    for m in re.find_iter(text) {
        // Never rewrite inside a placeholder made earlier, e.g. the digits of "[EMAIL_12]".
        if text[..m.start()].ends_with(|c: char| c == '_' || c.is_ascii_uppercase())
            && m.as_str().chars().all(|c| c.is_ascii_digit())
        {
            continue;
        }
        if let Some(rep) = f(m.as_str()) {
            out.push_str(&text[last..m.start()]);
            out.push_str(&rep);
            last = m.end();
            *count += 1;
        }
    }
    out.push_str(&text[last..]);
    out
}

/// Put the real values back into a reply (on this computer only).
pub fn rehydrate(text: &str, map: &BTreeMap<String, String>) -> String {
    let mut out = text.to_string();
    for (p, original) in map {
        out = out.replace(p.as_str(), original);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(terms: &[&str], text: &str) -> (String, RedactState) {
        let r = Redactor::new(&terms.iter().map(|s| s.to_string()).collect::<Vec<_>>());
        let mut st = RedactState::default();
        (r.redact(text, &mut st), st)
    }

    #[test]
    fn names_parts_case_and_accents() {
        let (out, st) = run(
            &["María López", "Tom Chen"],
            "Ask maria about it; López's lab report was late. TOM CHEN and Tom present. Maria Lopez agreed.",
        );
        assert_eq!(
            out,
            "Ask [NAME_1] about it; [NAME_1]'s lab report was late. [NAME_2] and [NAME_2] present. [NAME_1] agreed."
        );
        assert_eq!(
            st.map.get("[NAME_1]").map(String::as_str),
            Some("María López")
        );
        assert_eq!(st.count, 5);
    }

    #[test]
    fn names_inside_words_are_left_alone() {
        let (out, _) = run(&["Ann"], "Annual planning with Ann and anna.");
        assert_eq!(out, "Annual planning with [NAME_1] and anna.");
    }

    #[test]
    fn emails_phones_and_ids() {
        let (out, st) = run(
            &["Maria Lopez"],
            "Mail maria.lopez@school.edu or call +1 (555) 123-4567; student S1234567 and 20231234. Again: maria.lopez@school.edu",
        );
        assert_eq!(
            out,
            "Mail [EMAIL_1] or call [PHONE_1]; student [ID_1] and [ID_2]. Again: [EMAIL_1]"
        );
        assert_eq!(
            st.map.get("[EMAIL_1]").map(String::as_str),
            Some("maria.lopez@school.edu")
        );
    }

    #[test]
    fn dates_dois_isbns_and_ordinary_numbers_survive() {
        let text = "Due 2026-12-18 at 09:00. doi:10.1126/science.175.4023.720, ISBN 978-1-947172-52-4, 50 min, 3.14159, pp. 720-731, year 1972. J Cell Biol 12 (1981) 721.";
        let (out, st) = run(&[], text);
        assert_eq!(out, text);
        assert_eq!(st.count, 0);
    }

    #[test]
    fn rehydrate_restores_values() {
        let (out, st) = run(&["Tom Chen"], "Tom Chen, tom@x.org");
        assert_eq!(rehydrate(&out, &st.map), "Tom Chen, tom@x.org");
    }
}
