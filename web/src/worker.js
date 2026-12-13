// NHD Source Finder: the website's front door.
//
// Nothing useful is served until the visitor passes a Turnstile check. After that they get a
// short-lived signed cookie, and every search, link check and suggestion needs its own fresh
// Turnstile token on top of the cookie. The engine only answers requests that come from here.

import { json, readCookie, sessionCookie, clearCookie, COOKIE_NAME } from "./util.js";
import { secure } from "./security.js";
import { createSession, readSession, secondsLeft, SESSION_TTL_SECONDS, REFRESH_BELOW_SECONDS } from "./session.js";
import { verifyToken } from "./turnstile.js";
import { ROUTES, buildUpstream, callEngine } from "./proxy.js";
import { allow } from "./limits.js";
import { hasAssets, loadAsset } from "./assets.js";

/** Files anyone can fetch: just enough to show the check. */
const PUBLIC_FILES = new Set(["/tokens.css", "/gate.css", "/gate.js", "/favicon.svg", "/robots.txt"]);

const SAY = {
  setup: "This site is being set up. Please try again in a little while.",
  slowDown: "That was a lot at once. Wait a few seconds and try again.",
  check: "We couldn't confirm you're a person. Give it another go.",
  checkDown: "We couldn't run the quick check just now. Try again in a moment.",
  expired: "Your visit timed out. Reload the page to keep going.",
  engineDown: "The research databases aren't answering right now. Try again in a moment.",
  badRequest: "That request didn't look right.",
  notFound: "We couldn't find that.",
  method: "That isn't allowed here.",
  paused: "Source Finder is taking a break. Please check back soon.",
};

export default {
  async fetch(request, env) {
    try {
      return secure(await handle(request, env));
    } catch (err) {
      console.error("unhandled", err instanceof Error ? err.message : String(err));
      return secure(json({ error: "Something went wrong on our end. Try again in a moment." }, 500));
    }
  },
};

function configured(env) {
  return Boolean(env.TURNSTILE_SECRET && env.SESSION_SECRET && env.ORIGIN_SECRET && env.ORIGIN_URL && hasAssets(env));
}

async function handle(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;

  // Emergency off switch: set PAUSED=true on the Worker and everything stops, no redeploy needed.
  if (env.PAUSED === "true") {
    return new Response(SAY.paused, { status: 503, headers: { "content-type": "text/plain; charset=utf-8", "retry-after": "600", "cache-control": "no-store" } });
  }

  if (!configured(env)) {
    return path.startsWith("/api/")
      ? json({ error: SAY.setup, code: "setup" }, 503)
      : new Response(SAY.setup, { status: 503, headers: { "content-type": "text/plain; charset=utf-8", "retry-after": "300" } });
  }

  if (path.startsWith("/api/")) return api(request, env, url);

  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(SAY.method, { status: 405, headers: { allow: "GET, HEAD" } });
  }

  if (PUBLIC_FILES.has(path)) return asset(env, request, path, "public, no-cache");

  const session = await currentSession(request, env);
  if (path === "/" || path === "/index.html") return page(env, request, session ? "/app.html" : "/gate.html");
  if (!session) return new Response(SAY.notFound, { status: 404, headers: { "cache-control": "no-store" } });
  return asset(env, request, path, "private, no-cache");
}

async function currentSession(request, env) {
  const token = readCookie(request.headers.get("cookie"), COOKIE_NAME);
  return readSession(env.SESSION_SECRET, token, request.headers.get("user-agent") || "");
}

async function asset(env, request, path, cacheControl) {
  // Conditional headers pass through so repeat visits get a tiny 304 instead of the whole file.
  const res = await loadAsset(env, request, path, { conditional: true });
  if (res.status !== 304 && !res.ok) return new Response(SAY.notFound, { status: 404, headers: { "cache-control": "no-store" } });
  const out = new Headers(res.headers);
  out.set("cache-control", cacheControl);
  return new Response(res.status === 304 || request.method === "HEAD" ? null : res.body, { status: res.status, headers: out });
}

/** An HTML page with the public Turnstile site key filled in. */
async function page(env, request, path) {
  const res = await loadAsset(env, request, path);
  if (!res.ok) return new Response(SAY.notFound, { status: 404 });
  const html = (await res.text()).replaceAll("__TURNSTILE_SITE_KEY__", env.TURNSTILE_SITE_KEY || "");
  return new Response(request.method === "HEAD" ? null : html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

/**
 * What a valid token must say about itself. Strict by default. Turnstile's published test keys
 * report no action or hostname, so local development can relax this with TURNSTILE_STRICT=false.
 */
function expectations(env, url, action) {
  if (env.TURNSTILE_STRICT === "false") return {};
  return { expectedAction: action, expectedHostname: url.hostname };
}

function checkFailed(result) {
  if (result.reason === "unreachable" || result.reason === "not-configured") {
    return json({ error: SAY.checkDown, code: "check-down" }, 503);
  }
  return json({ error: SAY.check, code: "check" }, 403);
}

async function api(request, env, url) {
  const ip = request.headers.get("cf-connecting-ip") || "";
  const ua = request.headers.get("user-agent") || "";

  // Browsers say where a request came from. Anything triggered by another website is refused.
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return json({ error: SAY.badRequest }, 403);

  if (url.pathname === "/api/session") return startSession(request, env, url, ip, ua);

  if (url.pathname === "/api/signout") {
    if (request.method !== "POST") return json({ error: SAY.method }, 405, { allow: "POST" });
    return json({ ok: true }, 200, { "set-cookie": clearCookie() });
  }

  const route = ROUTES[url.pathname];
  if (!route) return json({ error: SAY.notFound }, 404);
  if (request.method !== "GET") return json({ error: SAY.method }, 405, { allow: "GET" });

  const session = await currentSession(request, env);
  if (!session) return json({ error: SAY.expired, code: "session" }, 401);

  // Cheapest checks first: the rate limit, then the captcha, then the engine.
  if (!(await allow(env[route.limiter], ip || session.n))) {
    return json({ error: SAY.slowDown, code: "slow-down" }, 429, { "retry-after": "20" });
  }
  const verdict = await verifyToken({
    secret: env.TURNSTILE_SECRET,
    token: request.headers.get("x-turnstile"),
    ip,
    ...expectations(env, url, route.action),
  });
  if (!verdict.ok) return checkFailed(verdict);

  const upstream = buildUpstream(route, url.searchParams, env.ORIGIN_URL);
  if (!upstream) return json({ error: SAY.setup, code: "setup" }, 503);

  let res;
  try {
    res = await callEngine(upstream, env.ORIGIN_SECRET);
  } catch {
    return json({ error: SAY.engineDown, code: "engine" }, 502);
  }
  if (!res.ok) return json({ error: SAY.engineDown, code: "engine" }, 502);

  const headers = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
  if (secondsLeft(session) < REFRESH_BELOW_SECONDS) {
    headers["set-cookie"] = sessionCookie(await createSession(env.SESSION_SECRET, ua), SESSION_TTL_SECONDS);
  }
  return new Response(res.body, { status: 200, headers });
}

async function startSession(request, env, url, ip, ua) {
  if (request.method !== "POST") return json({ error: SAY.method }, 405, { allow: "POST" });
  const origin = request.headers.get("origin");
  if (origin && origin !== url.origin) return json({ error: SAY.badRequest }, 403);
  if (!(await allow(env.LIMIT_SESSION, ip))) {
    return json({ error: SAY.slowDown, code: "slow-down" }, 429, { "retry-after": "30" });
  }

  const text = await request.text();
  if (text.length > 4096) return json({ error: SAY.badRequest }, 413);
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ error: SAY.badRequest }, 400);
  }

  const verdict = await verifyToken({
    secret: env.TURNSTILE_SECRET,
    token: body?.token,
    ip,
    ...expectations(env, url, "enter"),
  });
  if (!verdict.ok) return checkFailed(verdict);

  const value = await createSession(env.SESSION_SECRET, ua);
  return json({ ok: true }, 200, { "set-cookie": sessionCookie(value, SESSION_TTL_SECONDS) });
}
