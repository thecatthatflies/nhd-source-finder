// Talking to the site's own API. Every call carries a fresh check token.

import { getToken, CheckError } from "./check.js";

export class ApiError extends Error {
  constructor(message, code = "error", status = 0) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const GENERIC = "something went wrong. try again in a moment.";

export async function call(path, params, action, signal) {
  let token;
  try {
    token = await getToken(action);
  } catch (err) {
    if (err instanceof CheckError) {
      throw new ApiError(
        err.kind === "blocked"
          ? "the quick check couldn't load. some school networks block it, so try another network or reload the page."
          : "the quick check didn't finish. give it another try.",
        "check",
      );
    }
    throw err;
  }

  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== "" && v != null && v !== false) qs.set(k, String(v));
  }

  let res;
  try {
    res = await fetch(`${path}?${qs}`, { headers: { "x-turnstile": token }, credentials: "same-origin", cache: "no-store", signal });
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    throw new ApiError("couldn't connect. check your internet and try again.", "offline");
  }

  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error || GENERIC, data?.code || "error", res.status);
  return data;
}
