# Hosting your own copy

You need a Cloudflare account, a domain on it, and somewhere to run the engine.

1. **Run the engine** somewhere you control. Build with `cargo build --release`. Set `BIND=127.0.0.1`, a long random `ORIGIN_SECRET`, and a `CACHE_PATH`.
2. **Expose only the engine** through a Cloudflare Tunnel that points a hostname at `http://127.0.0.1:<port>`. Nothing else should be reachable.
3. **Create a Turnstile widget** for your site's hostname.
4. **Configure the Worker** in `web/wrangler.toml`: your hostname, `ORIGIN_URL`, and `TURNSTILE_SITE_KEY`.
5. **Add secrets:**
   ```bash
   cd web
   npx wrangler secret put TURNSTILE_SECRET
   npx wrangler secret put SESSION_SECRET
   npx wrangler secret put ORIGIN_SECRET
   ```
6. **Deploy:** `npm run deploy`.
7. **Check:** the home page shows the check, a file like `/app.js` returns 404 without a session, and calling the engine hostname directly returns 404.

To switch the site off quickly, set the variable `PAUSED` to `true` on the Worker.
