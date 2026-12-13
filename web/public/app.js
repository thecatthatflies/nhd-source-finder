// Source Finder: wiring. State lives here, drawing lives in lib/.

import * as bib from "./lib/bib.js";
import { setup as setupCheck } from "./lib/check.js";
import { call, ApiError } from "./lib/api.js";
import { renderStart, renderLoading, renderNotice, renderResults, refreshSaved } from "./lib/results.js";
import { openCite, openBibliography, printBibliography } from "./lib/panels.js";

const $ = (id) => document.getElementById(id);
const view = $("view");
const form = $("search");
const EXAMPLES = ["Rosa Parks", "Dust Bowl", "Cuban Missile Crisis", "Women's suffrage", "Apollo 11"];
const PAGE = 20;

// ---------- storage ----------

function storage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
const store = storage();
let items = store ? bib.load(store) : [];
let persistOk = Boolean(store);
let style = (() => {
  try {
    const s = store?.getItem("nsf.style");
    return bib.STYLES.includes(s) ? s : "mla";
  } catch {
    return "mla";
  }
})();

let saveTimer = 0;
function persist(now = false) {
  clearTimeout(saveTimer);
  const run = () => {
    persistOk = store ? bib.save(store, items) : false;
  };
  if (now) run();
  else saveTimer = setTimeout(run, 400);
}

const savedKeys = () => new Set(items.map((i) => i.key));

function setStyle(s) {
  style = s;
  try {
    store?.setItem("nsf.style", s);
  } catch {
    /* not saved, still works this visit */
  }
}

function updateCount() {
  const n = items.length;
  $("bib-count").textContent = String(n);
  $("bib-count").setAttribute("aria-label", `${n} ${n === 1 ? "source" : "sources"} saved`);
}

// ---------- small things ----------

let toastTimer = 0;
function toast(text) {
  const t = $("toast");
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3400);
}

function announce(text) {
  $("live").textContent = text;
}

// ---------- the quick check ----------

setupCheck({
  siteKey: document.querySelector('meta[name="turnstile-sitekey"]')?.content ?? "",
  container: $("check-box"),
  hooks: {
    onInteractive: () => $("check-overlay").classList.add("show"),
    onDone: () => $("check-overlay").classList.remove("show"),
  },
});

// ---------- search ----------

const MEDIA = [...form.querySelectorAll('input[name="media"]')];
const yearOf = (id) => {
  const v = $(id).value.replace(/\D/g, "").slice(0, 4);
  return v.length >= 3 ? v : "";
};

function collectParams() {
  const kind = form.querySelector('input[name="kind"]:checked')?.value ?? "any";
  const media = MEDIA.filter((m) => m.checked).map((m) => m.value).join(",");
  return {
    q: $("q").value.trim(),
    phrase: $("phrase").value.trim(),
    exclude: $("exclude").value.trim(),
    event_from: yearOf("event_from"),
    event_to: yearOf("event_to"),
    from: yearOf("from"),
    to: yearOf("to"),
    kind: kind === "any" ? "" : kind,
    media,
    min_trust: $("min_trust").value === "0" ? "" : $("min_trust").value,
    sort: $("sort").value === "best" ? "" : $("sort").value,
  };
}

const REFINE_KEYS = ["phrase", "exclude", "event_from", "event_to", "from", "to", "kind", "media", "min_trust", "sort"];

function updateRefineCount(params) {
  const n = REFINE_KEYS.filter((k) => params[k]).length;
  const pill = $("refine-count");
  pill.hidden = n === 0;
  pill.textContent = String(n);
  pill.setAttribute("aria-label", `${n} ${n === 1 ? "option" : "options"} set`);
}

function resetRefine() {
  for (const id of ["phrase", "exclude", "event_from", "event_to", "from", "to"]) $(id).value = "";
  form.querySelector('input[name="kind"][value="any"]').checked = true;
  for (const m of MEDIA) m.checked = false;
  $("sort").value = "best";
  $("min_trust").value = "0";
  updateRefineCount(collectParams());
}

let generation = 0;
let aborter = null;
let current = null; // { response, shown, partial, related }

function draw() {
  if (!current) return;
  renderResults(view, current.response, {
    savedKeys: savedKeys(),
    shown: current.shown,
    partial: current.partial,
    related: current.related,
    handlers,
  });
}

async function runSearch() {
  const params = collectParams();
  updateRefineCount(params);
  if (!params.q) {
    $("q").focus();
    return;
  }
  const gen = ++generation;
  aborter?.abort();
  aborter = new AbortController();
  const { signal } = aborter;
  current = null;

  const url = new URL(location.href);
  url.searchParams.set("q", params.q);
  history.replaceState(null, "", url);

  $("go").disabled = true;
  renderLoading(view, `Searching for “${params.q}”…`);
  announce("Searching");

  try {
    const fast = await call("/api/search", { ...params, fast: "true", limit: 100 }, "search", signal);
    if (gen !== generation) return;
    if (fast.returned === 0 && !fast.skipped_slow?.length) return showEmpty(params);

    current = { response: fast, shown: PAGE, partial: fast.skipped_slow?.length > 0, related: [] };
    draw();
    announce(`Found ${fast.returned} sources so far`);
    loadRelated(params.q, gen, signal);

    if (current.partial) {
      try {
        const full = await call("/api/search", { ...params, limit: 100 }, "search", signal);
        if (gen !== generation) return;
        if (full.returned === 0) return showEmpty(params);
        current = { ...current, response: full, partial: false };
        draw();
        announce(`Done. Found ${full.returned} sources`);
      } catch (err) {
        if (gen !== generation || err?.name === "AbortError") return;
        current = { ...current, partial: false };
        draw();
        toast("The slower archives didn't answer, so this is what we found without them.");
      }
    }
  } catch (err) {
    if (gen !== generation || err?.name === "AbortError") return;
    showError(err, params);
  } finally {
    if (gen === generation) $("go").disabled = false;
  }
}

async function loadRelated(q, gen, signal) {
  try {
    const data = await call("/api/suggest", { q }, "suggest", signal);
    if (gen !== generation || !current || !Array.isArray(data.suggestions)) return;
    current.related = data.suggestions.filter((s) => typeof s === "string").slice(0, 8);
    draw();
  } catch {
    /* suggestions are a bonus, so say nothing */
  }
}

function showEmpty(params) {
  const filtered = REFINE_KEYS.some((k) => params[k]);
  announce("No results");
  renderNotice(view, {
    title: `Nothing found for “${params.q}”`,
    body: "That happens. Here are a few things to try:",
    tips: ["Use fewer words, or just the main name or event.", "Check the spelling, or try the words people used back then.", filtered ? "Your Refine options might be too narrow." : "Add a second word to be more specific."],
    actions: filtered
      ? [{ label: "Clear options and search again", primary: true, run: () => { resetRefine(); runSearch(); } }]
      : [{ label: "Try a new search", primary: true, run: () => $("q").select() }],
  });
}

function showError(err, params) {
  announce("Something went wrong");
  const code = err instanceof ApiError ? err.code : "error";
  const message = err instanceof ApiError ? err.message : "Something went wrong. Try again in a moment.";
  const retry = { label: "Try again", primary: true, run: () => runSearch() };
  if (code === "session") {
    return renderNotice(view, { title: "Your visit timed out", body: message, actions: [{ label: "Reload the page", primary: true, run: () => location.reload() }] });
  }
  const titles = { "slow-down": "Easy there", offline: "You're offline", check: "The quick check didn't go through", engine: "The databases aren't answering" };
  renderNotice(view, { title: titles[code] ?? "That didn't work", body: message, actions: [retry] });
  void params;
}

// ---------- actions on a result ----------

const handlers = {
  onTry(term) {
    $("q").value = term;
    runSearch();
    window.scrollTo({ top: 0 });
  },
  onMore() {
    if (!current) return;
    current.shown += PAGE;
    draw();
  },
  onSave(record) {
    const key = bib.keyFor(record);
    if (bib.has(items, key)) {
      items = bib.remove(items, key);
      toast("Removed from your bibliography.");
    } else {
      const before = items.length;
      items = bib.add(items, record);
      toast(items.length === before ? "Your bibliography is full. Remove a few sources first." : "Saved. Find it under My bibliography.");
    }
    persist();
    updateCount();
    refreshSaved(view, savedKeys());
  },
  onCite(record) {
    openCite($("cite-dialog"), record, {
      getStyle: () => style,
      setStyle,
      isSaved: (key) => bib.has(items, key),
      onSave: (r) => handlers.onSave(r),
      toast,
    });
  },
  async onCheck(record) {
    try {
      return await call("/api/verify", { url: record.url }, "verify");
    } catch (err) {
      return { ok: false, error: err instanceof ApiError ? err.message : "We couldn't check this link right now." };
    }
  },
};

// ---------- bibliography ----------

let redrawBib = null;
function openBib() {
  redrawBib = openBibliography($("bib-dialog"), {
    getItems: () => items,
    getStyle: () => style,
    setStyle,
    persistOk: () => persistOk,
    toast,
    onGroup(key, group) {
      items = bib.update(items, key, { group });
      persist();
    },
    onNote(key, note) {
      items = bib.update(items, key, { note });
      persist();
    },
    onRemove(key) {
      items = bib.remove(items, key);
      persist();
      updateCount();
      refreshSaved(view, savedKeys());
    },
    onImport(incoming) {
      const before = items.length;
      items = bib.merge(items, incoming);
      persist(true);
      updateCount();
      refreshSaved(view, savedKeys());
      return items.length - before;
    },
    print: () => printBibliography($("print-area"), items, style),
  });
}

// ---------- wiring ----------

form.addEventListener("submit", (e) => {
  e.preventDefault();
  runSearch();
});
$("reset-refine").addEventListener("click", resetRefine);
$("open-bib").addEventListener("click", openBib);
form.addEventListener("change", () => updateRefineCount(collectParams()));

for (const d of [$("cite-dialog"), $("bib-dialog")]) {
  d.addEventListener("click", (e) => {
    if (e.target === d) d.close();
  });
}

document.addEventListener("keydown", (e) => {
  if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target;
  if (t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
  e.preventDefault();
  $("q").focus();
});

window.addEventListener("beforeprint", () => redrawBib?.());
window.addEventListener("pagehide", () => persist(true));

updateCount();
renderStart(view, { examples: EXAMPLES, onTry: handlers.onTry });

const initial = new URLSearchParams(location.search).get("q");
if (initial) {
  $("q").value = initial.slice(0, 300);
  runSearch();
}
