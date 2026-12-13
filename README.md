# nhd source finder

find, rate and cite primary and secondary sources for a history project, all in one search.

you type a topic. it searches about 14 free databases at once (library of congress, internet archive, smithsonian, chronicling america newspapers, scholarly indexes and more), sorts what it finds into primary and secondary sources, gives each one a trust rating you can read the reasons for, and writes the mla 9 or chicago citation for you.

> an unofficial tool made by a student. it is not affiliated with or endorsed by national history day. always open a source and read it yourself before you rely on it.

## what it does

- **one search, many archives.** quick results show up first, slower archives fill in after.
- **primary or secondary, explained.** tell it when your topic happened and it works out which sources were made back then and which were written later. you can override it.
- **trust ratings with reasons.** every result shows why it scored the way it did.
- **citations that are ready to paste.** mla 9 and chicago, with italics that survive a copy into google docs.
- **link checker.** check a link before you cite it, and get a wayback machine copy if one exists.
- **your bibliography.** save sources, add annotations, group them into primary and secondary, print it, or download it as text or a backup file.
- **built for school chromebooks.** no web fonts, no heavy frameworks, large tap targets, light and dark mode, and a backup button because school devices sometimes wipe browser storage.

## how it is built

```
engine/   Rust (axum) search engine: connectors, ranking, citations, link checker, SQLite cache
web/      Cloudflare Worker plus a small vanilla JS front end (the public website)
app/      Optional native macOS app (SwiftUI) that talks to a local engine
docs/     Architecture, deployment and security notes
```

the public site is a cloudflare worker. it serves a captcha gate, checks a cloudflare turnstile token on every search, link check and suggestion, and only then asks the engine. the engine only answers requests that carry a shared secret. see [docs/architecture.md](docs/ARCHITECTURE.md) and [security.md](SECURITY.md).

## run it on your own computer

you need rust and node 20 or newer.

```bash
cd engine
cargo run
```

that starts the engine on `127.0.0.1:8787`. try `http://127.0.0.1:8787/search?q=Rosa+Parks`.

to run the website around it:

```bash
cd web
npm install
cp .dev.vars.example .dev.vars
npm run dev
```

the example file uses cloudflare's published turnstile test keys, so the check always passes locally.

### engine settings

| variable | what it does |
| --- | --- |
| `PORT` | port to listen on. default `8787`. |
| `BIND` | address to listen on. default `127.0.0.1`, so a fresh install is never open to the network. |
| `CACHE_PATH` | where the sqlite cache lives. |
| `ORIGIN_SECRET` | if set, every request must send it in `x-origin-secret`. others get a plain 404. |
| `SEARCHES_PER_MINUTE` | total searches per minute across everyone. default `60`. |
| `LINK_CHECKS_PER_MINUTE` | total link checks per minute. default `40`. |
| `S2_API_KEY`, `GOOGLE_BOOKS_KEY`, `EUROPEANA_KEY`, `SMITHSONIAN_KEY`, `DPLA_KEY`, `BRAVE_API_KEY`, `SEARXNG_URL` | optional keys that switch on more databases. |

## tests

```bash
cd engine && cargo test
cd web && npm test
```

## hosting your own

[docs/deploy.md](docs/DEPLOY.md) walks through it.

## contributing

bug reports, new databases and better wording are all welcome. start with [contributing.md](CONTRIBUTING.md).

## license

mit. see [license](LICENSE).
