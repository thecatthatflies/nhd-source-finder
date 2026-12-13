//! Outbound safety checks.
//!
//! `/verify` fetches a link that a visitor typed in. On a public server that is a
//! classic way to poke at private networks (the router, other machines, cloud
//! metadata services). Everything here exists to make sure the engine only ever
//! talks to real, public web servers:
//!
//! * only `http` and `https`, and only the default ports
//! * no credentials inside the link
//! * the host must resolve to public addresses only
//! * the connection is pinned to the address we just checked, so a second DNS
//!   answer cannot swap in a private one
//! * redirects are followed by hand and every hop goes through the same checks

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::time::Duration;

const MAX_REDIRECTS: usize = 5;

pub fn is_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_public_v4(v4),
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => is_public_v4(v4),
            None => is_public_v6(v6),
        },
    }
}

fn is_public_v4(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    !(ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_multicast()
        || ip.is_unspecified()
        || ip.is_documentation()
        || o[0] == 0
        // carrier-grade NAT, 100.64.0.0/10
        || (o[0] == 100 && (64..=127).contains(&o[1]))
        // IETF protocol assignments, 192.0.0.0/24
        || (o[0] == 192 && o[1] == 0 && o[2] == 0)
        // benchmarking, 198.18.0.0/15
        || (o[0] == 198 && (o[1] == 18 || o[1] == 19))
        // reserved, 240.0.0.0/4
        || o[0] >= 240)
}

fn is_public_v6(ip: Ipv6Addr) -> bool {
    let s = ip.segments();
    !(ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_multicast()
        // unique local, fc00::/7
        || (s[0] & 0xfe00) == 0xfc00
        // link local, fe80::/10
        || (s[0] & 0xffc0) == 0xfe80
        // documentation, 2001:db8::/32
        || (s[0] == 0x2001 && s[1] == 0x0db8)
        // teredo, 2001::/32
        || (s[0] == 0x2001 && s[1] == 0)
        // 6to4, 2002::/16 (embeds an IPv4 address we would have to check)
        || s[0] == 0x2002
        // NAT64, 64:ff9b::/96 (same reason)
        || (s[0] == 0x0064 && s[1] == 0xff9b))
}

/// What we learned about a link without downloading it.
#[derive(Debug)]
pub struct Probe {
    pub status: u16,
    pub final_url: String,
    pub content_type: Option<String>,
}

/// Why a link could not be checked. `refused` means we chose not to look (it was unsafe or
/// malformed), as opposed to the website simply not answering.
#[derive(Debug)]
pub struct ProbeError {
    pub message: String,
    pub refused: bool,
}

impl ProbeError {
    fn refused(message: impl Into<String>) -> Self {
        ProbeError { message: message.into(), refused: true }
    }
    fn failed(message: impl Into<String>) -> Self {
        ProbeError { message: message.into(), refused: false }
    }
}

/// Look at a link the way a browser would, but only if it is safe to do so.
/// Messages are written for the person using the site, not for a developer.
pub async fn probe(raw: &str, user_agent: &str) -> Result<Probe, ProbeError> {
    let mut url = reqwest::Url::parse(raw.trim()).map_err(|_| ProbeError::refused("That doesn't look like a web address."))?;
    for _ in 0..=MAX_REDIRECTS {
        check_shape(&url)?;
        let host = url.host_str().ok_or_else(|| ProbeError::refused("That link has no website in it."))?.to_string();
        let port = url.port_or_known_default().unwrap_or(443);
        let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), port))
            .await
            .map_err(|_| ProbeError::failed("We couldn't find that website."))?
            .collect();
        if addrs.is_empty() {
            return Err(ProbeError::failed("We couldn't find that website."));
        }
        if addrs.iter().any(|a| !is_public_ip(a.ip())) {
            return Err(ProbeError::refused("That link points somewhere private, so we skipped it."));
        }
        // Pin the connection to an address we just checked.
        let client = reqwest::Client::builder()
            .user_agent(user_agent)
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(10))
            .connect_timeout(Duration::from_secs(5))
            .resolve(&host, addrs[0])
            .build()
            .map_err(|_| ProbeError::failed("Something went wrong while checking that link."))?;
        let resp = client.get(url.clone()).send().await.map_err(|e| {
            if e.is_timeout() {
                ProbeError::failed("That website took too long to answer.")
            } else {
                ProbeError::failed("We couldn't reach that website.")
            }
        })?;
        if resp.status().is_redirection() {
            if let Some(next) = resp.headers().get(reqwest::header::LOCATION).and_then(|v| v.to_str().ok()) {
                url = url.join(next).map_err(|_| ProbeError::failed("That link sends you somewhere we can't follow."))?;
                continue;
            }
        }
        return Ok(Probe {
            status: resp.status().as_u16(),
            final_url: url.to_string(),
            content_type: resp.headers().get(reqwest::header::CONTENT_TYPE).and_then(|h| h.to_str().ok()).map(String::from),
        });
    }
    Err(ProbeError::failed("That link bounces around too many times."))
}

fn check_shape(url: &reqwest::Url) -> Result<(), ProbeError> {
    if !matches!(url.scheme(), "http" | "https") {
        return Err(ProbeError::refused("Only web links starting with http or https can be checked."));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(ProbeError::refused("Links with a username or password in them can't be checked."));
    }
    match url.port() {
        None | Some(80) | Some(443) => Ok(()),
        Some(_) => Err(ProbeError::refused("Links on unusual ports can't be checked.")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ip(s: &str) -> IpAddr {
        s.parse().unwrap()
    }

    #[test]
    fn private_and_special_ranges_are_blocked() {
        for s in [
            "127.0.0.1",
            "10.0.0.5",
            "172.16.9.1",
            "192.168.1.50",
            "169.254.169.254",
            "100.64.0.1",
            "0.0.0.0",
            "224.0.0.1",
            "255.255.255.255",
            "198.18.0.1",
            "240.0.0.1",
            "::1",
            "::",
            "fe80::1",
            "fc00::1",
            "fd12:3456::1",
            "2001:db8::1",
            "2002:7f00:1::",
            "64:ff9b::7f00:1",
            "::ffff:127.0.0.1",
            "::ffff:192.168.1.1",
        ] {
            assert!(!is_public_ip(ip(s)), "{s} should be blocked");
        }
    }

    #[test]
    fn ordinary_public_addresses_are_allowed() {
        for s in ["8.8.8.8", "1.1.1.1", "151.101.1.69", "93.184.216.34", "2606:4700:4700::1111", "2a00:1450:4001:81b::200e"] {
            assert!(is_public_ip(ip(s)), "{s} should be allowed");
        }
    }

    #[tokio::test]
    async fn unsafe_links_are_refused_before_any_connection() {
        for u in [
            "file:///etc/passwd",
            "ftp://example.com/x",
            "gopher://example.com/",
            "http://127.0.0.1/",
            "http://127.0.0.1:8787/health",
            "http://localhost/",
            "http://[::1]/",
            "http://169.254.169.254/latest/meta-data/",
            "http://192.168.1.50:8787/",
            "http://0x7f.0.0.1/",
            "http://2130706433/",
            "http://user:pw@example.com/",
            "http://example.com:22/",
            "not a url",
        ] {
            assert!(probe(u, "test").await.is_err(), "{u} should be refused");
        }
    }
}
