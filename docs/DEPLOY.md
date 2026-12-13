# hosting your own copy

you need a cloudflare account, a domain on it, and somewhere to run the engine.

1. **run the engine** somewhere you control. build with `cargo build --release`. set `BIND=127.0.0.1`, a long random `ORIGIN_SECRET`, and a `CACHE_PATH`.
2. **expose only the engine** through a cloudflare tunnel that points a hostname at `http://127.0.0.1:<port>`. nothing else should be reachable.
3. **create a turnstile widget** for your site's hostname.
4. **configure the worker** in `web/wrangler.toml`: your hostname, `ORIGIN_URL`, and `TURNSTILE_SITE_KEY`.
5. **add secrets:**
   ```bash
   cd web
   npx wrangler secret put TURNSTILE_SECRET
   npx wrangler secret put SESSION_SECRET
   npx wrangler secret put ORIGIN_SECRET
   ```
6. **deploy:** `npm run deploy`.
7. **check:** the home page shows the check, a file like `/app.js` returns 404 without a session, and calling the engine hostname directly returns 404.

to switch the site off quickly, set the variable `PAUSED` to `true` on the worker.
