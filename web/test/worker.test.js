import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.js";
import { VERIFY_URL } from "../src/turnstile.js";

const HOST = "https://finder.example";
const UA = "Mozilla/5.0 (X11; CrOS x86_64 15917.0.0) Chrome/130";

const FILES = {
  "/gate.html": '<meta name="sitekey" content="__TURNSTILE_SITE_KEY__"><h1>gate</h1>',
  "/app.html": '<meta name="sitekey" content="__TURNSTILE_SITE_KEY__"><h1>app</h1>',
  "/gate.js": "gate();",
  "/gate.css": "body{}",
  "/tokens.css": ":root{}",
  "/app.js": "app();",
};

function makeEnv(extra = {}) {
  return {
    TURNSTILE_SECRET: "ts-secret",
    TURNSTILE_SITE_KEY: "site-key-123",
    SESSION_SECRET: "session-secret-long-enough-for-hmac",
    ORIGIN_SECRET: "origin-secret",
    ORIGIN_URL: "https://engine.example",
    ASSETS: {
      fetch: async (req) => {
        const body = FILES[new URL(req.url).pathname];
        if (body === undefined) return new Response("nf", { status: 404 });
        if (req.headers.get("if-none-match") === '"v1"') return new Response(null, { status: 304, headers: { etag: '"v1"' } });
        return new Response(body, { headers: { "content-type": "text/plain", etag: '"v1"' } });
      },
    },
    ...extra,
  };
}

/** Replace global fetch with a recorder that answers Turnstile and the engine. */
function mockNetwork({ turnstile = { success: true, action: "search", hostname: "finder.example" }, engine = { results: [] } } = {}) {
  const calls = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    calls.push({ url: u, init });
    if (u === VERIFY_URL) return Response.json(typeof turnstile === "function" ? turnstile(init) : turnstile);
    return Response.json(engine);
  };
  return { calls, restore: () => (globalThis.fetch = real) };
}

const req = (path, init = {}) =>
  new Request(HOST + path, { ...init, headers: { "user-agent": UA, "cf-connecting-ip": "203.0.113.9", ...(init.headers || {}) } });

async function login(env) {
  const net = mockNetwork({ turnstile: { success: true, action: "enter", hostname: "finder.example" } });
  try {
    const res = await worker.fetch(
      req("/api/session", { method: "POST", body: JSON.stringify({ token: "good" }), headers: { origin: HOST } }),
      env,
    );
    assert.equal(res.status, 200);
    return res.headers.get("set-cookie").split(";")[0];
  } finally {
    net.restore();
  }
}

test("a site that isn't fully set up says so politely", async () => {
  const res = await worker.fetch(req("/"), makeEnv({ SESSION_SECRET: "" }));
  assert.equal(res.status, 503);
  const api = await worker.fetch(req("/api/search?q=x"), makeEnv({ SESSION_SECRET: "" }));
  assert.equal(api.status, 503);
  assert.equal((await api.json()).code, "setup");
});

test("visitors without a session only see the gate, with the site key filled in", async () => {
  const res = await worker.fetch(req("/"), makeEnv());
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes("<h1>gate</h1>"));
  assert.ok(html.includes("site-key-123"));
  assert.ok(!html.includes("__TURNSTILE_SITE_KEY__"));
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.ok(res.headers.get("content-security-policy"));
});

test("the app files stay hidden until the check is passed", async () => {
  const env = makeEnv();
  for (const p of ["/app.js", "/app.html", "/gate.html", "/anything"]) {
    assert.equal((await worker.fetch(req(p), env)).status, 404, p);
  }
  assert.equal((await worker.fetch(req("/gate.js"), env)).status, 200);
  assert.equal((await worker.fetch(req("/gate.css"), env)).status, 200);
  assert.equal((await worker.fetch(req("/tokens.css"), env)).status, 200);
});

test("passing the check starts a session and unlocks the app", async () => {
  const env = makeEnv();
  const cookie = await login(env);
  assert.ok(cookie.startsWith("__Host-nsf="));
  const home = await worker.fetch(req("/", { headers: { cookie } }), env);
  assert.ok((await home.text()).includes("<h1>app</h1>"));
  assert.equal((await worker.fetch(req("/app.js", { headers: { cookie } }), env)).status, 200);
});

test("the session cookie only works in the browser that earned it", async () => {
  const env = makeEnv();
  const cookie = await login(env);
  const res = await worker.fetch(req("/app.js", { headers: { cookie, "user-agent": "curl/8" } }), env);
  assert.equal(res.status, 404);
});

test("a failed check gives no cookie", async () => {
  const net = mockNetwork({ turnstile: { success: false, "error-codes": ["invalid-input-response"] } });
  try {
    const res = await worker.fetch(
      req("/api/session", { method: "POST", body: JSON.stringify({ token: "bad" }), headers: { origin: HOST } }),
      makeEnv(),
    );
    assert.equal(res.status, 403);
    assert.equal(res.headers.get("set-cookie"), null);
    assert.equal((await res.json()).code, "check");
  } finally {
    net.restore();
  }
});

test("starting a session from another site is refused", async () => {
  const net = mockNetwork();
  try {
    const res = await worker.fetch(
      req("/api/session", { method: "POST", body: JSON.stringify({ token: "x" }), headers: { origin: "https://evil.example" } }),
      makeEnv(),
    );
    assert.equal(res.status, 403);
    assert.equal(net.calls.length, 0);
  } finally {
    net.restore();
  }
});

test("api calls without a session are turned away", async () => {
  const res = await worker.fetch(req("/api/search?q=suffrage"), makeEnv());
  assert.equal(res.status, 401);
  assert.equal((await res.json()).code, "session");
});

test("a session alone is not enough: every search needs its own check", async () => {
  const env = makeEnv();
  const cookie = await login(env);
  const net = mockNetwork();
  try {
    const res = await worker.fetch(req("/api/search?q=suffrage", { headers: { cookie } }), env);
    assert.equal(res.status, 403);
    assert.ok(!net.calls.some((c) => c.url.startsWith("https://engine.example")));
  } finally {
    net.restore();
  }
});

test("a checked search reaches the engine with the shared secret and only known parameters", async () => {
  const env = makeEnv();
  const cookie = await login(env);
  const net = mockNetwork({ engine: { results: [{ title: "Hit" }] } });
  try {
    const res = await worker.fetch(
      req("/api/search?q=suffrage&from=1900&sneaky=1", { headers: { cookie, "x-turnstile": "tok" } }),
      env,
    );
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { results: [{ title: "Hit" }] });
    assert.equal(res.headers.get("cache-control"), "no-store");
    const engineCall = net.calls.find((c) => c.url.startsWith("https://engine.example"));
    const u = new URL(engineCall.url);
    assert.equal(u.pathname, "/search");
    assert.equal(u.searchParams.get("q"), "suffrage");
    assert.equal(u.searchParams.get("sneaky"), null);
    assert.equal(engineCall.init.headers["x-origin-secret"], "origin-secret");
    assert.equal(engineCall.init.headers.cookie, undefined);
  } finally {
    net.restore();
  }
});

test("a search token cannot be used for a link check", async () => {
  const env = makeEnv();
  const cookie = await login(env);
  const net = mockNetwork({ turnstile: { success: true, action: "search", hostname: "finder.example" } });
  try {
    const res = await worker.fetch(req("/api/verify?url=https://www.loc.gov/", { headers: { cookie, "x-turnstile": "tok" } }), env);
    assert.equal(res.status, 403);
  } finally {
    net.restore();
  }
});

test("rate limits are checked before the captcha is spent", async () => {
  const env = makeEnv({ LIMIT_SEARCH: { limit: async () => ({ success: false }) } });
  const cookie = await login(env);
  const net = mockNetwork();
  try {
    const res = await worker.fetch(req("/api/search?q=a", { headers: { cookie, "x-turnstile": "tok" } }), env);
    assert.equal(res.status, 429);
    assert.equal(res.headers.get("retry-after"), "20");
    assert.equal(net.calls.length, 0);
  } finally {
    net.restore();
  }
});

test("an engine outage is explained in plain words", async () => {
  const env = makeEnv();
  const cookie = await login(env);
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url) === VERIFY_URL) return Response.json({ success: true, action: "search", hostname: "finder.example" });
    throw new Error("connection refused 10.0.0.5:8787");
  };
  try {
    const res = await worker.fetch(req("/api/search?q=a", { headers: { cookie, "x-turnstile": "tok" } }), env);
    assert.equal(res.status, 502);
    const body = await res.json();
    assert.ok(!JSON.stringify(body).includes("10.0.0.5"));
    assert.equal(body.code, "engine");
  } finally {
    globalThis.fetch = real;
  }
});

test("unknown routes and wrong methods", async () => {
  const env = makeEnv();
  assert.equal((await worker.fetch(req("/api/nope"), env)).status, 404);
  assert.equal((await worker.fetch(req("/api/sources"), env)).status, 404);
  assert.equal((await worker.fetch(req("/api/session"), env)).status, 405);
  assert.equal((await worker.fetch(req("/", { method: "POST" }), env)).status, 405);
});

test("strict checks can be relaxed for Turnstile's test keys, and only then", async () => {
  // Test keys answer with success but no action or hostname.
  const loose = makeEnv({ TURNSTILE_STRICT: "false" });
  const net = mockNetwork({ turnstile: { success: true } });
  try {
    const res = await worker.fetch(req("/api/session", { method: "POST", body: JSON.stringify({ token: "dummy" }), headers: { origin: HOST } }), loose);
    assert.equal(res.status, 200);
    const strict = await worker.fetch(req("/api/session", { method: "POST", body: JSON.stringify({ token: "dummy" }), headers: { origin: HOST } }), makeEnv());
    assert.equal(strict.status, 403);
  } finally {
    net.restore();
  }
});

test("repeat visits to shared files get a small 304 and are always revalidated", async () => {
  const env = makeEnv();
  const first = await worker.fetch(req("/tokens.css"), env);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("cache-control"), "public, no-cache");
  const again = await worker.fetch(req("/tokens.css", { headers: { "if-none-match": '"v1"' } }), env);
  assert.equal(again.status, 304);
  assert.equal(await again.text(), "");
});

test("files can come from a pinned base address instead of the assets binding", async () => {
  const env = makeEnv({ ASSETS: undefined, ASSET_BASE: "https://raw.example/repo/abc123/web/public/" });
  const seen = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    seen.push(String(url));
    const path = String(url).replace("https://raw.example/repo/abc123/web/public", "");
    return FILES[path] === undefined ? new Response("nope", { status: 404 }) : new Response(FILES[path], { headers: { "content-type": "text/plain" } });
  };
  try {
    const gate = await worker.fetch(req("/"), env);
    assert.ok((await gate.text()).includes("<h1>gate</h1>"));
    const css = await worker.fetch(req("/gate.css"), env);
    assert.equal(css.headers.get("content-type"), "text/css; charset=utf-8");
    assert.equal((await worker.fetch(req("/app.js"), env)).status, 404);
    assert.ok(seen.includes("https://raw.example/repo/abc123/web/public/gate.html"));
    assert.ok(!seen.some((u) => u.includes("app.js")), "private files are never fetched for visitors without a session");
  } finally {
    globalThis.fetch = real;
  }
});

test("a worker with neither assets nor a base address says it is not set up", async () => {
  const res = await worker.fetch(req("/"), makeEnv({ ASSETS: undefined }));
  assert.equal(res.status, 503);
});

test("requests triggered by another website are refused", async () => {
  const env = makeEnv();
  const res = await worker.fetch(req("/api/search?q=x", { headers: { "sec-fetch-site": "cross-site" } }), env);
  assert.equal(res.status, 403);
  const own = await worker.fetch(req("/api/search?q=x", { headers: { "sec-fetch-site": "same-origin" } }), env);
  assert.equal(own.status, 401, "same-origin requests carry on to the session check");
});

test("the off switch stops everything", async () => {
  const env = makeEnv({ PAUSED: "true" });
  for (const path of ["/", "/api/search?q=x", "/gate.css"]) {
    const res = await worker.fetch(req(path), env);
    assert.equal(res.status, 503, path);
  }
});
