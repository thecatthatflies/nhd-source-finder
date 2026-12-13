# architecture

```
browser  ->  Cloudflare Worker  ->  engine (Rust)  ->  ~14 public databases
              gate, session,         ranking,           Library of Congress,
              Turnstile, limits      citations,         Internet Archive, ...
                                     link checker,
                                     SQLite cache
```

## worker (`web/`)

- `src/worker.js` routes requests. without a valid session cookie only the check page is served.
- `src/session.js` signs and reads the session cookie (hmac-sha256, 45 minutes, sliding refresh).
- `src/turnstile.js` verifies tokens with cloudflare, including action and hostname.
- `src/proxy.js` allows only known routes and parameters, trims text and caps numbers.
- `src/assets.js` loads the front end from workers static assets, or from a pinned commit url.
- `public/` is the front end: vanilla html, css and es modules.

## engine (`engine/`)

- `connectors.rs` talks to each database.
- `rank.rs` scores trust and decides primary or secondary from the event dates.
- `cite.rs` writes mla 9 and chicago citations.
- `guard.rs` makes the link checker safe to expose.
- `budget.rs` caps total work per minute.
- `net.rs` holds the http client and the sqlite cache.

## why a cache?

one search asks around 14 services. saving results means repeat searches are instant and the free services are not hit twice for the same question.
