// What the website is allowed to ask the engine, and how. Only these routes and these
// parameters ever get through; everything else is dropped before it leaves the worker.

const SEARCH_PARAMS = [
  "q", "phrase", "exclude", "from", "to", "event_from", "event_to", "window", "kind", "media",
  "min_trust", "sources", "per_source", "sort", "include_undated", "limit", "fast", "prefer_primary",
];

/** Public route -> engine route, the parameters it may carry, and which captcha action and limiter guard it. */
export const ROUTES = {
  "/api/search": { upstream: "/search", params: SEARCH_PARAMS, action: "search", limiter: "LIMIT_SEARCH" },
  "/api/suggest": { upstream: "/suggest", params: ["q"], action: "suggest", limiter: "LIMIT_LOOKUP" },
  "/api/verify": { upstream: "/verify", params: ["url"], action: "verify", limiter: "LIMIT_LOOKUP" },
};

const MAX_TEXT = 300;
const MAX_URL = 2048;
const CAPS = { per_source: 30, limit: 100 };

/**
 * Build the engine URL for a public route, or null if the origin isn't configured.
 * Unknown parameters are dropped, repeats are ignored, text is trimmed and numbers are capped.
 */
export function buildUpstream(route, searchParams, originUrl) {
  if (!originUrl) return null;
  let base;
  try {
    base = new URL(originUrl);
  } catch {
    return null;
  }
  const out = new URL(route.upstream, base);
  out.search = "";
  for (const name of route.params) {
    let value = searchParams.get(name);
    if (value === null) continue;
    value = value.slice(0, name === "url" ? MAX_URL : MAX_TEXT);
    if (name in CAPS) {
      const n = Number.parseInt(value, 10);
      if (!Number.isFinite(n)) continue;
      value = String(Math.max(1, Math.min(n, CAPS[name])));
    }
    out.searchParams.set(name, value);
  }
  return out;
}

/** Ask the engine. The shared secret proves the request came from this worker. */
export async function callEngine(url, secret, fetchImpl = fetch) {
  return fetchImpl(url, {
    method: "GET",
    headers: { accept: "application/json", "x-origin-secret": secret },
    signal: AbortSignal.timeout(75_000),
    redirect: "manual",
  });
}
