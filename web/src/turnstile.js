// Server-side Turnstile check. The browser only ever hands us a token; we ask Cloudflare
// whether it is real, whether it was minted for the action we expect, and whether it was
// minted on our own site. Each token works exactly once.

export const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/**
 * @returns {Promise<{ok: true} | {ok: false, reason: string, codes?: string[]}>}
 */
export async function verifyToken({ secret, token, ip, expectedAction, expectedHostname, fetchImpl = fetch }) {
  if (!secret) return { ok: false, reason: "not-configured" };
  if (typeof token !== "string" || token.length === 0 || token.length > 2048) return { ok: false, reason: "missing" };

  const body = new FormData();
  body.set("secret", secret);
  body.set("response", token);
  if (ip) body.set("remoteip", ip);

  let res;
  try {
    res = await fetchImpl(VERIFY_URL, { method: "POST", body, signal: AbortSignal.timeout(8000) });
  } catch {
    return { ok: false, reason: "unreachable" };
  }
  if (!res.ok) return { ok: false, reason: "unreachable" };

  const data = await res.json().catch(() => null);
  if (!data || data.success !== true) return { ok: false, reason: "failed", codes: data?.["error-codes"] ?? [] };
  if (expectedAction && data.action !== expectedAction) return { ok: false, reason: "wrong-action" };
  if (expectedHostname && data.hostname !== expectedHostname) return { ok: false, reason: "wrong-host" };
  return { ok: true };
}
