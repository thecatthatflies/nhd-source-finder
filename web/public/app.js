// source finder: wiring. state lives here, drawing lives in lib/.

import * as bib from "./lib/bib.js";
import { setup as setupCheck } from "./lib/check.js";
import { call, ApiError } from "./lib/api.js";
import { renderStart, renderLoading, renderNotice, renderResults, refreshSaved, markSelected } from "./lib/results.js";
import { renderDetail, renderDetailEmpty } from "./lib/detail.js";
import { openBibliography, printBibliography } from "./lib/panels.js";

const $ = (id) => document.getElementById(id);
const shell = $("search");
const view = $("view");
const detailPane = $("detail-body");
const form = shell;
const EXAMPLES = ["Rosa Parks", "Dust Bowl", "Cuban Missile Crisis", "Women's suffrage", "Apollo 11"];
const PAGE = 20;
const DEFAULT_WINDOW = 10;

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
  const pill = $("bib-count");
  pill.hidden = n === 0;
  pill.textContent = String(n);
  pill.setAttribute("aria-label", `${n} ${n === 1 ? "source" : "sources"} saved`);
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

// ---------- filters ----------

const MEDIA = [...form.querySelectorAll('input[name="media"]')];
const yearOf = (id) => {
  const v = $(id).value.replace(/\D/g, "").slice(0, 4);
  return v.length >= 3 ? v : "";
};

function collectParams() {
  const win = Number($("window").value) || DEFAULT_WINDOW;
  return {
    q: $("q").value.trim(),
    phrase: $("phrase").value.trim(),
    exclude: $("exclude").value.trim(),
    event_from: yearOf("event_from"),
    event_to: yearOf("event_to"),
    window: win === DEFAULT_WINDOW ? "" : String(win),
    from: yearOf("from"),
    to: yearOf("to"),
    include_undated: $("include_undated").checked ? "" : "false",
    kind: $("kind").value === "any" ? "" : $("kind").value,
    prefer_primary: $("prefer_primary").checked ? "" : "false",
    media: MEDIA.filter((m) => m.checked).map((m) => m.value).join(","),
    min_trust: $("min_trust").value === "0" ? "" : $("min_trust").value,
    sort: $("sort").value === "best" ? "" : $("sort").value,
  };
}

const FILTER_KEYS = ["phrase", "exclude", "event_from", "event_to", "window", "from", "to", "include_undated", "kind", "prefer_primary", "media", "min_trust"];
const hasFilters = (params) => FILTER_KEYS.some((k) => params[k]);

function setWindow(n) {
  const v = Math.max(0, Math.min(60, n));
  $("window").value = String(v);
  $("window-n").textContent = String(v);
}

function resetFilters() {
  for (const id of ["phrase", "exclude", "event_from", "event_to", "from", "to"]) $(id).value = "";
  setWindow(DEFAULT_WINDOW);
  $("include_undated").checked = true;
  $("prefer_primary").checked = true;
  $("kind").value = "any";
  for (const m of MEDIA) m.checked = false;
  $("min_trust").value = "0";
  $("min-trust-n").textContent = "0";
}

// ---------- panes on small screens ----------

function openFilters(open) {
  if (open) shell.dataset.filters = "open";
  else delete shell.dataset.filters;
  $("toggle-filters").setAttribute("aria-expanded", String(open));
}

function openDetail(open) {
  if (open) shell.dataset.detail = "open";
  else delete shell.dataset.detail;
}

// ---------- search ----------

let generation = 0;
let aborter = null;
let current = null; // { response, shown, partial, related, selected, params }
const checks = new Map(); // key -> link check result
const checking = new Set();

function drawList() {
  if (!current) return;
  renderResults(view, current.response, {
    savedKeys: savedKeys(),
    selected: current.selected,
    shown: current.shown,
    partial: current.partial,
    related: current.related,
    needsYears: !current.params.event_from && !current.params.event_to,
    handlers,
  });
}

function selectedRecord() {
  if (!current?.selected) return null;
  return current.response.results.find((r) => bib.keyFor(r) === current.selected) ?? null;
}

function drawDetail() {
  const record = selectedRecord();
  if (!record) {
    renderDetailEmpty(detailPane);
    return;
  }
  const key = bib.keyFor(record);
  const item = items.find((i) => i.key === key);
  renderDetail(detailPane, record, {
    saved: Boolean(item),
    note: item?.note ?? "",
    check: checks.get(key),
    checking: checking.has(key),
    sourceNames: new Map((current.response.sources ?? []).map((s) => [s.id, s.name])),
    handlers,
  });
}

async function runSearch() {
  const params = collectParams();
  if (!params.q) {
    $("q").focus();
    return;
  }
  const gen = ++generation;
  aborter?.abort();
  aborter = new AbortController();
  const { signal } = aborter;
  current = null;
  openFilters(false);
  openDetail(false);
  renderDetailEmpty(detailPane);

  const url = new URL(location.href);
  url.searchParams.set("q", params.q);
  history.replaceState(null, "", url);

  $("go").disabled = true;
  renderLoading(view, `searching for “${params.q}”…`);
  announce("searching");

  try {
    const fast = await call("/api/search", { ...params, fast: "true", limit: 100 }, "search", signal);
    if (gen !== generation) return;
    if (fast.returned === 0 && !fast.skipped_slow?.length) return showEmpty(params);

    current = { response: fast, shown: PAGE, partial: fast.skipped_slow?.length > 0, related: [], selected: null, params };
    drawList();
    announce(`found ${fast.returned} sources so far`);
    loadRelated(params.q, gen, signal);

    if (current.partial) {
      try {
        const full = await call("/api/search", { ...params, limit: 100 }, "search", signal);
        if (gen !== generation) return;
        if (full.returned === 0) return showEmpty(params);
        current = { ...current, response: full, partial: false };
        drawList();
        drawDetail();
        announce(`done. found ${full.returned} sources`);
      } catch (err) {
        if (gen !== generation || err?.name === "AbortError") return;
        current = { ...current, partial: false };
        drawList();
        toast("the slower archives didn't answer, so this is what we found without them.");
      }
    }
  } catch (err) {
    if (gen !== generation || err?.name === "AbortError") return;
    showError(err);
  } finally {
    if (gen === generation) $("go").disabled = false;
  }
}

async function loadRelated(q, gen, signal) {
  try {
    const data = await call("/api/suggest", { q }, "suggest", signal);
    if (gen !== generation || !current || !Array.isArray(data.suggestions)) return;
    current.related = data.suggestions.filter((s) => typeof s === "string").slice(0, 8);
    drawList();
  } catch {
    /* suggestions are a bonus, so say nothing */
  }
}

function showEmpty(params) {
  announce("no results");
  renderNotice(view, {
    title: "no sources found",
    body: `nothing matched “${params.q}”. try fewer or different words, or the words people used back then.`,
    actions: hasFilters(params) ? [{ label: "reset filters and search again", primary: true, run: () => { resetFilters(); runSearch(); } }] : [{ label: "try a new search", primary: true, run: () => $("q").select() }],
  });
}

function showError(err) {
  announce("something went wrong");
  const code = err instanceof ApiError ? err.code : "error";
  const message = err instanceof ApiError ? err.message : "something went wrong. try again in a moment.";
  if (code === "session") {
    return renderNotice(view, { symbol: "alert", title: "your visit timed out", body: message, actions: [{ label: "reload the page", primary: true, run: () => location.reload() }] });
  }
  const titles = { "slow-down": "easy there", offline: "you're offline", check: "the quick check didn't go through", engine: "the databases aren't answering" };
  renderNotice(view, { symbol: "alert", title: titles[code] ?? "couldn't search right now", body: message, actions: [{ label: "try again", primary: true, run: () => runSearch() }] });
}

// ---------- actions ----------

const handlers = {
  toast,
  onTry(term) {
    $("q").value = term;
    runSearch();
  },
  onMore() {
    if (!current) return;
    current.shown += PAGE;
    drawList();
  },
  onSelect(record) {
    if (!current) return;
    current.selected = bib.keyFor(record);
    markSelected(view, current.selected);
    drawDetail();
    detailPane.parentElement.scrollTop = 0;
    openDetail(true);
  },
  onBack() {
    openDetail(false);
    view.querySelector('.row-open[aria-current="true"]')?.focus();
  },
  onSave(record) {
    const key = bib.keyFor(record);
    if (bib.has(items, key)) {
      items = bib.remove(items, key);
      toast("removed from your bibliography.");
    } else {
      const before = items.length;
      items = bib.add(items, record);
      toast(items.length === before ? "your bibliography is full. remove a few sources first." : "saved. find it under bibliography.");
    }
    persist();
    updateCount();
    refreshSaved(view, savedKeys());
    if (current?.selected === key) drawDetail();
  },
  onNote(record, note) {
    items = bib.update(items, bib.keyFor(record), { note });
    persist();
  },
  async onCheck(record) {
    const key = bib.keyFor(record);
    checking.add(key);
    drawDetail();
    let result;
    try {
      result = await call("/api/verify", { url: record.url }, "verify");
    } catch (err) {
      result = { ok: false, error: err instanceof ApiError ? err.message : "couldn't check this link right now. try again in a minute." };
    }
    checking.delete(key);
    checks.set(key, result);
    if (current?.selected === key) drawDetail();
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
      if (current?.selected === key) drawDetail();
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
$("reset-refine").addEventListener("click", resetFilters);
$("open-bib").addEventListener("click", openBib);
$("toggle-filters").addEventListener("click", () => openFilters(shell.dataset.filters !== "open"));
$("scrim").addEventListener("click", () => openFilters(false));
$("window-down").addEventListener("click", () => setWindow(Number($("window").value) - 5));
$("window-up").addEventListener("click", () => setWindow(Number($("window").value) + 5));
$("min_trust").addEventListener("input", (e) => ($("min-trust-n").textContent = e.currentTarget.value));
$("sort").addEventListener("change", () => {
  if (current) runSearch();
});

$("bib-dialog").addEventListener("click", (e) => {
  if (e.target === $("bib-dialog")) $("bib-dialog").close();
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("bib-dialog").open) {
    if (shell.dataset.filters === "open") openFilters(false);
    else if (shell.dataset.detail === "open") handlers.onBack();
    return;
  }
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
renderDetailEmpty(detailPane);

const initial = new URLSearchParams(location.search).get("q");
if (initial) {
  $("q").value = initial.slice(0, 300);
  runSearch();
}
