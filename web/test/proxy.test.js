import test from "node:test";
import assert from "node:assert/strict";
import { buildUpstream, callEngine, ROUTES } from "../src/proxy.js";

const ORIGIN = "https://engine.example.com";
const sp = (s) => new URL(`https://x/?${s}`).searchParams;

test("search keeps known parameters and drops the rest", () => {
  const u = buildUpstream(ROUTES["/api/search"], sp("q=suffrage&from=1900&evil=1&url=http://169.254.169.254"), ORIGIN);
  assert.equal(u.origin, ORIGIN);
  assert.equal(u.pathname, "/search");
  assert.equal(u.searchParams.get("q"), "suffrage");
  assert.equal(u.searchParams.get("from"), "1900");
  assert.equal(u.searchParams.get("evil"), null);
  assert.equal(u.searchParams.get("url"), null);
});

test("numbers are capped and junk numbers dropped", () => {
  const u = buildUpstream(ROUTES["/api/search"], sp("q=a&limit=99999&per_source=500"), ORIGIN);
  assert.equal(u.searchParams.get("limit"), "100");
  assert.equal(u.searchParams.get("per_source"), "30");
  const v = buildUpstream(ROUTES["/api/search"], sp("q=a&limit=lots&per_source=-5"), ORIGIN);
  assert.equal(v.searchParams.get("limit"), null);
  assert.equal(v.searchParams.get("per_source"), "1");
});

test("long text is trimmed", () => {
  const u = buildUpstream(ROUTES["/api/search"], sp(`q=${"a".repeat(1000)}`), ORIGIN);
  assert.equal(u.searchParams.get("q").length, 300);
});

test("verify only forwards the url", () => {
  const u = buildUpstream(ROUTES["/api/verify"], sp("url=https://www.loc.gov/&q=nope"), ORIGIN);
  assert.equal(u.pathname, "/verify");
  assert.equal(u.searchParams.get("url"), "https://www.loc.gov/");
  assert.equal(u.searchParams.get("q"), null);
});

test("a path in the origin setting cannot redirect the request elsewhere", () => {
  const u = buildUpstream(ROUTES["/api/suggest"], sp("q=x"), "https://engine.example.com/some/path?x=1");
  assert.equal(u.pathname, "/suggest");
  assert.equal(u.searchParams.get("x"), null);
});

test("an unset or invalid origin gives null", () => {
  assert.equal(buildUpstream(ROUTES["/api/search"], sp("q=a"), ""), null);
  assert.equal(buildUpstream(ROUTES["/api/search"], sp("q=a"), "not a url"), null);
});

test("every route names a captcha action and a limiter", () => {
  for (const [path, r] of Object.entries(ROUTES)) {
    assert.ok(path.startsWith("/api/"));
    assert.ok(r.action && r.limiter && r.upstream.startsWith("/"), path);
  }
});

test("callEngine sends the shared secret and never follows redirects", async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, init };
    return new Response("{}");
  };
  await callEngine(new URL("https://engine.example.com/search?q=a"), "s3cret", fetchImpl);
  assert.equal(seen.init.headers["x-origin-secret"], "s3cret");
  assert.equal(seen.init.redirect, "manual");
});
