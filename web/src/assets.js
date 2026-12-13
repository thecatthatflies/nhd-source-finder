// Where the site's files come from.
//
// Normally from Workers Static Assets (the ASSETS binding, filled by `wrangler deploy`).
// If ASSET_BASE is set instead, files are fetched from that address and cached at the edge,
// so the front end can live anywhere. A GitHub raw URL pinned to a commit works well: the files
// are public anyway, and a commit never changes underneath you.

const TYPES = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  svg: "image/svg+xml",
  txt: "text/plain; charset=utf-8",
  json: "application/json; charset=utf-8",
};

export const hasAssets = (env) => Boolean(env.ASSETS || env.ASSET_BASE);

/**
 * Fetch one site file. Returns a Response: 200 with the file, 304 if the browser already has it
 * (static assets only), or 404 / 502.
 */
export async function loadAsset(env, request, path, { conditional = false } = {}) {
  if (env.ASSETS) {
    const headers = new Headers();
    if (conditional) {
      for (const h of ["if-none-match", "if-modified-since"]) {
        const v = request.headers.get(h);
        if (v) headers.set(h, v);
      }
    }
    return env.ASSETS.fetch(new Request(new URL(path, request.url), { method: "GET", headers }));
  }

  if (!/^\/[A-Za-z0-9._/-]*$/.test(path) || path.includes("..")) return new Response("Not found", { status: 404 });
  const base = String(env.ASSET_BASE).replace(/\/+$/, "");
  let res;
  try {
    res = await fetch(base + path, { cf: { cacheEverything: true, cacheTtl: 86400 } });
  } catch {
    return new Response("Unavailable", { status: 502 });
  }
  if (!res.ok) return new Response("Not found", { status: 404 });
  const type = TYPES[path.split(".").pop()] ?? "application/octet-stream";
  return new Response(res.body, { status: 200, headers: { "content-type": type } });
}
