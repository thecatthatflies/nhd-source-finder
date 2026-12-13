import test from "node:test";
import assert from "node:assert/strict";
import { verifyToken, VERIFY_URL } from "../src/turnstile.js";

function fakeFetch(payload, { ok = true, throws = false } = {}) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    if (throws) throw new Error("network down");
    return { ok, json: async () => payload };
  };
  return { impl, calls };
}

const base = { secret: "s", token: "tok", ip: "1.2.3.4", expectedAction: "search", expectedHostname: "site.example" };

test("accepts a good token and sends the right fields", async () => {
  const f = fakeFetch({ success: true, action: "search", hostname: "site.example" });
  assert.deepEqual(await verifyToken({ ...base, fetchImpl: f.impl }), { ok: true });
  assert.equal(f.calls[0].url, VERIFY_URL);
  const body = f.calls[0].init.body;
  assert.equal(body.get("secret"), "s");
  assert.equal(body.get("response"), "tok");
  assert.equal(body.get("remoteip"), "1.2.3.4");
});

test("rejects a token Cloudflare says is bad", async () => {
  const f = fakeFetch({ success: false, "error-codes": ["timeout-or-duplicate"] });
  const r = await verifyToken({ ...base, fetchImpl: f.impl });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "failed");
  assert.deepEqual(r.codes, ["timeout-or-duplicate"]);
});

test("rejects a token minted for another action", async () => {
  const f = fakeFetch({ success: true, action: "enter", hostname: "site.example" });
  assert.equal((await verifyToken({ ...base, fetchImpl: f.impl })).reason, "wrong-action");
});

test("rejects a token minted on another site", async () => {
  const f = fakeFetch({ success: true, action: "search", hostname: "evil.example" });
  assert.equal((await verifyToken({ ...base, fetchImpl: f.impl })).reason, "wrong-host");
});

test("skips the hostname check when none is expected", async () => {
  const f = fakeFetch({ success: true, action: "search", hostname: "anything" });
  assert.equal((await verifyToken({ ...base, expectedHostname: undefined, fetchImpl: f.impl })).ok, true);
});

test("missing, empty and oversized tokens never reach Cloudflare", async () => {
  const f = fakeFetch({ success: true });
  for (const token of [undefined, null, "", "x".repeat(3000), 42]) {
    assert.equal((await verifyToken({ ...base, token, fetchImpl: f.impl })).reason, "missing");
  }
  assert.equal(f.calls.length, 0);
});

test("no secret means no pass", async () => {
  assert.equal((await verifyToken({ ...base, secret: "" })).reason, "not-configured");
});

test("network trouble fails closed", async () => {
  assert.equal((await verifyToken({ ...base, fetchImpl: fakeFetch({}, { throws: true }).impl })).reason, "unreachable");
  assert.equal((await verifyToken({ ...base, fetchImpl: fakeFetch({}, { ok: false }).impl })).reason, "unreachable");
});
