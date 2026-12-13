// The front door: show the Turnstile check, trade the result for a session, then load the app.

const sitekey = document.querySelector('meta[name="turnstile-sitekey"]')?.content ?? "";
const statusEl = document.getElementById("status");
const retryBtn = document.getElementById("retry");
const helpEl = document.getElementById("help");
const widgetEl = document.getElementById("widget");

let widgetId = null;

function say(text, tone = "") {
  statusEl.textContent = text;
  if (tone) statusEl.dataset.tone = tone;
  else delete statusEl.dataset.tone;
}

function loadTurnstile() {
  if (window.turnstile) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("blocked"));
    document.head.append(s);
    setTimeout(() => reject(new Error("slow")), 12000);
  });
}

async function enter(token) {
  say("Looks good. Opening Source Finder…");
  let res;
  try {
    res = await fetch("/api/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
      credentials: "same-origin",
    });
  } catch {
    return fail("We couldn't reach the site. Check your connection and try again.");
  }
  if (res.ok) {
    location.reload();
    return;
  }
  const data = await res.json().catch(() => null);
  fail(data?.error || "That didn't work. Give it another try.");
}

function fail(message) {
  say(message, "bad");
  retryBtn.hidden = false;
  helpEl.open = true;
}

function render() {
  retryBtn.hidden = true;
  say("Running the check…");
  if (widgetId !== null) {
    window.turnstile.remove(widgetId);
    widgetId = null;
  }
  widgetEl.replaceChildren();
  widgetId = window.turnstile.render(widgetEl, {
    sitekey,
    action: "enter",
    theme: "auto",
    callback: enter,
    "error-callback": () => fail("The check ran into a problem. Try it again."),
    "expired-callback": () => fail("The check timed out. Try it again."),
    "timeout-callback": () => fail("The check timed out. Try it again."),
    "unsupported-callback": () => fail("This browser can't run the check. Try a different browser."),
  });
}

retryBtn.addEventListener("click", render);

loadTurnstile().then(render, () =>
  fail("The check isn't loading. Some school networks block it, so see the tips below."),
);
