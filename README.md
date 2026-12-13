# NHD Source Finder

Find, rate and cite primary and secondary sources for a history project, all in one search.

You type a topic. It searches about 14 free databases at once (Library of Congress, Internet Archive, Smithsonian, Chronicling America newspapers, scholarly indexes and more), sorts what it finds into primary and secondary sources, gives each one a trust rating you can read the reasons for, and writes the MLA 9 or Chicago citation for you.

> An unofficial tool made by a student. It is not affiliated with or endorsed by National History Day. Always open a source and read it yourself before you rely on it.

## What it does

- **One search, many archives.** Quick results show up first, slower archives fill in after.
- **Primary or secondary, explained.** Tell it when your topic happened and it works out which sources were made back then and which were written later. You can override it.
- **Trust ratings with reasons.** Every result shows why it scored the way it did.
- **Citations that are ready to paste.** MLA 9 and Chicago, with italics that survive a copy into Google Docs.
- **Link checker.** Check a link before you cite it, and get a Wayback Machine copy if one exists.
- **Your bibliography.** Save sources, add annotations, group them into primary and secondary, print it, or download it as text or a backup file.
- **Built for school Chromebooks.** No web fonts, no heavy frameworks, large tap targets, light and dark mode, and a backup button because school devices sometimes wipe browser storage.

## How it is built

```
engine/   Rust (axum) search engine: connectors, ranking, citations, link checker, SQLite cache
web/      Cloudflare Worker plus a small vanilla JS front end (the public website)
app/      Optional native macOS app (SwiftUI) that talks to a local engine
docs/     Architecture, deployment and security notes
```

The public site is a Cloudflare Worker. It serves a captcha gate, checks a Cloudflare Turnstile token on every search, link check and suggestion, and only then asks the engine. The engine only answers requests that carry a shared secret. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [SECURITY.md](SECURITY.md).

## Run it on your own computer

You need Rust and Node 20 or newer.

```bash
cd engine
cargo run
```

That starts the engine on `127.0.0.1:8787`. Try `http://127.0.0.1:8787/search?q=Rosa+Parks`.

To run the website around it:

```bash
cd web
npm install
cp .dev.vars.example .dev.vars
npm run dev
```

The example file uses Cloudflare's published Turnstile test keys, so the check always passes locally.

### Engine settings

| Variable | What it does |
| --- | --- |
| `PORT` | Port to listen on. Default `8787`. |
| `BIND` | Address to listen on. Default `127.0.0.1`, so a fresh install is never open to the network. |
| `CACHE_PATH` | Where the SQLite cache lives. |
| `ORIGIN_SECRET` | If set, every request must send it in `x-origin-secret`. Others get a plain 404. |
| `SEARCHES_PER_MINUTE` | Total searches per minute across everyone. Default `90`. |
| `LINK_CHECKS_PER_MINUTE` | Total link checks per minute. Default `60`. |
| `S2_API_KEY`, `GOOGLE_BOOKS_KEY`, `EUROPEANA_KEY`, `SMITHSONIAN_KEY`, `DPLA_KEY`, `BRAVE_API_KEY`, `SEARXNG_URL` | Optional keys that switch on more databases. |

## Tests

```bash
cd engine && cargo test
cd web && npm test
```

## Hosting your own

[docs/DEPLOY.md](docs/DEPLOY.md) walks through it.

## Contributing

Bug reports, new databases and better wording are all welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT. See [LICENSE](LICENSE).
