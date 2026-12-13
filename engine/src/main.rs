mod budget;
mod cite;
mod connectors;
mod guard;
mod model;
mod net;
mod rank;

use axum::{
    extract::{Query, Request, State},
    http::StatusCode,
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use chrono::Datelike;
use futures::future::join_all;
use model::*;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// Longest link `/verify` will look at.
const MAX_URL_LEN: usize = 2048;
/// Longest search text, phrase or exclusion list the engine will use.
const MAX_QUERY_LEN: usize = 300;

struct App {
    net: net::Net,
    started: Instant,
}

#[tokio::main]
async fn main() {
    let port: u16 = connectors::env("PORT").and_then(|p| p.parse().ok()).unwrap_or(8787);
    let cache = connectors::env("CACHE_PATH").unwrap_or_else(|| "nhd-cache.sqlite".into());
    // Loopback unless told otherwise, so a fresh install is never open to the network by accident.
    let bind = connectors::env("BIND").unwrap_or_else(|| "127.0.0.1".into());
    let app = Arc::new(App { net: net::Net::new(&cache), started: Instant::now() });
    let mut router = Router::new()
        .route("/", get(index))
        .route("/health", get(health))
        .route("/sources", get(sources))
        .route("/search", get(search))
        .route("/verify", get(verify))
        .route("/suggest", get(suggest))
        .with_state(app);
    // Added before the secret check, so callers without the secret are turned away first
    // and never use up the budget.
    router = router.layer(middleware::from_fn_with_state(Arc::new(budget::Budgets::from_env()), enforce_budget));
    match connectors::env("ORIGIN_SECRET") {
        Some(secret) => {
            println!("ORIGIN_SECRET is set: requests need a matching x-origin-secret header");
            router = router.layer(middleware::from_fn_with_state(Arc::new(secret), require_secret));
        }
        None => println!("ORIGIN_SECRET is not set: anyone who can reach this port can use the engine"),
    }
    let addr = format!("{bind}:{port}");
    let listener = tokio::net::TcpListener::bind(&addr).await.expect("bind");
    println!("nhd-engine listening on http://{addr}");
    axum::serve(listener, router).await.unwrap();
}

/// Caps the total work the engine does per minute, whoever is asking.
async fn enforce_budget(State(b): State<Arc<budget::Budgets>>, req: Request, next: Next) -> Response {
    if b.allow(budget::classify(req.uri().path())) {
        next.run(req).await
    } else {
        let mut res = (StatusCode::TOO_MANY_REQUESTS, "busy").into_response();
        res.headers_mut().insert("retry-after", "20".parse().unwrap());
        res
    }
}

/// Only let through requests that carry the shared secret. Used when the engine sits
/// behind the website's proxy, so nobody can skip the proxy's checks by calling it directly.
async fn require_secret(State(secret): State<Arc<String>>, req: Request, next: Next) -> Response {
    let ok = req
        .headers()
        .get("x-origin-secret")
        .and_then(|v| v.to_str().ok())
        .map(|v| constant_time_eq(v.as_bytes(), secret.as_bytes()))
        .unwrap_or(false);
    if ok {
        next.run(req).await
    } else {
        (StatusCode::NOT_FOUND, "not found").into_response()
    }
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

#[cfg(test)]
mod tests {
    use super::{clip, constant_time_eq};

    #[test]
    fn clip_counts_characters_not_bytes() {
        assert_eq!(clip("héllo wörld", 5), "héllo");
        assert_eq!(clip("short", 50), "short");
        assert_eq!(clip("", 3), "");
    }

    #[test]
    fn secret_comparison() {
        assert!(constant_time_eq(b"abc123", b"abc123"));
        assert!(!constant_time_eq(b"abc123", b"abc124"));
        assert!(!constant_time_eq(b"abc", b"abc123"));
        assert!(!constant_time_eq(b"", b"x"));
    }
}

async fn index() -> &'static str {
    "nhd-engine is running. Endpoints: /search?q=..., /sources, /verify?url=..., /suggest?q=..., /health"
}

async fn health(State(app): State<Arc<App>>) -> Json<Value> {
    let (n, fresh) = app.net.cache_stats();
    Json(json!({ "ok": true, "uptime_s": app.started.elapsed().as_secs(), "cache_entries": n, "cache_fresh_24h": fresh }))
}

async fn sources() -> Json<Value> {
    let list: Vec<Value> = connectors::CONNECTORS
        .iter()
        .map(|c| {
            json!({
                "id": c.id, "name": c.name, "kind": c.kind,
                "enabled": connectors::enabled(c),
                "needs": if connectors::enabled(c) { Value::Null } else { json!(c.env_key) }
            })
        })
        .collect();
    Json(json!({ "sources": list }))
}

fn csv(s: &Option<String>) -> Vec<String> {
    s.as_deref()
        .unwrap_or("")
        .split(',')
        .map(|x| x.trim().to_lowercase())
        .filter(|x| !x.is_empty())
        .collect()
}

/// Keep user-supplied text to a sensible length (counted in characters, so it never cuts a letter in half).
fn clip(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}

async fn search(State(app): State<Arc<App>>, Query(mut p): Query<SearchParams>) -> Json<SearchResponse> {
    let t0 = Instant::now();
    p.q = clip(&p.q, MAX_QUERY_LEN);
    p.phrase = p.phrase.map(|s| clip(&s, MAX_QUERY_LEN));
    p.exclude = p.exclude.map(|s| clip(&s, MAX_QUERY_LEN));
    p.sources = p.sources.map(|s| clip(&s, 200));
    p.media = p.media.map(|s| clip(&s, 200));
    let year_now = chrono::Local::now().year();
    let phrase = p.phrase.clone().filter(|s| !s.trim().is_empty());
    let mut text = p.q.trim().to_string();
    if let Some(ph) = &phrase {
        text = format!("{text} \"{}\"", ph.trim()).trim().to_string();
    }
    let cq = ConnQuery { text: text.clone(), tokens: rank::tokenize(&text), from: p.from, to: p.to };
    let wanted = csv(&p.sources);
    let selected: Vec<&connectors::ConnectorInfo> = connectors::CONNECTORS
        .iter()
        .filter(|c| connectors::enabled(c))
        .filter(|c| wanted.is_empty() || wanted.iter().any(|w| w == c.id))
        .collect();
    let per = p.per_source.unwrap_or(20).clamp(1, 50);
    let fast = p.fast.unwrap_or(false);
    let skipped_slow: Vec<String> = if fast {
        selected.iter().filter(|c| connectors::SLOW.contains(&c.id)).map(|c| c.id.to_string()).collect()
    } else {
        vec![]
    };
    let selected: Vec<&connectors::ConnectorInfo> =
        selected.into_iter().filter(|c| !(fast && connectors::SLOW.contains(&c.id))).collect();

    let mut statuses = vec![];
    let mut all: Vec<Record> = vec![];
    if !text.is_empty() {
        let futs = selected.iter().map(|c| {
            let app = app.clone();
            let cq = cq.clone();
            async move {
                let s = Instant::now();
                let r = tokio::time::timeout(Duration::from_secs(if connectors::SLOW.contains(&c.id) { 55 } else { 20 }), connectors::run(c.id, &app.net, &cq, per)).await;
                let r = match r {
                    Ok(x) => x,
                    Err(_) => Err("timed out".to_string()),
                };
                (*c, r, s.elapsed().as_millis())
            }
        });
        for (c, r, ms) in join_all(futs).await {
            match r {
                Ok(mut recs) => {
                    for (i, rec) in recs.iter_mut().enumerate() {
                        rec.src_ranks = vec![i + 1];
                    }
                    statuses.push(SourceStatus { id: c.id.into(), name: c.name.into(), ok: true, count: recs.len(), ms, error: None });
                    all.extend(recs.into_iter().filter(|r| !r.url.is_empty() && !r.title.is_empty()));
                }
                Err(e) => statuses.push(SourceStatus { id: c.id.into(), name: c.name.into(), ok: false, count: 0, ms, error: Some(e) }),
            }
        }
    }
    let total_raw = all.len();
    let mut recs = rank::merge(all);
    let total_unique = recs.len();
    rank::relevance(&mut recs, &p.q, phrase.as_deref());

    let event = match (p.event_from, p.event_to) {
        (Some(a), Some(b)) => Some((a.min(b), a.max(b))),
        (Some(a), None) => Some((a, a)),
        (None, Some(b)) => Some((b, b)),
        _ => None,
    };
    let window = p.window.unwrap_or(10).clamp(0, 100);
    for r in recs.iter_mut() {
        r.trust = rank::trust(r, year_now);
        r.kind = rank::classify(r, event, window);
    }

    // Filters
    let excl = rank::tokenize(p.exclude.as_deref().unwrap_or(""));
    let medias: Vec<Media> = csv(&p.media).iter().filter_map(|m| Media::parse(m)).collect();
    let kind = p.kind.clone().unwrap_or_else(|| "any".into()).to_lowercase();
    let min_trust = p.min_trust.unwrap_or(0);
    let include_undated = p.include_undated.unwrap_or(true);
    recs.retain(|r| {
        if !excl.is_empty() {
            let t = rank::tokenize(&format!("{} {}", r.title, r.description.clone().unwrap_or_default()));
            if excl.iter().any(|e| t.contains(e)) {
                return false;
            }
        }
        match r.year {
            Some(y) => {
                if p.from.map(|f| y < f).unwrap_or(false) || p.to.map(|t| y > t).unwrap_or(false) {
                    return false;
                }
            }
            None => {
                if !include_undated {
                    return false;
                }
            }
        }
        if !medias.is_empty() && !medias.contains(&r.media) {
            return false;
        }
        let ok_kind = match kind.as_str() {
            "primary" => r.kind.label == "primary" || r.kind.label == "likely_primary",
            "strict_primary" => r.kind.label == "primary",
            "secondary" => r.kind.label == "secondary",
            "tertiary" => r.kind.label == "tertiary",
            _ => true,
        };
        ok_kind && r.trust.score >= min_trust
    });

    // Best score: relevance + trust, with an NHD lean toward primary sources.
    let prefer_primary = p.prefer_primary.unwrap_or(true);
    for r in recs.iter_mut() {
        let kind_bonus = if !prefer_primary {
            0.0
        } else {
            match r.kind.label.as_str() {
                "primary" => 9.0,
                "likely_primary" => 5.0,
                "tertiary" => -12.0,
                _ => 0.0,
            }
        };
        r.score = ((0.56 * r.relevance + 0.44 * r.trust.score as f64 + kind_bonus) * 10.0).round() / 10.0;
        r.cite = cite::cite(r);
    }
    let sort = p.sort.clone().unwrap_or_else(|| "best".into());
    match sort.as_str() {
        "relevance" => recs.sort_by(|a, b| b.relevance.total_cmp(&a.relevance)),
        "trust" => recs.sort_by(|a, b| b.trust.score.cmp(&a.trust.score).then(b.relevance.total_cmp(&a.relevance))),
        "oldest" => recs.sort_by_key(|r| r.year.unwrap_or(i32::MAX)),
        "newest" => recs.sort_by_key(|r| -(r.year.unwrap_or(i32::MIN + 1))),
        "cited" => recs.sort_by_key(|r| std::cmp::Reverse(r.citations.unwrap_or(0))),
        _ => {
            recs.sort_by(|a, b| b.score.total_cmp(&a.score));
            diversify(&mut recs);
        }
    }
    let limit = p.limit.unwrap_or(200).clamp(1, 1000);
    recs.truncate(limit);
    statuses.sort_by(|a, b| b.count.cmp(&a.count));

    Json(SearchResponse {
        query: text.clone(),
        took_ms: t0.elapsed().as_millis(),
        total_raw,
        total_unique,
        returned: recs.len(),
        sources: statuses,
        launch: launch_links(&text, p.from, p.to),
        tips: tips(&p, event.is_some()),
        skipped_slow,
        results: recs,
    })
}

/// Greedy re-rank so one database can't flood the top: each repeat from the same
/// source costs a little, which mixes archives, books, articles and media together.
fn diversify(recs: &mut Vec<Record>) {
    let mut pool: Vec<Record> = std::mem::take(recs);
    let mut used: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    while !pool.is_empty() {
        let mut best = 0;
        let mut best_v = f64::MIN;
        for (i, r) in pool.iter().enumerate().take(60) {
            let n = *used.get(&r.source).unwrap_or(&0) as f64;
            let v = r.score - 2.2 * n;
            if v > best_v {
                best_v = v;
                best = i;
            }
        }
        let r = pool.remove(best);
        *used.entry(r.source.clone()).or_insert(0) += 1;
        recs.push(r);
    }
}

fn tips(p: &SearchParams, has_event: bool) -> Vec<String> {
    let mut t = vec![];
    if !has_event {
        t.push("Set the event years so the engine can tell primary sources (made at the time) from secondary ones.".into());
    }
    if p.q.split_whitespace().count() <= 1 {
        t.push("Add a second word or a name. One-word searches pull in a lot of noise.".into());
    }
    t.push("Try the words people used back then. Old newspapers often used different terms than we do now.".into());
    t
}

fn launch_links(q: &str, from: Option<i32>, to: Option<i32>) -> Vec<Launch> {
    let e = |s: &str| urlencoding::encode(s).into_owned();
    let qe = e(q);
    let f = from.map(|x| x.to_string()).unwrap_or_default();
    let t = to.map(|x| x.to_string()).unwrap_or_default();
    let l = |name: &str, url: String, note: &str| Launch { name: name.into(), url, note: note.into() };
    vec![
        l("Google Scholar", format!("https://scholar.google.com/scholar?q={qe}&as_ylo={f}&as_yhi={t}"), "Scholarly articles and books"),
        l("JSTOR", format!("https://www.jstor.org/action/doBasicSearch?Query={qe}"), "Journals (school login or free account)"),
        l("HathiTrust full text", format!("https://babel.hathitrust.org/cgi/ls?q1={qe};anyall1=phrase;lmt=ft"), "Searches inside millions of digitized books"),
        l("National Archives catalog", format!("https://catalog.archives.gov/search?q={qe}"), "U.S. government records"),
        l("Google Books (full view)", format!("https://www.google.com/search?tbm=bks&tbs=bkv:f&q={qe}"), "Old books you can read in full"),
        l("Google News Archive", format!("https://news.google.com/newspapers?q={qe}"), "Scanned historic newspapers"),
        l("Newspapers.com", format!("https://www.newspapers.com/search/?query={qe}&dr_year={f}-{t}"), "Huge newspaper archive (library access)"),
        l("Trove (Australia)", format!("https://trove.nla.gov.au/search?keyword={qe}"), "Australian newspapers and archives"),
        l("British Newspaper Archive", format!("https://www.britishnewspaperarchive.co.uk/search/results?basicsearch={qe}"), "UK newspapers"),
        l("WorldCat", format!("https://search.worldcat.org/search?q={qe}"), "Find books in libraries near you"),
        l("C-SPAN Video Library", format!("https://www.c-span.org/search/?searchtype=Videos&query={qe}"), "Speeches and hearings since 1979"),
        l("Miller Center speeches", format!("https://millercenter.org/the-presidency/presidential-speeches?search_api_fulltext={qe}"), "Presidential speeches"),
        l("Founders Online", format!("https://founders.archives.gov/?q={qe}"), "Letters of the U.S. founders"),
        l("Google (filtered)", format!("https://www.google.com/search?q={}", e(&format!("{q} (site:.edu OR site:.gov OR site:.org OR site:loc.gov OR site:si.edu)"))), "Web results from .edu, .gov and .org only"),
        l("YouTube archival footage", format!("https://www.youtube.com/results?search_query={}", e(&format!("{q} archival footage"))), "Newsreels and interviews (check the uploader)"),
    ]
}

#[derive(Deserialize)]
struct VerifyParams {
    url: String,
}

/// Check that a source link is alive, where it really goes, and whether the Wayback Machine has it.
async fn verify(State(app): State<Arc<App>>, Query(v): Query<VerifyParams>) -> Json<Value> {
    let url = v.url.trim().to_string();
    if url.len() > MAX_URL_LEN {
        return Json(json!({ "ok": false, "error": "That link is too long to check." }));
    }
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Json(json!({ "ok": false, "error": "Only web links starting with http or https can be checked." }));
    }
    let mut out = json!({ "url": url });
    match app.net.throttle(&url, 1000).await {
        Err(e) => {
            out["live"] = json!(null);
            out["error"] = json!(e);
        }
        Ok(_) => match guard::probe(&url, net::USER_AGENT).await {
            Ok(p) => {
                out["status"] = json!(p.status);
                out["live"] = json!((200..400).contains(&p.status));
                out["final_url"] = json!(p.final_url);
                out["redirected"] = json!(p.final_url.trim_end_matches('/') != url.trim_end_matches('/'));
                out["content_type"] = json!(p.content_type);
                out["https"] = json!(p.final_url.starts_with("https://"));
            }
            Err(e) => {
                out["live"] = json!(false);
                out["error"] = json!(e.message);
                if e.refused {
                    // We chose not to look at this link, so don't pass it on to anyone else either.
                    out["ok"] = json!(true);
                    return Json(out);
                }
            }
        },
    }
    let wb = format!("https://archive.org/wayback/available?url={}", urlencoding::encode(&url));
    if let Ok(w) = app.net.get_json(&wb, &[], 1000, 7 * 86_400).await {
        let snap = &w["archived_snapshots"]["closest"];
        out["wayback"] = json!({
            "available": snap["available"].as_bool().unwrap_or(false),
            "url": snap["url"],
            "timestamp": snap["timestamp"],
        });
    }
    out["ok"] = json!(true);
    Json(out)
}

#[derive(Deserialize)]
struct SuggestParams {
    q: String,
}

/// Related topics and search terms (from Wikipedia titles and OpenAlex keywords).
async fn suggest(State(app): State<Arc<App>>, Query(s): Query<SuggestParams>) -> Json<Value> {
    let q = urlencoding::encode(clip(s.q.trim(), MAX_QUERY_LEN).as_str()).into_owned();
    let wiki = format!("https://en.wikipedia.org/w/api.php?action=opensearch&search={q}&limit=8&format=json");
    let oa = format!("https://api.openalex.org/autocomplete/keywords?q={q}");
    let (w, o) = tokio::join!(app.net.get_json(&wiki, &[], 300, 86_400), app.net.get_json(&oa, &[], 300, 86_400));
    let mut terms: Vec<String> = vec![];
    if let Ok(w) = w {
        if let Some(a) = w[1].as_array() {
            terms.extend(a.iter().filter_map(|x| x.as_str().map(String::from)));
        }
    }
    if let Ok(o) = o {
        if let Some(a) = o["results"].as_array() {
            terms.extend(a.iter().filter_map(|x| connectors::vs(&x["display_name"])));
        }
    }
    let mut seen = std::collections::HashSet::new();
    terms.retain(|t| seen.insert(t.to_lowercase()) && t.to_lowercase() != s.q.trim().to_lowercase());
    terms.truncate(14);
    Json(json!({ "q": s.q, "suggestions": terms }))
}
