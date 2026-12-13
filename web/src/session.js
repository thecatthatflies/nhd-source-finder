// Visitor sessions: a signed, short-lived cookie handed out after the first Turnstile check.
// Format: base64url(json) + "." + base64url(HMAC-SHA256). The payload holds an expiry, a
// fingerprint of the browser's user agent (so a copied cookie is useless elsewhere) and a nonce.

export const SESSION_TTL_SECONDS = 45 * 60;
/** Hand out a fresh cookie when the current one has less than this left. */
export const REFRESH_BELOW_SECONDS = 15 * 60;

const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64u(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64u(s) {
  const padded = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(padded);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function hmacKey(secret, usages) {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, usages);
}

export async function uaTag(userAgent) {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(userAgent || ""));
  return b64u(digest).slice(0, 10);
}

export async function createSession(secret, userAgent, now = Date.now(), ttl = SESSION_TTL_SECONDS) {
  const payload = {
    exp: Math.floor(now / 1000) + ttl,
    ua: await uaTag(userAgent),
    n: b64u(crypto.getRandomValues(new Uint8Array(9))),
  };
  const body = b64u(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret, ["sign"]), enc.encode(body));
  return `${body}.${b64u(sig)}`;
}

/** The session data if the cookie is genuine, unexpired and belongs to this browser, otherwise null. */
export async function readSession(secret, token, userAgent, now = Date.now()) {
  if (!secret || !token || token.length > 400) return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  let sig;
  try {
    sig = fromB64u(parts[1]);
  } catch {
    return null;
  }
  const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret, ["verify"]), sig, enc.encode(parts[0]));
  if (!ok) return null;
  let data;
  try {
    data = JSON.parse(dec.decode(fromB64u(parts[0])));
  } catch {
    return null;
  }
  if (typeof data?.exp !== "number" || data.exp * 1000 <= now) return null;
  if (data.ua !== (await uaTag(userAgent))) return null;
  return data;
}

/** Seconds of life left in a session. */
export function secondsLeft(session, now = Date.now()) {
  return Math.max(0, Math.floor(session.exp - now / 1000));
}
