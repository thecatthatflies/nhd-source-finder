//! One function per database. Each turns a source's API response into `Record`s.
//! Only official, documented APIs are used. Optional keyed sources switch on via env vars.

use crate::model::{ConnQuery, Media, Record};
use crate::net::Net;
use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;

const DAY: i64 = 86_400;

pub struct ConnectorInfo {
    pub id: &'static str,
    pub name: &'static str,
    pub kind: &'static str,
    pub env_key: Option<&'static str>,
    pub key_required: bool,
}

/// Sources that routinely take more than ~10s. Skipped when a search asks for `fast`.
pub const SLOW: &[&str] = &["loc", "loc_news"];

pub const CONNECTORS: &[ConnectorInfo] = &[
    ConnectorInfo { id: "loc", name: "Library of Congress", kind: "archive", env_key: None, key_required: false },
    ConnectorInfo { id: "loc_news", name: "Chronicling America (LOC newspapers)", kind: "newspapers", env_key: None, key_required: false },
    ConnectorInfo { id: "internet_archive", name: "Internet Archive", kind: "archive", env_key: None, key_required: false },
    ConnectorInfo { id: "openalex", name: "OpenAlex", kind: "scholarly", env_key: None, key_required: false },
    ConnectorInfo { id: "crossref", name: "Crossref", kind: "scholarly", env_key: None, key_required: false },
    ConnectorInfo { id: "semantic_scholar", name: "Semantic Scholar", kind: "scholarly", env_key: Some("S2_API_KEY"), key_required: false },
    ConnectorInfo { id: "doaj", name: "DOAJ (open access journals)", kind: "scholarly", env_key: None, key_required: false },
    ConnectorInfo { id: "arxiv", name: "arXiv", kind: "preprints", env_key: None, key_required: false },
    ConnectorInfo { id: "google_books", name: "Google Books", kind: "books", env_key: Some("GOOGLE_BOOKS_KEY"), key_required: false },
    ConnectorInfo { id: "openlibrary", name: "Open Library", kind: "books", env_key: None, key_required: false },
    ConnectorInfo { id: "europeana", name: "Europeana", kind: "archive", env_key: Some("EUROPEANA_KEY"), key_required: false },
    ConnectorInfo { id: "smithsonian", name: "Smithsonian Open Access", kind: "museum", env_key: Some("SMITHSONIAN_KEY"), key_required: false },
    ConnectorInfo { id: "commons", name: "Wikimedia Commons", kind: "media", env_key: None, key_required: false },
    ConnectorInfo { id: "wikipedia", name: "Wikipedia", kind: "reference", env_key: None, key_required: false },
    ConnectorInfo { id: "dpla", name: "Digital Public Library of America", kind: "archive", env_key: Some("DPLA_KEY"), key_required: true },
    ConnectorInfo { id: "brave", name: "Brave Web Search", kind: "web", env_key: Some("BRAVE_API_KEY"), key_required: true },
    ConnectorInfo { id: "searxng", name: "SearXNG (metasearch)", kind: "web", env_key: Some("SEARXNG_URL"), key_required: true },
];

pub fn env(k: &str) -> Option<String> {
    std::env::var(k).ok().filter(|v| !v.trim().is_empty())
}

pub fn enabled(c: &ConnectorInfo) -> bool {
    !c.key_required || c.env_key.and_then(env).is_some()
}

pub async fn run(id: &str, net: &Net, q: &ConnQuery, limit: usize) -> Result<Vec<Record>, String> {
    match id {
        "loc" => loc(net, q, limit, false).await,
        "loc_news" => loc(net, q, limit, true).await,
        "internet_archive" => internet_archive(net, q, limit).await,
        "openalex" => openalex(net, q, limit).await,
        "crossref" => crossref(net, q, limit).await,
        "semantic_scholar" => semantic_scholar(net, q, limit).await,
        "doaj" => doaj(net, q, limit).await,
        "arxiv" => arxiv(net, q, limit).await,
        "google_books" => google_books(net, q, limit).await,
        "openlibrary" => openlibrary(net, q, limit).await,
        "europeana" => europeana(net, q, limit).await,
        "smithsonian" => smithsonian(net, q, limit).await,
        "commons" => commons(net, q, limit).await,
        "wikipedia" => wikipedia(net, q, limit).await,
        "dpla" => dpla(net, q, limit).await,
        "brave" => brave(net, q, limit).await,
        "searxng" => searxng(net, q, limit).await,
        _ => Err("unknown source".into()),
    }
}

// ---------- helpers ----------

fn enc(s: &str) -> String {
    urlencoding::encode(s).into_owned()
}

/// First non-empty string from a string, number, or array.
pub fn vs(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => {
            let t = s.trim();
            if t.is_empty() { None } else { Some(t.to_string()) }
        }
        Value::Number(n) => Some(n.to_string()),
        Value::Array(a) => a.iter().find_map(vs),
        Value::Object(o) => o.get("title").or_else(|| o.get("name")).and_then(vs),
        _ => None,
    }
}

fn vlist(v: &Value) -> Vec<String> {
    match v {
        Value::Array(a) => a.iter().filter_map(vs).collect(),
        Value::Null => vec![],
        other => vs(other).into_iter().collect(),
    }
}

static YEAR_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\b(1[0-9]{3}|20[0-9]{2})\b").unwrap());
static TAG_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<[^>]*>").unwrap());
static WS_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+").unwrap());

pub fn year_of(s: &str) -> Option<i32> {
    YEAR_RE.captures(s).and_then(|c| c[1].parse().ok())
}

pub fn clean(s: &str) -> String {
    let t = TAG_RE.replace_all(s, " ");
    let t = t
        .replace("&quot;", "\"")
        .replace("&amp;", "&")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&nbsp;", " ");
    WS_RE.replace_all(&t, " ").trim().to_string()
}

fn trunc(s: &str, n: usize) -> String {
    if s.chars().count() <= n {
        s.to_string()
    } else {
        let mut o: String = s.chars().take(n).collect();
        o.push('…');
        o
    }
}

fn desc(s: Option<String>) -> Option<String> {
    s.map(|d| trunc(&clean(&d), 700)).filter(|d| !d.is_empty())
}

fn base(source: &str, id: String, title: String, url: String) -> Record {
    Record {
        id: format!("{source}:{id}"),
        title: clean(&title),
        url,
        source: source.to_string(),
        found_in: vec![source.to_string()],
        ..Default::default()
    }
}

fn year_range(q: &ConnQuery) -> Option<(i32, i32)> {
    match (q.from, q.to) {
        (None, None) => None,
        (f, t) => Some((f.unwrap_or(1000), t.unwrap_or(2100))),
    }
}

// ---------- Library of Congress ----------

async fn loc(net: &Net, q: &ConnQuery, limit: usize, news: bool) -> Result<Vec<Record>, String> {
    let root = if news {
        "https://www.loc.gov/collections/chronicling-america/"
    } else {
        "https://www.loc.gov/search/"
    };
    let mut url = format!("{root}?q={}&fo=json&c={}", enc(&q.text), limit.min(100));
    if let Some((f, t)) = year_range(q) {
        url.push_str(&format!("&dates={f}/{t}"));
    }
    let v = net.get_json(&url, &[], 1200, DAY).await?;
    let src = if news { "loc_news" } else { "loc" };
    let mut out = vec![];
    for it in v["results"].as_array().cloned().unwrap_or_default() {
        let formats: Vec<String> = vlist(&it["original_format"]).iter().map(|s| s.to_lowercase()).collect();
        if formats.iter().any(|f| f == "web page" || f == "collection" || f == "event") {
            continue;
        }
        let Some(link) = vs(&it["url"]).or_else(|| vs(&it["id"])) else { continue };
        let title = vs(&it["title"]).unwrap_or_else(|| "Untitled".into());
        let mut r = base(src, link.clone(), title, link);
        let f0 = formats.first().cloned().unwrap_or_default();
        r.media = if news || f0.contains("newspaper") {
            Media::Newspaper
        } else if f0.contains("photo") || f0.contains("print") || f0.contains("drawing") || f0.contains("poster") {
            Media::Image
        } else if f0.contains("manuscript") || f0.contains("legislation") || f0.contains("archived") {
            Media::Manuscript
        } else if f0.contains("map") {
            Media::Map
        } else if f0.contains("audio") || f0.contains("sound") {
            Media::Audio
        } else if f0.contains("film") || f0.contains("video") {
            Media::Video
        } else if f0.contains("book") || f0.contains("periodical") {
            Media::Book
        } else {
            Media::Other
        };
        r.raw_type = Some(f0);
        r.date = vs(&it["date"]);
        r.year = r.date.as_deref().and_then(year_of);
        r.authors = vlist(&it["contributor"]).into_iter().take(6).collect();
        r.description = desc(vs(&it["description"]));
        r.thumbnail = vs(&it["image_url"]).map(|u| if u.starts_with("//") { format!("https:{u}") } else { u });
        r.publisher = Some("Library of Congress".into());
        if news {
            r.container = vs(&it["partof_title"]).or_else(|| vs(&it["newspaper_title"]));
        }
        out.push(r);
    }
    Ok(out)
}

// ---------- Internet Archive ----------

async fn internet_archive(net: &Net, q: &ConnQuery, limit: usize) -> Result<Vec<Record>, String> {
    let mut query = format!("({}) AND -mediatype:(collection OR account OR web)", q.text);
    if let Some((f, t)) = year_range(q) {
        query.push_str(&format!(" AND year:[{f} TO {t}]"));
    }
    let fl = ["identifier", "title", "creator", "date", "year", "mediatype", "description", "publisher", "downloads"]
        .iter()
        .map(|f| format!("&fl%5B%5D={f}"))
        .collect::<String>();
    let url = format!(
        "https://archive.org/advancedsearch.php?q={}{fl}&rows={}&page=1&output=json",
        enc(&query),
        limit.min(100)
    );
    let v = net.get_json(&url, &[], 1000, DAY).await?;
    let mut out = vec![];
    for d in v["response"]["docs"].as_array().cloned().unwrap_or_default() {
        let Some(id) = vs(&d["identifier"]) else { continue };
        let title = vs(&d["title"]).unwrap_or_else(|| id.clone());
        let mut r = base("internet_archive", id.clone(), title, format!("https://archive.org/details/{id}"));
        let mt = vs(&d["mediatype"]).unwrap_or_default();
        r.media = match mt.as_str() {
            "texts" => Media::Book,
            "movies" => Media::Video,
            "audio" | "etree" => Media::Audio,
            "image" => Media::Image,
            "data" => Media::Dataset,
            _ => Media::Other,
        };
        r.raw_type = Some(mt);
        r.date = vs(&d["date"]).map(|s| s.chars().take(10).collect());
        r.year = vs(&d["year"]).as_deref().and_then(year_of).or_else(|| r.date.as_deref().and_then(year_of));
        r.authors = vlist(&d["creator"]).into_iter().take(6).collect();
        r.publisher = vs(&d["publisher"]);
        r.description = desc(vs(&d["description"]));
        r.thumbnail = Some(format!("https://archive.org/services/img/{id}"));
        out.push(r);
    }
    Ok(out)
}

// ---------- OpenAlex ----------

async fn openalex(net: &Net, q: &ConnQuery, limit: usize) -> Result<Vec<Record>, String> {
    let mut url = format!(
        "https://api.openalex.org/works?search={}&per_page={}&select=id,doi,display_name,publication_year,publication_date,authorships,primary_location,cited_by_count,type,abstract_inverted_index,open_access",
        enc(&q.text),
        limit.min(50)
    );
    if let Some((f, t)) = year_range(q) {
        url.push_str(&format!("&filter=publication_year:{f}-{t}"));
    }
    let v = net.get_json(&url, &[], 300, DAY).await?;
    let mut out = vec![];
    for w in v["results"].as_array().cloned().unwrap_or_default() {
        let Some(id) = vs(&w["id"]) else { continue };
        let Some(title) = vs(&w["display_name"]) else { continue };
        let doi = vs(&w["doi"]).map(|d| d.trim_start_matches("https://doi.org/").to_string());
        let link = vs(&w["open_access"]["oa_url"])
            .or_else(|| doi.as_ref().map(|d| format!("https://doi.org/{d}")))
            .unwrap_or_else(|| id.clone());
        let mut r = base("openalex", id.clone(), title, link);
        r.doi = doi;
        r.year = w["publication_year"].as_i64().map(|y| y as i32);
        r.date = vs(&w["publication_date"]);
        r.authors = w["authorships"]
            .as_array()
            .map(|a| a.iter().filter_map(|x| vs(&x["author"]["display_name"])).take(8).collect())
            .unwrap_or_default();
        let src = &w["primary_location"]["source"];
        r.container = vs(&src["display_name"]);
        r.publisher = vs(&src["host_organization_name"]);
        r.citations = w["cited_by_count"].as_u64().map(|c| c as u32);
        let ty = vs(&w["type"]).unwrap_or_default();
        r.media = match ty.as_str() {
            "book" | "book-chapter" | "monograph" | "edited-book" => Media::Book,
            "dataset" => Media::Dataset,
            _ => Media::Article,
        };
        r.peer_reviewed = vs(&src["type"]).as_deref() == Some("journal") && ty == "article";
        r.raw_type = Some(ty);
        r.description = desc(abstract_from_index(&w["abstract_inverted_index"]));
        out.push(r);
    }
    Ok(out)
}

fn abstract_from_index(v: &Value) -> Option<String> {
    let obj = v.as_object()?;
    let mut words: Vec<(u64, &str)> = vec![];
    for (word, pos) in obj {
        for p in pos.as_array()? {
            words.push((p.as_u64()?, word.as_str()));
        }
    }
    words.sort_by_key(|w| w.0);
    let s = words.into_iter().take(160).map(|w| w.1).collect::<Vec<_>>().join(" ");
    if s.is_empty() { None } else { Some(s) }
}

// ---------- Crossref ----------

async fn crossref(net: &Net, q: &ConnQuery, limit: usize) -> Result<Vec<Record>, String> {
    let mut url = format!(
        "https://api.crossref.org/works?query={}&rows={}&select=DOI,title,author,issued,container-title,publisher,type,is-referenced-by-count,URL,abstract,subtitle",
        enc(&q.text),
        limit.min(50)
    );
    if let Some((f, t)) = year_range(q) {
        url.push_str(&format!("&filter=from-pub-date:{f},until-pub-date:{t}"));
    }
    let v = net.get_json(&url, &[], 600, DAY).await?;
    let mut out = vec![];
    for it in v["message"]["items"].as_array().cloned().unwrap_or_default() {
        let Some(doi) = vs(&it["DOI"]) else { continue };
        let Some(mut title) = vs(&it["title"]) else { continue };
        if let Some(sub) = vs(&it["subtitle"]) {
            title = format!("{title}: {sub}");
        }
        let mut r = base("crossref", doi.clone(), title, format!("https://doi.org/{doi}"));
        r.doi = Some(doi);
        r.authors = it["author"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|p| match (vs(&p["given"]), vs(&p["family"]), vs(&p["name"])) {
                        (Some(g), Some(f), _) => Some(format!("{g} {f}")),
                        (None, Some(f), _) => Some(f),
                        (_, _, Some(n)) => Some(n),
                        _ => None,
                    })
                    .take(8)
                    .collect()
            })
            .unwrap_or_default();
        let parts = &it["issued"]["date-parts"][0];
        r.year = parts[0].as_i64().map(|y| y as i32);
        r.date = parts.as_array().map(|p| {
            p.iter().filter_map(|x| x.as_i64()).map(|x| format!("{x:02}")).collect::<Vec<_>>().join("-")
        }).filter(|s| !s.is_empty());
        r.container = vs(&it["container-title"]);
        r.publisher = vs(&it["publisher"]);
        r.citations = it["is-referenced-by-count"].as_u64().map(|c| c as u32);
        let ty = vs(&it["type"]).unwrap_or_default();
        r.media = match ty.as_str() {
            "book" | "monograph" | "book-chapter" | "edited-book" | "reference-book" => Media::Book,
            "dataset" => Media::Dataset,
            "reference-entry" => Media::Reference,
            _ => Media::Article,
        };
        r.peer_reviewed = ty == "journal-article" || ty == "proceedings-article";
        r.raw_type = Some(ty);
        r.description = desc(vs(&it["abstract"]));
        out.push(r);
    }
    Ok(out)
}

// ---------- Semantic Scholar ----------

async fn semantic_scholar(net: &Net, q: &ConnQuery, limit: usize) -> Result<Vec<Record>, String> {
    let mut url = format!(
        "https://api.semanticscholar.org/graph/v1/paper/search?query={}&limit={}&fields=title,year,authors,venue,citationCount,url,externalIds,abstract,publicationTypes,openAccessPdf,journal",
        enc(&q.text),
        limit.min(50)
    );
    if let Some((f, t)) = year_range(q) {
        url.push_str(&format!("&year={f}-{t}"));
    }
    let headers: Vec<(&str, String)> = env("S2_API_KEY").map(|k| vec![("x-api-key", k)]).unwrap_or_default();
    let v = net.get_json(&url, &headers, 3000, DAY).await?;
    let mut out = vec![];
    for p in v["data"].as_array().cloned().unwrap_or_default() {
        let Some(title) = vs(&p["title"]) else { continue };
        let pid = vs(&p["paperId"]).unwrap_or_else(|| title.clone());
        let doi = vs(&p["externalIds"]["DOI"]);
        let link = vs(&p["openAccessPdf"]["url"])
            .or_else(|| doi.as_ref().map(|d| format!("https://doi.org/{d}")))
            .or_else(|| vs(&p["url"]))
            .unwrap_or_default();
        let mut r = base("semantic_scholar", pid, title, link);
        r.doi = doi;
        r.year = p["year"].as_i64().map(|y| y as i32);
        r.authors = p["authors"]
            .as_array()
            .map(|a| a.iter().filter_map(|x| vs(&x["name"])).take(8).collect())
            .unwrap_or_default();
        r.container = vs(&p["journal"]["name"]).or_else(|| vs(&p["venue"]));
        r.citations = p["citationCount"].as_u64().map(|c| c as u32);
        let types = vlist(&p["publicationTypes"]);
        r.peer_reviewed = types.iter().any(|t| t == "JournalArticle" || t == "Conference");
        r.media = if types.iter().any(|t| t == "Book") { Media::Book } else { Media::Article };
        r.raw_type = types.first().cloned();
        r.description = desc(vs(&p["abstract"]));
        out.push(r);
    }
    Ok(out)
}

// ---------- DOAJ ----------

async fn doaj(net: &Net, q: &ConnQuery, limit: usize) -> Result<Vec<Record>, String> {
    let url = format!("https://doaj.org/api/search/articles/{}?pageSize={}", enc(&q.text), limit.min(50));
    let v = net.get_json(&url, &[], 800, DAY).await?;
    let mut out = vec![];
    for it in v["results"].as_array().cloned().unwrap_or_default() {
        let b = &it["bibjson"];
        let Some(title) = vs(&b["title"]) else { continue };
        let doi = b["identifier"]
            .as_array()
            .and_then(|a| a.iter().find(|i| vs(&i["type"]).map(|t| t.eq_ignore_ascii_case("doi")).unwrap_or(false)))
            .and_then(|i| vs(&i["id"]));
        let link = b["link"]
            .as_array()
            .and_then(|a| a.iter().find_map(|l| vs(&l["url"])))
            .or_else(|| doi.as_ref().map(|d| format!("https://doi.org/{d}")))
            .unwrap_or_default();
        let id = vs(&it["id"]).unwrap_or_else(|| title.clone());
        let mut r = base("doaj", id, title, link);
        r.doi = doi;
        r.year = vs(&b["year"]).as_deref().and_then(year_of);
        r.authors = b["author"]
            .as_array()
            .map(|a| a.iter().filter_map(|x| vs(&x["name"])).take(8).collect())
            .unwrap_or_default();
        r.container = vs(&b["journal"]["title"]);
        r.publisher = vs(&b["journal"]["publisher"]);
        r.media = Media::Article;
        r.peer_reviewed = true;
        r.description = desc(vs(&b["abstract"]));
        out.push(r);
    }
    Ok(out)
}

// ---------- arXiv (Atom XML) ----------

fn tag<'a>(s: &'a str, t: &str) -> Option<&'a str> {
    let open = format!("<{t}");
    let i = s.find(&open)?;
    let after = &s[i..];
    let gt = after.find('>')?;
    let rest = &after[gt + 1..];
    let close = format!("</{t}>");
    let j = rest.find(&close)?;
    Some(&rest[..j])
}

async fn arxiv(net: &Net, q: &ConnQuery, limit: usize) -> Result<Vec<Record>, String> {
    let sq = q
        .tokens
        .iter()
        .take(8)
        .map(|t| format!("all:{}", enc(t)))
        .collect::<Vec<_>>()
        .join("+AND+");
    if sq.is_empty() {
        return Ok(vec![]);
    }
    let url = format!("https://export.arxiv.org/api/query?search_query={sq}&max_results={}", limit.min(50));
    let body = net.get_text(&url, &[], 3100, DAY).await?;
    let mut out = vec![];
    for chunk in body.split("<entry>").skip(1) {
        let Some(id) = tag(chunk, "id").map(str::trim) else { continue };
        let title = tag(chunk, "title").map(clean).unwrap_or_default();
        let mut r = base("arxiv", id.to_string(), title, id.to_string());
        r.date = tag(chunk, "published").map(|d| d.chars().take(10).collect());
        r.year = r.date.as_deref().and_then(year_of);
        r.authors = chunk.split("<author>").skip(1).filter_map(|a| tag(a, "name")).map(clean).take(8).collect();
        r.description = desc(tag(chunk, "summary").map(String::from));
        r.doi = tag(chunk, "arxiv:doi").map(|d| d.trim().to_string());
        r.container = Some("arXiv preprint".into());
        r.publisher = Some("arXiv".into());
        r.media = Media::Article;
        r.raw_type = Some("preprint".into());
        out.push(r);
    }
    Ok(out)
}

// ---------- Google Books ----------

async fn google_books(net: &Net, q: &ConnQuery, limit: usize) -> Result<Vec<Record>, String> {
    let mut url = format!(
        "https://www.googleapis.com/books/v1/volumes?q={}&maxResults={}&printType=all",
        enc(&q.text),
        limit.min(40)
    );
    if let Some(k) = env("GOOGLE_BOOKS_KEY") {
        url.push_str(&format!("&key={k}"));
    }
    let v = net.get_json(&url, &[], 1000, DAY).await?;
    let mut out = vec![];
    for it in v["items"].as_array().cloned().unwrap_or_default() {
        let vi = &it["volumeInfo"];
        let Some(mut title) = vs(&vi["title"]) else { continue };
        if let Some(sub) = vs(&vi["subtitle"]) {
            title = format!("{title}: {sub}");
        }
        let id = vs(&it["id"]).unwrap_or_else(|| title.clone());
        let link = vs(&vi["infoLink"]).or_else(|| vs(&vi["canonicalVolumeLink"])).unwrap_or_default();
        let mut r = base("google_books", id, title, link);
        r.authors = vlist(&vi["authors"]).into_iter().take(8).collect();
        r.publisher = vs(&vi["publisher"]);
        r.date = vs(&vi["publishedDate"]);
        r.year = r.date.as_deref().and_then(year_of);
        r.description = desc(vs(&vi["description"]));
        r.thumbnail = vs(&vi["imageLinks"]["thumbnail"]).map(|u| u.replace("http://", "https://"));
        let pt = vs(&vi["printType"]).unwrap_or_default();
        r.media = if pt == "MAGAZINE" { Media::Article } else { Media::Book };
        r.raw_type = Some(pt.to_lowercase());
        out.push(r);
    }
    Ok(out)
}

// ---------- Open Library ----------

async fn openlibrary(net: &Net, q: &ConnQuery, limit: usize) -> Result<Vec<Record>, String> {
    let url = format!(
        "https://openlibrary.org/search.json?q={}&limit={}&fields=key,title,subtitle,author_name,first_publish_year,publisher,cover_i,first_sentence",
        enc(&q.text),
        limit.min(50)
    );
    let v = net.get_json(&url, &[], 1000, DAY).await?;
    let mut out = vec![];
    for d in v["docs"].as_array().cloned().unwrap_or_default() {
        let Some(key) = vs(&d["key"]) else { continue };
        let Some(mut title) = vs(&d["title"]) else { continue };
        if let Some(sub) = vs(&d["subtitle"]) {
            title = format!("{title}: {sub}");
        }
        let mut r = base("openlibrary", key.clone(), title, format!("https://openlibrary.org{key}"));
        r.authors = vlist(&d["author_name"]).into_iter().take(6).collect();
        r.year = d["first_publish_year"].as_i64().map(|y| y as i32);
        r.publisher = vs(&d["publisher"]);
        r.description = desc(vs(&d["first_sentence"]));
        r.thumbnail = d["cover_i"].as_i64().map(|c| format!("https://covers.openlibrary.org/b/id/{c}-M.jpg"));
        r.media = Media::Book;
        out.push(r);
    }
    Ok(out)
}

// ---------- Europeana ----------

async fn europeana(net: &Net, q: &ConnQuery, limit: usize) -> Result<Vec<Record>, String> {
    let key = env("EUROPEANA_KEY").unwrap_or_else(|| "api2demo".into());
    let mut url = format!(
        "https://api.europeana.eu/record/v2/search.json?wskey={key}&query={}&rows={}&profile=standard",
        enc(&q.text),
        limit.min(50)
    );
    if let Some((f, t)) = year_range(q) {
        url.push_str(&format!("&qf={}", enc(&format!("YEAR:[{f} TO {t}]"))));
    }
    let v = net.get_json(&url, &[], 800, DAY).await?;
    if v["success"].as_bool() == Some(false) {
        return Err(vs(&v["error"]).unwrap_or_else(|| "Europeana refused the request".into()));
    }
    let mut out = vec![];
    for it in v["items"].as_array().cloned().unwrap_or_default() {
        let Some(title) = vs(&it["title"]) else { continue };
        let id = vs(&it["id"]).unwrap_or_else(|| title.clone());
        let link = vs(&it["guid"]).map(|g| g.split('?').next().unwrap_or(&g).to_string()).unwrap_or_default();
        let mut r = base("europeana", id, title, link);
        r.year = vs(&it["year"]).as_deref().and_then(year_of);
        r.date = vs(&it["year"]);
        r.authors = vlist(&it["dcCreator"]).into_iter().take(6).collect();
        r.publisher = vs(&it["dataProvider"]).or_else(|| vs(&it["provider"]));
        r.description = desc(vs(&it["dcDescription"]));
        r.thumbnail = vs(&it["edmPreview"]);
        let ty = vs(&it["type"]).unwrap_or_default();
        r.media = match ty.as_str() {
            "IMAGE" => Media::Image,
            "SOUND" => Media::Audio,
            "VIDEO" => Media::Video,
            "TEXT" => Media::Manuscript,
            _ => Media::Other,
        };
        r.raw_type = Some(ty.to_lowercase());
        out.push(r);
    }
    Ok(out)
}

// ---------- Smithsonian ----------

async fn smithsonian(net: &Net, q: &ConnQuery, limit: usize) -> Result<Vec<Record>, String> {
    let key = env("SMITHSONIAN_KEY").unwrap_or_else(|| "DEMO_KEY".into());
    let url = format!(
        "https://api.si.edu/openaccess/api/v1.0/search?q={}&rows={}&api_key={key}",
        enc(&q.text),
        limit.min(50)
    );
    let v = net.get_json(&url, &[], 2000, 3 * DAY).await?;
    let mut out = vec![];
    for it in v["response"]["rows"].as_array().cloned().unwrap_or_default() {
        let c = &it["content"];
        let dnr = &c["descriptiveNonRepeating"];
        let Some(title) = vs(&it["title"]).or_else(|| vs(&dnr["title"]["content"])) else { continue };
        let id = vs(&it["id"]).unwrap_or_else(|| title.clone());
        let link = vs(&dnr["record_link"]).or_else(|| vs(&dnr["guid"])).unwrap_or_default();
        let mut r = base("smithsonian", id, title, link);
        let dates = vlist(&c["indexedStructured"]["date"]);
        r.date = dates.first().cloned();
        r.year = r.date.as_deref().and_then(year_of);
        r.authors = c["freetext"]["name"]
            .as_array()
            .map(|a| a.iter().filter_map(|x| vs(&x["content"])).take(5).collect())
            .unwrap_or_default();
        r.publisher = vs(&dnr["data_source"]).or_else(|| Some("Smithsonian Institution".into()));
        r.description = desc(
            c["freetext"]["notes"].as_array().and_then(|a| a.iter().find_map(|x| vs(&x["content"]))),
        );
        r.thumbnail = vs(&dnr["online_media"]["media"][0]["thumbnail"]);
        let ot = vlist(&c["indexedStructured"]["object_type"]).join(", ").to_lowercase();
        r.media = if ot.contains("photograph") || ot.contains("print") || ot.contains("poster") || ot.contains("painting") {
            Media::Image
        } else if ot.contains("letter") || ot.contains("manuscript") || ot.contains("document") || ot.contains("archival") {
            Media::Manuscript
        } else if ot.contains("sound") || ot.contains("audio") {
            Media::Audio
        } else if ot.contains("film") || ot.contains("video") {
            Media::Video
        } else if ot.contains("book") {
            Media::Book
        } else {
            Media::Other
        };
        r.raw_type = Some(if ot.is_empty() { "museum object".into() } else { ot });
        out.push(r);
    }
    Ok(out)
}

// ---------- Wikimedia Commons ----------

async fn commons(net: &Net, q: &ConnQuery, limit: usize) -> Result<Vec<Record>, String> {
    let url = format!(
        "https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch={}&gsrnamespace=6&gsrlimit={}&prop=imageinfo&iiprop=url%7Cextmetadata&iiurlwidth=320&format=json",
        enc(&q.text),
        limit.min(50)
    );
    let v = net.get_json(&url, &[], 500, DAY).await?;
    let mut pages: Vec<Value> = v["query"]["pages"].as_object().map(|o| o.values().cloned().collect()).unwrap_or_default();
    pages.sort_by_key(|p| p["index"].as_i64().unwrap_or(999));
    let mut out = vec![];
    for p in pages {
        let Some(t) = vs(&p["title"]) else { continue };
        let ii = &p["imageinfo"][0];
        let md = &ii["extmetadata"];
        let link = vs(&ii["descriptionurl"]).unwrap_or_default();
        let nice = vs(&md["ObjectName"]["value"]).map(|s| clean(&s)).unwrap_or_else(|| {
            t.trim_start_matches("File:").rsplit_once('.').map(|x| x.0.to_string()).unwrap_or(t.clone())
        });
        let mut r = base("commons", t.clone(), nice, link);
        r.date = vs(&md["DateTimeOriginal"]["value"]).map(|s| clean(&s));
        r.year = r.date.as_deref().and_then(year_of);
        r.authors = vs(&md["Artist"]["value"]).map(|s| clean(&s)).into_iter().filter(|s| s.len() < 120).collect();
        r.publisher = vs(&md["Credit"]["value"]).map(|s| trunc(&clean(&s), 140)).or_else(|| Some("Wikimedia Commons".into()));
        r.description = desc(vs(&md["ImageDescription"]["value"]));
        r.thumbnail = vs(&ii["thumburl"]);
        let lower = t.to_lowercase();
        r.media = if lower.ends_with(".ogg") || lower.ends_with(".mp3") || lower.ends_with(".wav") || lower.ends_with(".flac") {
            Media::Audio
        } else if lower.ends_with(".webm") || lower.ends_with(".ogv") {
            Media::Video
        } else if lower.ends_with(".pdf") || lower.ends_with(".djvu") {
            Media::Manuscript
        } else {
            Media::Image
        };
        r.raw_type = Some("media file".into());
        out.push(r);
    }
    Ok(out)
}

// ---------- Wikipedia ----------

async fn wikipedia(net: &Net, q: &ConnQuery, limit: usize) -> Result<Vec<Record>, String> {
    let url = format!(
        "https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch={}&srlimit={}&srprop=snippet%7Ctimestamp&format=json",
        enc(&q.text),
        limit.min(20)
    );
    let v = net.get_json(&url, &[], 400, DAY).await?;
    let mut out = vec![];
    for s in v["query"]["search"].as_array().cloned().unwrap_or_default() {
        let Some(t) = vs(&s["title"]) else { continue };
        let link = format!("https://en.wikipedia.org/wiki/{}", enc(&t.replace(' ', "_")));
        let mut r = base("wikipedia", t.clone(), t, link);
        r.publisher = Some("Wikipedia".into());
        r.description = desc(vs(&s["snippet"]));
        r.media = Media::Reference;
        r.raw_type = Some("encyclopedia article".into());
        out.push(r);
    }
    Ok(out)
}

// ---------- DPLA (key) ----------

async fn dpla(net: &Net, q: &ConnQuery, limit: usize) -> Result<Vec<Record>, String> {
    let key = env("DPLA_KEY").ok_or("needs DPLA_KEY")?;
    let mut url = format!("https://api.dp.la/v2/items?q={}&page_size={}&api_key={key}", enc(&q.text), limit.min(100));
    if let Some((f, t)) = year_range(q) {
        url.push_str(&format!("&sourceResource.date.after={f}&sourceResource.date.before={t}"));
    }
    let v = net.get_json(&url, &[], 800, DAY).await?;
    let mut out = vec![];
    for d in v["docs"].as_array().cloned().unwrap_or_default() {
        let sr = &d["sourceResource"];
        let Some(title) = vs(&sr["title"]) else { continue };
        let id = vs(&d["id"]).unwrap_or_else(|| title.clone());
        let mut r = base("dpla", id, title, vs(&d["isShownAt"]).unwrap_or_default());
        r.date = vs(&sr["date"]["displayDate"]).or_else(|| vs(&sr["date"][0]["displayDate"]));
        r.year = r.date.as_deref().and_then(year_of);
        r.authors = vlist(&sr["creator"]).into_iter().take(6).collect();
        r.publisher = vs(&d["dataProvider"]["name"]).or_else(|| vs(&d["dataProvider"])).or_else(|| vs(&d["provider"]["name"]));
        r.description = desc(vs(&sr["description"]));
        r.thumbnail = vs(&d["object"]);
        let ty = vs(&sr["type"]).unwrap_or_default().to_lowercase();
        r.media = match ty.as_str() {
            "image" => Media::Image,
            "sound" => Media::Audio,
            "moving image" => Media::Video,
            "text" => Media::Manuscript,
            _ => Media::Other,
        };
        r.raw_type = Some(ty);
        out.push(r);
    }
    Ok(out)
}

// ---------- Web: Brave (key) ----------

async fn brave(net: &Net, q: &ConnQuery, limit: usize) -> Result<Vec<Record>, String> {
    let key = env("BRAVE_API_KEY").ok_or("needs BRAVE_API_KEY")?;
    let url = format!("https://api.search.brave.com/res/v1/web/search?q={}&count={}", enc(&q.text), limit.min(20));
    let v = net.get_json(&url, &[("X-Subscription-Token", key), ("Accept", "application/json".into())], 1100, DAY).await?;
    let mut out = vec![];
    for it in v["web"]["results"].as_array().cloned().unwrap_or_default() {
        let Some(link) = vs(&it["url"]) else { continue };
        let mut r = base("brave", link.clone(), vs(&it["title"]).unwrap_or_default(), link);
        r.description = desc(vs(&it["description"]));
        r.publisher = vs(&it["profile"]["name"]).or_else(|| vs(&it["meta_url"]["hostname"]));
        r.date = vs(&it["page_age"]).map(|s| s.chars().take(10).collect());
        r.year = r.date.as_deref().and_then(year_of);
        r.media = Media::Web;
        out.push(r);
    }
    Ok(out)
}

// ---------- Web: SearXNG (self-hosted) ----------

async fn searxng(net: &Net, q: &ConnQuery, limit: usize) -> Result<Vec<Record>, String> {
    let root = env("SEARXNG_URL").ok_or("needs SEARXNG_URL")?;
    let url = format!("{}/search?q={}&format=json", root.trim_end_matches('/'), enc(&q.text));
    let v = net.get_json(&url, &[], 1500, DAY).await?;
    let mut out = vec![];
    for it in v["results"].as_array().cloned().unwrap_or_default().into_iter().take(limit) {
        let Some(link) = vs(&it["url"]) else { continue };
        let mut r = base("searxng", link.clone(), vs(&it["title"]).unwrap_or_default(), link);
        r.description = desc(vs(&it["content"]));
        r.date = vs(&it["publishedDate"]).map(|s| s.chars().take(10).collect());
        r.year = r.date.as_deref().and_then(year_of);
        r.media = Media::Web;
        r.raw_type = vlist(&it["engines"]).first().cloned();
        out.push(r);
    }
    Ok(out)
}
