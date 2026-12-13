# Architecture

```
browser  ->  Cloudflare Worker  ->  engine (Rust)  ->  ~14 public databases
              gate, session,         ranking,           Library of Congress,
              Turnstile, limits      citations,         Internet Archive, ...
                                     link checker,
                                     SQLite cache
```

## Worker (`web/`)

- `src/worker.js` routes requests. Without a valid session cookie only the check page is served.
- `src/session.js` signs and reads the session cookie (HMAC-SHA256, 45 minutes, sliding refresh).
- `src/turnstile.js` verifies tokens with Cloudflare, including action and hostname.
- `src/proxy.js` allows only known routes and parameters, trims text and caps numbers.
- `src/assets.js` loads the front end from Workers Static Assets, or from a pinned commit URL.
- `public/` is the front end: vanilla HTML, CSS and ES modules.

## Engine (`engine/`)

- `connectors.rs` talks to each database.
- `rank.rs` scores trust and decides primary or secondary from the event dates.
- `cite.rs` writes MLA 9 and Chicago citations.
- `guard.rs` makes the link checker safe to expose.
- `budget.rs` caps total work per minute.
- `net.rs` holds the HTTP client and the SQLite cache.

## Why a cache?

One search asks around 14 services. Saving results means repeat searches are instant and the free services are not hit twice for the same question.
