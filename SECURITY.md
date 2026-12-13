# Security

## Reporting a problem

Please do not open a public issue for a security bug. Email hello@aiyan.tech with what you found and how to reproduce it. You will get a reply within a few days.

## How the public site is protected

1. **Captcha gate.** Nothing but the check page is served until a Turnstile challenge passes. The result is a signed, short-lived session cookie (`__Host-` prefixed, `HttpOnly`, `Secure`, `SameSite=Strict`) tied to the browser's user agent.
2. **A fresh token for every action.** Each search, link check and suggestion needs the session cookie and its own single-use Turnstile token. The Worker verifies the token's action and hostname with Cloudflare, and fails closed if it cannot.
3. **Rate limits.** Per visitor at the Worker, and a global per-minute budget inside the engine.
4. **Engine is not public.** It listens on loopback and only answers requests that carry a shared secret, compared in constant time. Anything else gets a 404.
5. **Link checker cannot be aimed inward.** It only follows http and https on default ports, resolves DNS itself, refuses private, loopback, link-local and other special addresses, pins the connection to the address it checked, and re-checks every redirect.
6. **Strict browser policy.** A content security policy with no inline scripts or styles, no framing, no referrer, and no indexing.
7. **Cross-site calls are refused**, and an emergency `PAUSED` setting switches the whole site off without a redeploy.

## Known limits

- Turnstile can be blocked by some school networks. The check page explains what to try.
- Bibliographies are stored in the visitor's browser. Export features run on the device, so they are not captcha-gated.
- A captcha slows abuse down. It cannot stop a determined human.
