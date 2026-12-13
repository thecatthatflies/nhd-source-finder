// Per-visitor rate limits using Cloudflare's rate limiting bindings.

/** True if this visitor may go ahead. If a limiter isn't configured (local development) everyone may. */
export async function allow(limiter, key) {
  if (!limiter || typeof limiter.limit !== "function") return true;
  try {
    const { success } = await limiter.limit({ key: String(key || "anonymous") });
    return success;
  } catch {
    // If the limiter itself breaks we would rather keep working than lock everyone out.
    return true;
  }
}
