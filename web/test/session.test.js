import test from "node:test";
import assert from "node:assert/strict";
import { createSession, readSession, secondsLeft, b64u, fromB64u, SESSION_TTL_SECONDS } from "../src/session.js";

const SECRET = "test-secret-value-that-is-long-enough";
const UA = "Mozilla/5.0 (X11; CrOS x86_64) Chrome/130";

test("base64url round trips", () => {
  const bytes = new Uint8Array([0, 250, 251, 252, 253, 254, 255, 1, 2, 3]);
  assert.deepEqual(fromB64u(b64u(bytes)), bytes);
  assert.ok(!/[+/=]/.test(b64u(bytes)));
});

test("a fresh session reads back", async () => {
  const t = await createSession(SECRET, UA);
  const s = await readSession(SECRET, t, UA);
  assert.ok(s);
  assert.ok(secondsLeft(s) > SESSION_TTL_SECONDS - 5);
});

test("a different secret rejects the session", async () => {
  const t = await createSession(SECRET, UA);
  assert.equal(await readSession("another-secret-entirely", t, UA), null);
});

test("a different browser rejects the session", async () => {
  const t = await createSession(SECRET, UA);
  assert.equal(await readSession(SECRET, t, "curl/8.0"), null);
});

test("an expired session is rejected", async () => {
  const t = await createSession(SECRET, UA, Date.now() - 10_000_000, 60);
  assert.equal(await readSession(SECRET, t, UA), null);
});

test("tampering is caught", async () => {
  const t = await createSession(SECRET, UA);
  const [body, sig] = t.split(".");
  const forged = b64u(new TextEncoder().encode(JSON.stringify({ exp: 9999999999, ua: "x", n: "y" })));
  assert.equal(await readSession(SECRET, `${forged}.${sig}`, UA), null);
  assert.equal(await readSession(SECRET, `${body}.${sig.slice(0, -2)}AA`, UA), null);
});

test("garbage never throws", async () => {
  for (const bad of ["", "x", "a.b", "a.b.c", ".", "....", "%%%.%%%", "x".repeat(500), null, undefined]) {
    assert.equal(await readSession(SECRET, bad, UA), null);
  }
  assert.equal(await readSession("", "a.b", UA), null);
});
