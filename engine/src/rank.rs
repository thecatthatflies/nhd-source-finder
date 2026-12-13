//! Ranking: merge duplicates across databases, score relevance (BM25F + reciprocal
//! rank fusion), score trust with an itemized breakdown, and classify primary vs secondary.

use crate::model::{Factor, Kind, Media, Record, Trust};
use std::collections::HashMap;

const STOP: &[&str] = &[
    "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "has", "in", "is", "it", "its", "of", "on",
    "or", "that", "the", "to", "was", "were", "will", "with", "this", "these", "those", "into", "about", "how",
    "what", "why", "who", "when", "where", "de", "la", "le", "el", "und", "der", "die",
];

pub fn tokenize(s: &str) -> Vec<String> {
    s.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|t| t.len() > 1 && !STOP.contains(t))
        .map(String::from)
        .collect()
}

fn norm_title(s: &str) -> String {
    let t: String = s
        .to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric() || c.is_whitespace())
        .collect();
    let words: Vec<&str> = t.split_whitespace().filter(|w| !STOP.contains(w)).collect();
    words.join(" ").chars().take(90).collect()
}

/// Merge records that are the same work found in different databases.
pub fn merge(records: Vec<Record>) -> Vec<Record> {
    let mut out: Vec<Record> = vec![];
    let mut idx: HashMap<String, usize> = HashMap::new();
    for r in records {
        let mut keys = vec![];
        if let Some(d) = &r.doi {
            keys.push(format!("doi:{}", d.to_lowercase()));
        }
        let nt = norm_title(&r.title);
        if nt.len() >= 12 {
            keys.push(format!("t:{}|{}", nt, r.year.map(|y| y.to_string()).unwrap_or_default()));
        }
        keys.push(format!("u:{}", r.url.trim_end_matches('/').to_lowercase()));
        let hit = keys.iter().find_map(|k| idx.get(k).copied());
        match hit {
            Some(i) => {
                let e = &mut out[i];
                for s in &r.found_in {
                    if !e.found_in.contains(s) {
                        e.found_in.push(s.clone());
                    }
                }
                e.src_ranks.extend(r.src_ranks.iter().copied());
                if e.description.as_ref().map(|d| d.len()).unwrap_or(0) < r.description.as_ref().map(|d| d.len()).unwrap_or(0) {
                    e.description = r.description.clone();
                }
                if e.authors.is_empty() { e.authors = r.authors.clone(); }
                if e.year.is_none() { e.year = r.year; e.date = r.date.clone(); }
                if e.publisher.is_none() { e.publisher = r.publisher.clone(); }
                if e.container.is_none() { e.container = r.container.clone(); }
                if e.doi.is_none() { e.doi = r.doi.clone(); }
                if e.thumbnail.is_none() { e.thumbnail = r.thumbnail.clone(); }
                e.citations = match (e.citations, r.citations) {
                    (Some(a), Some(b)) => Some(a.max(b)),
                    (a, b) => a.or(b),
                };
                e.peer_reviewed |= r.peer_reviewed;
                for k in keys {
                    idx.entry(k).or_insert(i);
                }
            }
            None => {
                let i = out.len();
                for k in keys {
                    idx.entry(k).or_insert(i);
                }
                out.push(r);
            }
        }
    }
    out
}

/// BM25F-style relevance over title (x3), description and names, fused with each
/// database's own ranking (RRF). Result is 0..100.
pub fn relevance(records: &mut [Record], query: &str, phrase: Option<&str>) {
    let mut qterms = tokenize(query);
    if let Some(p) = phrase {
        qterms.extend(tokenize(p));
    }
    qterms.sort();
    qterms.dedup();
    if qterms.is_empty() || records.is_empty() {
        return;
    }
    let n = records.len() as f64;
    let docs: Vec<(Vec<String>, Vec<String>)> = records
        .iter()
        .map(|r| {
            let body = format!(
                "{} {} {} {}",
                r.description.clone().unwrap_or_default(),
                r.authors.join(" "),
                r.container.clone().unwrap_or_default(),
                r.publisher.clone().unwrap_or_default()
            );
            (tokenize(&r.title), tokenize(&body))
        })
        .collect();
    let avgdl = docs.iter().map(|(t, b)| (3 * t.len() + b.len()) as f64).sum::<f64>() / n;
    let mut df: HashMap<&str, f64> = HashMap::new();
    for q in &qterms {
        let c = docs.iter().filter(|(t, b)| t.contains(q) || b.contains(q)).count() as f64;
        df.insert(q.as_str(), c);
    }
    let (k1, b) = (1.2, 0.75);
    let phrase_l = phrase.map(|p| p.to_lowercase()).filter(|p| !p.trim().is_empty());
    let query_l = query.to_lowercase();
    let mut raw = vec![0.0f64; records.len()];
    let mut rrf = vec![0.0f64; records.len()];
    for (i, (t, bd)) in docs.iter().enumerate() {
        let dl = (3 * t.len() + bd.len()) as f64;
        let mut s = 0.0;
        let mut matched = 0;
        for q in &qterms {
            let tf = 3.0 * t.iter().filter(|x| *x == q).count() as f64 + bd.iter().filter(|x| *x == q).count() as f64;
            if tf > 0.0 {
                matched += 1;
            }
            let d = df[q.as_str()];
            let idf = ((n - d + 0.5) / (d + 0.5) + 1.0).ln();
            s += idf * (tf * (k1 + 1.0)) / (tf + k1 * (1.0 - b + b * dl / avgdl.max(1.0)));
        }
        let coverage = matched as f64 / qterms.len() as f64;
        s *= 0.35 + 0.65 * coverage;
        let tl = records[i].title.to_lowercase();
        let dl_text = records[i].description.clone().unwrap_or_default().to_lowercase();
        if query_l.split_whitespace().count() > 1 && tl.contains(query_l.trim()) {
            s += 3.0;
        } else if query_l.split_whitespace().count() > 1 && dl_text.contains(query_l.trim()) {
            s += 1.0;
        }
        if let Some(p) = &phrase_l {
            if tl.contains(p.as_str()) {
                s += 4.0;
            } else if dl_text.contains(p.as_str()) {
                s += 2.0;
            } else {
                s *= 0.5;
            }
        }
        raw[i] = s;
        rrf[i] = records[i].src_ranks.iter().map(|r| 1.0 / (20.0 + *r as f64)).sum();
    }
    // Normalize against the 85th percentile instead of the max, so one perfect
    // title match doesn't flatten every other result's relevance.
    let pct = |v: &[f64]| -> f64 {
        let mut s: Vec<f64> = v.iter().cloned().filter(|x| *x > 0.0).collect();
        s.sort_by(|a, b| a.total_cmp(b));
        if s.is_empty() { return 1.0; }
        s[((s.len() as f64 - 1.0) * 0.85).round() as usize].max(1e-9)
    };
    let mr = pct(&raw);
    let mf = pct(&rrf);
    for (i, r) in records.iter_mut().enumerate() {
        let a = (raw[i] / mr).min(1.15);
        let b = (rrf[i] / mf).min(1.15);
        r.relevance = ((0.68 * a + 0.32 * b) / 1.15 * 100.0 * 10.0).round() / 10.0;
    }
}

/// Domain reputation for open-web results.
fn domain_tier(url: &str) -> (&'static str, i32) {
    let host = reqwest::Url::parse(url).ok().and_then(|u| u.host_str().map(|h| h.to_lowercase())).unwrap_or_default();
    let has = |xs: &[&str]| xs.iter().any(|x| host == *x || host.ends_with(&format!(".{x}")));
    if host.ends_with(".gov") || host.ends_with(".mil") || host.contains(".gov.") {
        ("government site", 28)
    } else if has(&["loc.gov", "archives.gov", "si.edu", "nps.gov", "europeana.eu", "bl.uk", "nla.gov.au", "hathitrust.org", "dp.la", "jstor.org"]) {
        ("national archive or library", 30)
    } else if host.ends_with(".edu") || host.contains(".ac.") {
        ("university", 24)
    } else if host.contains("museum") || host.contains("archive") || host.contains("library") || host.contains("historical") {
        ("museum, archive or historical society", 22)
    } else if has(&["nytimes.com", "washingtonpost.com", "bbc.co.uk", "bbc.com", "theguardian.com", "apnews.com", "reuters.com", "npr.org", "pbs.org", "smithsonianmag.com", "theatlantic.com", "britannica.com", "economist.com", "wsj.com", "time.com", "newyorker.com"]) {
        ("established publication", 18)
    } else if has(&["wikipedia.org", "fandom.com"]) {
        ("wiki", 4)
    } else if has(&["reddit.com", "quora.com", "medium.com", "youtube.com", "tiktok.com", "pinterest.com", "facebook.com", "x.com", "twitter.com", "instagram.com", "answers.com", "coursehero.com", "studocu.com", "chegg.com"]) {
        ("social or user-generated", 1)
    } else if host.ends_with(".org") {
        ("organization site", 11)
    } else {
        ("general website", 7)
    }
}

fn source_base(r: &Record) -> (String, i32) {
    match r.source.as_str() {
        "loc" | "loc_news" => ("Library of Congress".into(), 34),
        "smithsonian" => ("Smithsonian Institution".into(), 32),
        "europeana" => ("European national libraries and museums".into(), 28),
        "dpla" => ("U.S. libraries and archives (DPLA)".into(), 28),
        "doaj" => ("open access scholarly journal".into(), 20),
        "crossref" | "openalex" | "semantic_scholar" => ("scholarly index".into(), 17),
        "google_books" => ("published book".into(), 18),
        "openlibrary" => ("published book".into(), 16),
        "arxiv" => ("preprint server".into(), 12),
        "internet_archive" => ("Internet Archive upload".into(), 14),
        "commons" => ("Wikimedia Commons".into(), 11),
        "wikipedia" => ("encyclopedia (Wikipedia)".into(), 4),
        _ => {
            let (t, p) = domain_tier(&r.url);
            (t.to_string(), p)
        }
    }
}

pub fn trust(r: &Record, current_year: i32) -> Trust {
    let mut f: Vec<Factor> = vec![];
    let mut flags = vec![];
    let mut add = |label: &str, points: i32| f.push(Factor { label: label.to_string(), points });
    let (tier, b) = source_base(r);
    add(&format!("Source: {tier}"), b);
    if r.peer_reviewed {
        add("Peer-reviewed venue", 12);
    }
    let archival = matches!(r.media, Media::Image | Media::Newspaper | Media::Manuscript | Media::Map);
    if !r.authors.is_empty() {
        add("Named author or creator", 6);
    } else if archival {
        add("No named creator (common for archival items)", -1);
    } else {
        add("No author listed", -6);
    }
    if r.year.is_some() {
        add("Dated", 6);
    } else {
        add("No date", -9);
        flags.push("No date: confirm when it was created before citing".to_string());
    }
    if r.publisher.is_some() || r.container.is_some() {
        add("Publisher or journal identified", 5);
    }
    if r.doi.is_some() {
        add("Has a DOI (permanent identifier)", 7);
    }
    if r.description.is_some() {
        add("Has a description or abstract", 2);
    }
    if let Some(c) = r.citations {
        if c > 0 {
            let p = (((c as f64) + 1.0).ln() * 3.2).round().min(16.0) as i32;
            add(&format!("Cited {c} times by other works"), p);
        }
    }
    match r.found_in.len() {
        0 | 1 => {}
        2 => add("Found in 2 independent databases", 8),
        n => add(&format!("Found in {n} independent databases"), 14),
    }
    if let Some(y) = r.year {
        if y > current_year + 1 {
            add("Date is in the future (bad metadata)", -10);
            flags.push("Date looks wrong".to_string());
        }
    }
    match r.source.as_str() {
        "wikipedia" => flags.push("Tertiary source: use it to find leads, cite what it cites instead".into()),
        "arxiv" => flags.push("Preprint: not peer reviewed yet".into()),
        "internet_archive" => flags.push("Community upload: check who originally published it".into()),
        "commons" => flags.push("Check the original archive in the credit line and cite that".into()),
        _ => {}
    }
    if matches!(r.source.as_str(), "brave" | "searxng") {
        let (t, _) = domain_tier(&r.url);
        if t == "social or user-generated" || t == "wiki" {
            flags.push("User-generated site: not a citable source".into());
        }
    }
    let score = f.iter().map(|x| x.points).sum::<i32>().clamp(0, 100);
    Trust { score, tier, factors: f, flags }
}

const PRIMARY_WORDS: &[&str] = &[
    "letter", "letters", "diary", "diaries", "journal of", "speech", "address", "interview", "oral history",
    "memoir", "autobiography", "transcript", "testimony", "papers", "correspondence", "photograph", "photo",
    "minutes", "proclamation", "telegram", "patent", "manuscript", "eyewitness", "first-hand", "firsthand",
    "original", "recording", "newsreel", "broadside", "pamphlet", "hearing", "hearings", "congressional record",
    "report of", "annual report", "census", "treaty", "court", "decision", "act of", "constitution",
    "memorandum", "memo", "notes", "notebook", "poster", "advertisement", "cartoon", "editorial",
];
const SECONDARY_WORDS: &[&str] = &[
    "history of", "a history", "analysis", "review", "study", "studies", "legacy", "retrospective",
    "perspective", "historiography", "reassessment", "revisited", "impact of", "role of", "introduction to",
    "encyclopedia", "overview", "survey", "textbook", "biography", "rethinking", "examination",
];

pub fn classify(r: &Record, event: Option<(i32, i32)>, window: i32) -> Kind {
    let mut p = 0.0f64;
    let mut reasons = vec![];
    if r.source == "wikipedia" || r.media == Media::Reference {
        return Kind {
            label: "tertiary".into(),
            confidence: 0.95,
            reasons: vec!["Encyclopedia or reference work: summarizes other sources".into()],
        };
    }
    // What kind of thing it is only hints at "made at the time". Without the event's years we
    // can't know when "the time" was, so a hint alone never calls anything primary.
    let mut media_bonus = 0.0f64;
    match r.media {
        Media::Newspaper => { media_bonus = 2.0; reasons.push("Newspaper page (period reporting)".into()); }
        Media::Manuscript => { media_bonus = 2.0; reasons.push("Manuscript or archival document".into()); }
        Media::Image => { media_bonus = 1.3; reasons.push("Photograph, print or other image".into()); }
        Media::Audio => { media_bonus = 1.3; reasons.push("Audio recording".into()); }
        Media::Video => { media_bonus = 1.0; reasons.push("Film or video".into()); }
        Media::Map => { media_bonus = 1.0; reasons.push("Map".into()); }
        Media::Article => { p -= 1.0; reasons.push("Scholarly article (usually analysis, unless written at the time)".into()); }
        Media::Web => { p -= 0.6; reasons.push("Web page".into()); }
        _ => {}
    }
    if event.is_none() && media_bonus > 0.0 {
        media_bonus = media_bonus.min(0.9);
        reasons.push("Add the years your topic happened to tell if it was made then".into());
    }
    p += media_bonus;
    if r.peer_reviewed {
        p -= 0.3;
    }
    let text = format!("{} {}", r.title, r.description.clone().unwrap_or_default()).to_lowercase();
    let pw: Vec<&str> = PRIMARY_WORDS.iter().copied().filter(|w| text.contains(w)).take(3).collect();
    let sw: Vec<&str> = SECONDARY_WORDS.iter().copied().filter(|w| text.contains(w)).take(3).collect();
    if !pw.is_empty() {
        p += 0.8 * pw.len().min(2) as f64;
        reasons.push(format!("Mentions {}", pw.join(", ")));
    }
    if !sw.is_empty() {
        p -= 0.9 * sw.len().min(2) as f64;
        reasons.push(format!("Reads like analysis ({})", sw.join(", ")));
    }
    if let (Some(y), Some((ef, et))) = (r.year, event) {
        if y >= ef - 3 && y <= et + window {
            p += 2.4;
            reasons.push(format!("Created {y}, during or close to the event ({ef}–{et})"));
        } else if y > et + window {
            p -= 1.8;
            reasons.push(format!("Created {y}, {} years after the event", y - et));
        } else {
            p -= 0.3;
            reasons.push(format!("Created {y}, before the event: background context"));
        }
    } else if event.is_some() && r.year.is_none() {
        reasons.push("Undated, so closeness to the event is unknown".into());
    }
    let label = if p >= 2.6 {
        "primary"
    } else if p >= 1.0 {
        "likely_primary"
    } else if p <= -0.6 {
        "secondary"
    } else {
        "unclear"
    };
    Kind { label: label.into(), confidence: ((p.abs() / 4.0).min(1.0) * 100.0).round() / 100.0, reasons }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokenize_drops_stop_words_and_punctuation() {
        assert_eq!(tokenize("The Cuban Missile Crisis, 1962!"), vec!["cuban", "missile", "crisis", "1962"]);
        assert!(tokenize("a an the of").is_empty());
    }

    fn recording(year: i32) -> Record {
        Record { title: "Old Shoe live".into(), media: Media::Audio, year: Some(year), source: "internet_archive".into(), ..Default::default() }
    }

    #[test]
    fn a_recording_is_not_called_primary_when_we_dont_know_the_event() {
        let k = classify(&recording(2014), None, 10);
        assert!(k.label != "primary" && k.label != "likely_primary", "{}", k.label);
    }

    #[test]
    fn a_recording_from_the_time_is_primary_and_a_later_one_is_not() {
        let from_then = classify(&recording(1936), Some((1930, 1939)), 10);
        assert!(from_then.label == "primary" || from_then.label == "likely_primary", "{}", from_then.label);
        let much_later = classify(&recording(2014), Some((1930, 1939)), 10);
        assert!(!matches!(much_later.label.as_str(), "primary" | "likely_primary"), "{}", much_later.label);
    }

    #[test]
    fn title_normalization_ignores_case_and_punctuation() {
        assert_eq!(norm_title("The Great Depression: A History"), norm_title("great depression a history"));
    }
}
