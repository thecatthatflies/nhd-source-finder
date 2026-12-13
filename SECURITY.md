# security

## reporting a problem

please do not open a public issue for a security bug. use the "report a vulnerability" button under the security tab of this repo. say what you found and how to reproduce it, and you'll get a reply within a few days.

## how the public site is protected

1. **captcha gate.** nothing but the check page is served until a turnstile challenge passes. the result is a signed, short-lived session cookie (`__Host-` prefixed, `HttpOnly`, `Secure`, `SameSite=Strict`) tied to the browser's user agent.
2. **a fresh token for every action.** each search, link check and suggestion needs the session cookie and its own single-use turnstile token. the worker verifies the token's action and hostname with cloudflare, and fails closed if it cannot.
3. **rate limits.** per visitor at the worker, and a global per-minute budget inside the engine.
4. **engine is not public.** it listens on loopback and only answers requests that carry a shared secret, compared in constant time. anything else gets a 404.
5. **link checker cannot be aimed inward.** it only follows http and https on default ports, resolves dns itself, refuses private, loopback, link-local and other special addresses, pins the connection to the address it checked, and re-checks every redirect.
6. **strict browser policy.** a content security policy with no inline scripts or styles, no framing, no referrer, and no indexing.
7. **cross-site calls are refused**, and an emergency `PAUSED` setting switches the whole site off without a redeploy.

## known limits

- turnstile can be blocked by some school networks. the check page explains what to try.
- bibliographies are stored in the visitor's browser. export features run on the device, so they are not captcha-gated.
- a captcha slows abuse down. it cannot stop a determined human.
