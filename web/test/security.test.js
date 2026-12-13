import test from "node:test";
import assert from "node:assert/strict";
import { secure, CSP } from "../src/security.js";

test("secure adds the headers and keeps the body and status", async () => {
  const r = secure(new Response("hi", { status: 201, headers: { "x-keep": "1" } }));
  assert.equal(r.status, 201);
  assert.equal(await r.text(), "hi");
  assert.equal(r.headers.get("x-keep"), "1");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.equal(r.headers.get("x-frame-options"), "DENY");
  assert.equal(r.headers.get("referrer-policy"), "no-referrer");
  assert.equal(r.headers.get("content-security-policy"), CSP);
});

test("CSP allows only this site and Turnstile to run code", () => {
  assert.ok(CSP.includes("script-src 'self' https://challenges.cloudflare.com"));
  assert.ok(!CSP.includes("unsafe-inline"));
  assert.ok(!CSP.includes("unsafe-eval"));
  assert.ok(CSP.includes("frame-ancestors 'none'"));
  assert.ok(CSP.includes("base-uri 'none'"));
});
