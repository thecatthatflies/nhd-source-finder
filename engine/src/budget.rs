//! A global safety net for the engine.
//!
//! The website already rate-limits each visitor, but the engine is the one place that sees all
//! traffic. These limits cap the total work it will do, so even a flood that gets past every
//! other layer cannot hammer the library APIs or the machine it runs on.

use std::sync::Mutex;
use std::time::{Duration, Instant};

/// At most `max` events per `window`. Fixed window, which is plenty for a safety net.
pub struct Window {
    max: u32,
    window: Duration,
    state: Mutex<(Instant, u32)>,
}

impl Window {
    pub fn new(max: u32, window: Duration) -> Self {
        Window { max, window, state: Mutex::new((Instant::now(), 0)) }
    }

    /// Takes one slot. `false` means the budget for this window is spent.
    pub fn take(&self) -> bool {
        self.take_at(Instant::now())
    }

    fn take_at(&self, now: Instant) -> bool {
        let mut s = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if now.duration_since(s.0) >= self.window {
            *s = (now, 0);
        }
        if s.1 >= self.max {
            return false;
        }
        s.1 += 1;
        true
    }
}

/// Which budget a request path spends from.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Kind {
    /// Fans out to many upstream databases.
    Search,
    /// Opens a connection to a stranger's website.
    Verify,
    /// Cheap or local (health, sources, index).
    Free,
}

pub fn classify(path: &str) -> Kind {
    match path {
        "/search" | "/suggest" => Kind::Search,
        "/verify" => Kind::Verify,
        _ => Kind::Free,
    }
}

pub struct Budgets {
    pub search: Window,
    pub verify: Window,
}

impl Budgets {
    /// Defaults are generous for a school-sized crowd and tight for an attacker.
    pub fn from_env() -> Self {
        let n = |k: &str, d: u32| crate::connectors::env(k).and_then(|v| v.parse().ok()).unwrap_or(d);
        Budgets {
            search: Window::new(n("SEARCHES_PER_MINUTE", 60), Duration::from_secs(60)),
            verify: Window::new(n("LINK_CHECKS_PER_MINUTE", 40), Duration::from_secs(60)),
        }
    }

    pub fn allow(&self, kind: Kind) -> bool {
        match kind {
            Kind::Search => self.search.take(),
            Kind::Verify => self.verify.take(),
            Kind::Free => true,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn window_stops_at_the_limit_and_resets_after_it() {
        let w = Window::new(3, Duration::from_secs(60));
        let t0 = Instant::now();
        assert!(w.take_at(t0));
        assert!(w.take_at(t0));
        assert!(w.take_at(t0));
        assert!(!w.take_at(t0 + Duration::from_secs(10)));
        assert!(w.take_at(t0 + Duration::from_secs(61)));
    }

    #[test]
    fn paths_spend_the_right_budget() {
        assert_eq!(classify("/search"), Kind::Search);
        assert_eq!(classify("/suggest"), Kind::Search);
        assert_eq!(classify("/verify"), Kind::Verify);
        assert_eq!(classify("/health"), Kind::Free);
    }
}
