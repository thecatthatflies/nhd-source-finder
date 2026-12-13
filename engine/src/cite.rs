//! MLA 9 and Chicago (notes-bibliography) citations. Italics use *markdown* markers.

use crate::model::{Citations, Media, Record};
use chrono::{Datelike, Local};

fn split_name(n: &str) -> (String, String) {
    let n = n.trim().trim_end_matches(|c: char| c == ',' || c == '.').trim();
    if let Some((last, first)) = n.split_once(',') {
        // Already "Last, First" (LOC style). Drop trailing life dates like "1809-1865".
        let first: String = first
            .split(',')
            .next()
            .unwrap_or("")
            .trim()
            .to_string();
        return (title_case(last.trim()), title_case(&first));
    }
    let parts: Vec<&str> = n.split_whitespace().collect();
    if parts.len() < 2 {
        return (title_case(n), String::new());
    }
    (title_case(parts[parts.len() - 1]), title_case(&parts[..parts.len() - 1].join(" ")))
}

fn title_case(s: &str) -> String {
    if s.chars().any(|c| c.is_uppercase()) {
        return s.to_string();
    }
    s.split_whitespace()
        .map(|w| {
            let mut c = w.chars();
            match c.next() {
                Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
                None => String::new(),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Databases fill the author field with stand-ins like "Unknown author". Those are not people.
fn is_placeholder(n: &str) -> bool {
    let t = n.trim().trim_matches(|c: char| c == '[' || c == ']' || c == '.').to_lowercase();
    t.is_empty()
        || t.contains("unknown")
        || t.contains("anonymous")
        || t.contains("not identified")
        || t.contains("not specified")
        || t.contains("unidentified")
        || matches!(t.as_str(), "n/a" | "na" | "none" | "various" | "no author" | "null")
}

/// Groups, agencies and publications are cited as they are written, never flipped into "Last, First".
fn is_organization(n: &str) -> bool {
    const WORDS: &[&str] = &[
        "library", "museum", "university", "college", "institution", "institute", "archives", "archive", "department",
        "committee", "association", "society", "press", "company", "corporation", "bureau", "office", "council",
        "commission", "foundation", "agency", "administration", "government", "congress", "senate", "national",
        "times", "news", "magazine", "journal", "school", "service", "army", "navy", "board", "court", "league",
        "union", "project", "center", "centre", "inc", "llc", "ltd",
    ];
    n.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .any(|w| WORDS.contains(&w))
}

fn inverted(n: &str) -> String {
    if is_organization(n) {
        return n.trim().trim_end_matches(|c: char| c == ',' || c == '.').to_string();
    }
    let (l, f) = split_name(n);
    if f.is_empty() { l } else { format!("{l}, {f}") }
}

fn natural(n: &str) -> String {
    if is_organization(n) {
        return n.trim().trim_end_matches(|c: char| c == ',' || c == '.').to_string();
    }
    let (l, f) = split_name(n);
    if f.is_empty() { l } else { format!("{f} {l}") }
}

fn mla_authors(a: &[String]) -> String {
    match a.len() {
        0 => String::new(),
        1 => format!("{}. ", inverted(&a[0]).trim_end_matches('.')),
        2 => format!("{}, and {}. ", inverted(&a[0]), natural(&a[1]).trim_end_matches('.')),
        _ => format!("{}, et al. ", inverted(&a[0])),
    }
}

fn chicago_authors(a: &[String]) -> String {
    match a.len() {
        0 => String::new(),
        1 => format!("{}. ", inverted(&a[0]).trim_end_matches('.')),
        2 => format!("{}, and {}. ", inverted(&a[0]), natural(&a[1]).trim_end_matches('.')),
        3 => format!("{}, {}, and {}. ", inverted(&a[0]), natural(&a[1]), natural(&a[2]).trim_end_matches('.')),
        _ => format!("{}, et al. ", inverted(&a[0])),
    }
}

fn mla_month(m: u32) -> &'static str {
    ["Jan.", "Feb.", "Mar.", "Apr.", "May", "June", "July", "Aug.", "Sept.", "Oct.", "Nov.", "Dec."][(m as usize).saturating_sub(1).min(11)]
}

fn full_month(m: u32) -> &'static str {
    ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][(m as usize).saturating_sub(1).min(11)]
}

/// Parse "YYYY-MM-DD" style dates into (y, m, d).
fn ymd(s: &str) -> Option<(i32, Option<u32>, Option<u32>)> {
    let p: Vec<&str> = s.split(|c| c == '-' || c == 'T' || c == ' ').collect();
    let y = p.first()?.parse::<i32>().ok()?;
    let m = p.get(1).and_then(|x| x.parse::<u32>().ok()).filter(|m| (1..=12).contains(m));
    let d = p.get(2).and_then(|x| x.parse::<u32>().ok()).filter(|d| (1..=31).contains(d));
    Some((y, m, d))
}

fn mla_date(r: &Record) -> Option<String> {
    if let Some((y, m, d)) = r.date.as_deref().and_then(ymd) {
        return Some(match (m, d) {
            (Some(m), Some(d)) => format!("{d} {} {y}", mla_month(m)),
            (Some(m), None) => format!("{} {y}", mla_month(m)),
            _ => y.to_string(),
        });
    }
    r.year.map(|y| y.to_string())
}

fn chicago_date(r: &Record) -> Option<String> {
    if let Some((y, m, d)) = r.date.as_deref().and_then(ymd) {
        return Some(match (m, d) {
            (Some(m), Some(d)) => format!("{} {d}, {y}", full_month(m)),
            (Some(m), None) => format!("{} {y}", full_month(m)),
            _ => y.to_string(),
        });
    }
    r.year.map(|y| y.to_string())
}

fn link(r: &Record) -> String {
    match &r.doi {
        Some(d) => format!("https://doi.org/{d}"),
        None => r.url.clone(),
    }
}

fn end_dot(s: &str) -> String {
    let t = s.trim();
    if t.ends_with('.') || t.ends_with('?') || t.ends_with('!') { t.to_string() } else { format!("{t}.") }
}

pub fn cite(r: &Record) -> Citations {
    let now = Local::now();
    let accessed = format!("{} {} {}", now.day(), mla_month(now.month()), now.year());
    let standalone = matches!(r.media, Media::Book | Media::Image | Media::Video | Media::Audio | Media::Map | Media::Dataset)
        && r.container.is_none();
    let title = r.title.trim().trim_end_matches('.').to_string();

    let authors: Vec<String> = r.authors.iter().filter(|a| !is_placeholder(a)).cloned().collect();

    // MLA 9
    let mut mla = mla_authors(&authors);
    if standalone {
        mla.push_str(&format!("*{title}*. "));
    } else {
        mla.push_str(&format!("\u{201c}{title}.\u{201d} "));
    }
    let mut parts: Vec<String> = vec![];
    if let Some(c) = &r.container {
        parts.push(format!("*{c}*"));
    }
    if let Some(p) = &r.publisher {
        if Some(p) != r.container.as_ref() {
            parts.push(p.clone());
        }
    }
    if let Some(d) = mla_date(r) {
        parts.push(d);
    }
    let u = link(r);
    parts.push(u.trim_start_matches("https://").trim_start_matches("http://").to_string());
    mla.push_str(&end_dot(&parts.join(", ")));
    mla.push_str(&format!(" Accessed {accessed}."));

    // Chicago bibliography
    let mut ch = chicago_authors(&authors);
    let cd = chicago_date(r);
    match r.media {
        Media::Book => {
            ch.push_str(&format!("*{title}*. "));
            let mut pub_line = String::new();
            if let Some(p) = &r.publisher {
                pub_line.push_str(p);
            }
            if let Some(y) = r.year {
                if !pub_line.is_empty() {
                    pub_line.push_str(", ");
                }
                pub_line.push_str(&y.to_string());
            }
            if !pub_line.is_empty() {
                ch.push_str(&format!("{} ", end_dot(&pub_line)));
            }
        }
        Media::Article => {
            ch.push_str(&format!("\u{201c}{title}.\u{201d} "));
            if let Some(c) = &r.container {
                ch.push_str(&format!("*{c}*"));
            }
            if let Some(y) = r.year {
                ch.push_str(&format!(" ({y})"));
            }
            ch.push_str(". ");
        }
        Media::Newspaper => {
            ch.push_str(&format!("\u{201c}{title}.\u{201d} "));
            if let Some(c) = &r.container {
                ch.push_str(&format!("*{c}*, "));
            }
            if let Some(d) = &cd {
                ch.push_str(&format!("{d}. "));
            }
        }
        _ => {
            if standalone {
                ch.push_str(&format!("*{title}*. "));
            } else {
                ch.push_str(&format!("\u{201c}{title}.\u{201d} "));
            }
            if let Some(d) = &cd {
                ch.push_str(&format!("{d}. "));
            }
            if let Some(p) = &r.publisher {
                ch.push_str(&format!("{} ", end_dot(p)));
            }
        }
    }
    ch.push_str(&end_dot(&u));
    Citations { mla, chicago: ch }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn book() -> Record {
        Record {
            title: "The Cuban Missile Crisis.".into(),
            authors: vec!["Jane Q. Smith".into()],
            media: Media::Book,
            publisher: Some("Oxford University Press".into()),
            year: Some(2012),
            url: "https://example.org/cuban-missile-crisis".into(),
            ..Default::default()
        }
    }

    #[test]
    fn mla_book_has_inverted_author_italic_title_and_publisher() {
        let c = cite(&book());
        assert!(c.mla.starts_with("Smith, Jane Q. *The Cuban Missile Crisis*. Oxford University Press, 2012"));
        assert!(c.mla.contains("example.org/cuban-missile-crisis"));
        assert!(c.mla.contains("Accessed "));
    }

    #[test]
    fn chicago_book_has_publisher_and_year() {
        let c = cite(&book());
        assert!(c.chicago.starts_with("Smith, Jane Q. *The Cuban Missile Crisis*. Oxford University Press, 2012."));
    }

    #[test]
    fn placeholder_authors_are_not_cited_as_people() {
        for stand_in in ["Unknown author", "Author unknown", "Unknown author Unknown", "Anonymous", "[Unidentified]", "n/a"] {
            let r = Record { authors: vec![stand_in.into()], ..book() };
            let c = cite(&r);
            assert!(c.mla.starts_with("*The Cuban Missile Crisis*."), "{stand_in}: {}", c.mla);
            assert!(!c.chicago.to_lowercase().contains("unknown"), "{stand_in}: {}", c.chicago);
        }
    }

    #[test]
    fn organizations_are_not_flipped_like_people() {
        let r = Record { authors: vec!["Library of Congress".into()], ..book() };
        assert!(cite(&r).mla.starts_with("Library of Congress. *The Cuban Missile Crisis*."));
        let two = Record { authors: vec!["Jane Q. Smith".into(), "National Archives".into()], ..book() };
        assert!(cite(&two).mla.starts_with("Smith, Jane Q., and National Archives. "));
    }

    #[test]
    fn article_title_goes_in_quotes() {
        let r = Record {
            title: "Thirteen Days Revisited".into(),
            authors: vec!["Ana Lopez".into()],
            media: Media::Article,
            container: Some("Journal of Cold War Studies".into()),
            year: Some(2004),
            url: "https://example.org/a".into(),
            ..Default::default()
        };
        let c = cite(&r);
        assert!(c.mla.contains("\u{201c}Thirteen Days Revisited.\u{201d}"));
        assert!(c.mla.contains("*Journal of Cold War Studies*"));
        assert!(c.chicago.contains("\u{201c}Thirteen Days Revisited.\u{201d}"));
    }
}
