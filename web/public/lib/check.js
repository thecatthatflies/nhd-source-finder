// Every search, suggestion and link check carries a fresh Turnstile token. Most of the time the
// check runs invisibly. If Cloudflare wants the visitor to do something, we show a small
// "one quick check" box and hide it again afterwards.

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

export class CheckError extends Error {
  constructor(kind) {
    super(kind);
    this.kind = kind; // "blocked" | "failed" | "timeout"
  }
}

let siteKey = "";
let box = null;
let hooks = { onInteractive() {}, onDone() {} };
let widgetId = null;
let loading = null;
let queue = Promise.resolve();

export function setup(options) {
  siteKey = options.siteKey;
  box = options.container;
  hooks = { ...hooks, ...options.hooks };
}

function load() {
  if (window.turnstile) return Promise.resolve();
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SCRIPT;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      loading = null;
      reject(new CheckError("blocked"));
    };
    document.head.append(s);
    setTimeout(() => {
      if (!window.turnstile) {
        loading = null;
        reject(new CheckError("blocked"));
      }
    }, 12000);
  });
  return loading;
}

async function mint(action) {
  await load();
  return new Promise((resolve, reject) => {
    if (widgetId !== null) {
      try {
        window.turnstile.remove(widgetId);
      } catch {
        /* the widget is already gone */
      }
      widgetId = null;
    }
    box.replaceChildren();
    const finish = (settle, value) => {
      clearTimeout(timer);
      hooks.onDone();
      settle(value);
    };
    const timer = setTimeout(() => finish(reject, new CheckError("timeout")), 60000);
    widgetId = window.turnstile.render(box, {
      sitekey: siteKey,
      action,
      theme: "auto",
      appearance: "interaction-only",
      size: "flexible",
      callback: (token) => finish(resolve, token),
      "error-callback": () => finish(reject, new CheckError("failed")),
      "timeout-callback": () => finish(reject, new CheckError("timeout")),
      "unsupported-callback": () => finish(reject, new CheckError("failed")),
      "before-interactive-callback": () => hooks.onInteractive(),
      "after-interactive-callback": () => hooks.onDone(),
    });
  });
}

/** A fresh single-use token for one action. Calls are queued because one widget serves them all. */
export function getToken(action) {
  const run = () => mint(action);
  const next = queue.then(run, run);
  queue = next.catch(() => {});
  return next;
}
