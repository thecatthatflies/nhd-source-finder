import test from "node:test";
import assert from "node:assert/strict";
import { json, readCookie, sessionCookie, clearCookie, COOKIE_NAME } from "../src/util.js";

test("json sets type, status and no-store", async () => {
  const r = json({ a: 1 }, 418);
  assert.equal(r.status, 418);
  assert.equal(r.headers.get("content-type"), "application/json; charset=utf-8");
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.deepEqual(await r.json(), { a: 1 });
});

test("readCookie finds a cookie among several", () => {
  const h = "a=1; __Host-nsf=abc.def; theme=dark";
  assert.equal(readCookie(h, "__Host-nsf"), "abc.def");
  assert.equal(readCookie(h, "a"), "1");
  assert.equal(readCookie(h, "missing"), null);
  assert.equal(readCookie(null, "a"), null);
});

test("readCookie keeps equals signs inside values", () => {
  assert.equal(readCookie("k=a=b=c", "k"), "a=b=c");
});

test("session cookie is locked down", () => {
  const c = sessionCookie("v", 60);
  for (const part of ["Secure", "HttpOnly", "SameSite=Strict", "Path=/", "Max-Age=60", `${COOKIE_NAME}=v`]) {
    assert.ok(c.includes(part), part);
  }
  assert.ok(!c.includes("Domain"));
});

test("clearCookie expires immediately", () => {
  assert.ok(clearCookie().includes("Max-Age=0"));
});
