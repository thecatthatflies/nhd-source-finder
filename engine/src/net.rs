//! Polite HTTP layer: per-host pacing, 429 cooldowns and a SQLite response cache.
//! Every outbound request goes through here so the engine never hammers a site.

use rusqlite::{params, Connection};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const USER_AGENT: &str = "NHDSourceEngine/0.1 (student research tool; low volume)";

pub struct Net {
    pub client: reqwest::Client,
    hosts: Mutex<HashMap<String, HostState>>,
    cache: Mutex<Connection>,
}

struct HostState {
    next_ok: Instant,
    cooldown_until: Option<Instant>,
    /// Rate limits hit in a row. Drives the exponential backoff, resets on a success.
    strikes: u32,
}

/// How long to stay away after a rate limit. A `retry-after` from the site wins,
/// otherwise 10s, 20s, 40s... doubling per strike up to 15 minutes, plus a little
/// jitter so several hosts don't all come back at the same moment.
pub fn backoff_secs(retry_after: Option<u64>, strikes: u32, jitter: u64) -> u64 {
    let base = match retry_after {
        Some(s) => s,
        None => 10u64.saturating_mul(1u64 << strikes.saturating_sub(1).min(7)),
    };
    base.clamp(5, 900) + jitter % 5
}

fn now_secs() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

impl Net {
    pub fn new(cache_path: &str) -> Self {
        let conn = Connection::open(cache_path).expect("open cache db");
        conn.execute_batch(
            "PRAGMA journal_mode=WAL;
             CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, body TEXT NOT NULL, ts INTEGER NOT NULL);",
        )
        .expect("init cache");
        let client = reqwest::Client::builder()
            .user_agent(USER_AGENT)
            .timeout(Duration::from_secs(14))
            .connect_timeout(Duration::from_secs(6))
            .redirect(reqwest::redirect::Policy::limited(8))
            .build()
            .expect("http client");
        Net { client, hosts: Mutex::new(HashMap::new()), cache: Mutex::new(conn) }
    }

    fn cache_get(&self, key: &str, ttl_secs: i64) -> Option<String> {
        let c = self.cache.lock().ok()?;
        c.query_row("SELECT body, ts FROM cache WHERE key = ?1", params![key], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
        })
        .ok()
        .filter(|(_, ts)| now_secs() - ts < ttl_secs)
        .map(|(b, _)| b)
    }

    fn cache_put(&self, key: &str, body: &str) {
        if let Ok(c) = self.cache.lock() {
            let _ = c.execute(
                "INSERT OR REPLACE INTO cache (key, body, ts) VALUES (?1, ?2, ?3)",
                params![key, body, now_secs()],
            );
        }
    }

    pub fn cache_stats(&self) -> (i64, i64) {
        let c = self.cache.lock().unwrap();
        let n = c.query_row("SELECT COUNT(*) FROM cache", [], |r| r.get(0)).unwrap_or(0);
        let fresh = c
            .query_row("SELECT COUNT(*) FROM cache WHERE ts > ?1", params![now_secs() - 86400], |r| r.get(0))
            .unwrap_or(0);
        (n, fresh)
    }

    /// Reserve a request slot for a host. Waits for the host's pacing interval,
    /// refuses while the host is cooling down after a rate-limit response.
    pub async fn throttle(&self, url: &str, min_interval_ms: u64) -> Result<String, String> {
        let host = reqwest::Url::parse(url)
            .map_err(|e| format!("bad url: {e}"))?
            .host_str()
            .unwrap_or("")
            .to_string();
        let wait = {
            let mut h = self.hosts.lock().unwrap();
            let now = Instant::now();
            let st = h.entry(host.clone()).or_insert(HostState { next_ok: now, cooldown_until: None, strikes: 0 });
            if let Some(c) = st.cooldown_until {
                if c > now {
                    return Err(format!("cooling down after a rate limit ({}s left)", (c - now).as_secs()));
                }
                st.cooldown_until = None;
            }
            let start = st.next_ok.max(now);
            st.next_ok = start + Duration::from_millis(min_interval_ms);
            start - now
        };
        if wait > Duration::from_secs(10) {
            return Err("too many queued requests for this site, skipped to stay polite".into());
        }
        tokio::time::sleep(wait).await;
        Ok(host)
    }

    /// Record a rate limit and return how many seconds we are backing off.
    fn cool_down(&self, host: &str, retry_after: Option<u64>) -> u64 {
        let jitter = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.subsec_nanos() as u64).unwrap_or(0);
        let mut secs = 0;
        if let Ok(mut h) = self.hosts.lock() {
            if let Some(st) = h.get_mut(host) {
                st.strikes = st.strikes.saturating_add(1);
                secs = backoff_secs(retry_after, st.strikes, jitter);
                st.cooldown_until = Some(Instant::now() + Duration::from_secs(secs));
            }
        }
        secs
    }

    fn calm(&self, host: &str) {
        if let Ok(mut h) = self.hosts.lock() {
            if let Some(st) = h.get_mut(host) {
                st.strikes = 0;
            }
        }
    }

    /// GET a URL as text, using the cache when fresh.
    pub async fn get_text(
        &self,
        url: &str,
        headers: &[(&str, String)],
        min_interval_ms: u64,
        ttl_secs: i64,
    ) -> Result<String, String> {
        if let Some(b) = self.cache_get(url, ttl_secs) {
            return Ok(b);
        }
        let host = self.throttle(url, min_interval_ms).await?;
        // The Library of Congress API is slow (often 20-35s), so it gets a longer leash.
        let slow = host.ends_with("loc.gov");
        let timeout = Duration::from_secs(if slow { 50 } else { 14 });
        let mut attempt = 0;
        let resp = loop {
            let mut req = self.client.get(url).timeout(timeout);
            for (k, v) in headers {
                req = req.header(*k, v);
            }
            let resp = req.send().await.map_err(short_err)?;
            let st = resp.status().as_u16();
            // One retry on gateway / CDN hiccups (502, 504, 520-526).
            if attempt == 0 && (st == 502 || st == 504 || (520..=526).contains(&st)) {
                attempt += 1;
                tokio::time::sleep(Duration::from_millis(1500)).await;
                continue;
            }
            break resp;
        };
        let status = resp.status().as_u16();
        if status == 429 || status == 503 {
            let retry = resp
                .headers()
                .get("retry-after")
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.parse::<u64>().ok());
            let retry = self.cool_down(&host, retry);
            return Err(format!("rate limited by the site (HTTP {status}), backing off {retry}s"));
        }
        if !(200..300).contains(&status) {
            return Err(format!("HTTP {status}"));
        }
        self.calm(&host);
        let body = resp.text().await.map_err(short_err)?;
        self.cache_put(url, &body);
        Ok(body)
    }

    pub async fn get_json(
        &self,
        url: &str,
        headers: &[(&str, String)],
        min_interval_ms: u64,
        ttl_secs: i64,
    ) -> Result<serde_json::Value, String> {
        let t = self.get_text(url, headers, min_interval_ms, ttl_secs).await?;
        serde_json::from_str(&t).map_err(|e| format!("bad JSON from source: {e}"))
    }
}

pub fn short_err(e: reqwest::Error) -> String {
    if e.is_timeout() {
        "timed out".into()
    } else if e.is_connect() {
        "could not connect".into()
    } else {
        let s = e.to_string();
        s.chars().take(160).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::backoff_secs;

    #[test]
    fn backoff_doubles_each_strike_and_is_capped() {
        assert_eq!(backoff_secs(None, 1, 0), 10);
        assert_eq!(backoff_secs(None, 2, 0), 20);
        assert_eq!(backoff_secs(None, 3, 0), 40);
        assert_eq!(backoff_secs(None, 30, 0), 900);
    }

    #[test]
    fn the_sites_own_retry_after_wins_over_the_schedule() {
        assert_eq!(backoff_secs(Some(60), 5, 0), 60);
        assert_eq!(backoff_secs(Some(1), 1, 0), 5);
        assert_eq!(backoff_secs(Some(99999), 1, 0), 900);
    }
}
