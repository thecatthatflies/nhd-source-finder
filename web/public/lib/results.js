// The middle column: the start screen, loading, errors and the list of results.

import { el, icon } from "./dom.js";
import { keyFor } from "./bib.js";
import { kindShort, kindTone, mediaIcon, mediaLabel, ringTone, rowMeta, safeUrl, plural } from "./format.js";

export function renderStart(view, { examples, onTry }) {
  view.replaceChildren(
    el(
      "div",
      { class: "blank" },
      icon("search"),
      el("h2", { text: "search any topic" }),
      el("p", { text: "one search covers the library of congress, old newspapers, archives, museums, books and journals. every source gets a trust rating and a primary or secondary label." }),
      el("div", { class: "try" }, examples.map((t) => el("button", { class: "chip", type: "button", onclick: () => onTry(t) }, t))),
    ),
  );
}

export function renderLoading(view, message) {
  view.replaceChildren(
    el("p", { class: "loading-note", role: "status" }, message),
    ...Array.from({ length: 7 }, () => el("div", { class: "skeleton", "aria-hidden": "true" }, el("i", { class: "a" }), el("i", { class: "b" }), el("i", { class: "c" }))),
  );
}

/** A friendly box for errors and empty results. Always says what to do next. */
export function renderNotice(view, { title, body, tips = [], actions = [], symbol = "search" }) {
  view.replaceChildren(
    el(
      "div",
      { class: "blank", role: "alert" },
      icon(symbol),
      el("h2", { text: title }),
      body ? el("p", { text: body }) : null,
      tips.length ? el("ul", {}, tips.map((t) => el("li", { text: t }))) : null,
      actions.length ? el("div", { class: "actions" }, actions.map((a) => el("button", { class: `btn ${a.primary ? "primary" : ""}`, type: "button", onclick: a.run }, a.label))) : null,
    ),
  );
}

/**
 * The list.
 * ctx: { savedKeys:Set, selected:string|null, shown:number, partial:boolean, related:string[], needsYears:boolean, handlers }
 */
export function renderResults(view, response, ctx) {
  const { handlers } = ctx;
  const items = response.results;
  const shown = items.slice(0, ctx.shown);
  const ok = response.sources.filter((s) => s.ok).length;
  const parts = [];

  const summary = el("div", { class: "summary" });
  summary.append(
    el(
      "div",
      { class: "line" },
      el("span", {}, el("strong", { text: plural(response.returned, "source", "sources") }), ` from ${plural(ok, "collection", "collections")}`),
      el("span", { text: `${(response.took_ms / 1000).toFixed(1)}s` }),
    ),
  );
  if (ctx.partial) {
    summary.append(el("p", { class: "progress", role: "status" }, el("span", { class: "spin", "aria-hidden": "true" }), "still checking the slower archives, like the library of congress…"));
  }
  if (ctx.needsYears) {
    summary.append(el("p", { class: "tip nudge" }, icon("bulb"), "tell us when your topic happened (open filters) so we can sort primary from secondary."));
  }
  if (response.sources?.length) {
    summary.append(
      el(
        "details",
        {},
        el("summary", { text: "where we looked" }),
        el(
          "ul",
          {},
          response.sources.map((s) =>
            el("li", { class: s.ok ? "" : "bad" }, el("span", { text: s.name }), el("span", { text: s.ok ? plural(s.count, "result", "results") : "didn't answer" })),
          ),
        ),
      ),
    );
  }
  if (response.tips?.length) {
    summary.append(el("details", {}, el("summary", { text: "search tips" }), el("ul", { class: "tips" }, response.tips.map((t) => el("li", { text: t.charAt(0).toLowerCase() + t.slice(1) })))));
  }
  parts.push(summary);

  if (ctx.related?.length) {
    parts.push(
      el(
        "div",
        { class: "related" },
        el("span", { text: "related:" }),
        ctx.related.slice(0, 8).map((t) => el("button", { class: "chip", type: "button", onclick: () => handlers.onTry(t) }, t)),
      ),
    );
  }

  parts.push(el("div", { class: "rows" }, shown.map((r) => resultRow(r, ctx))));

  if (items.length > shown.length) {
    parts.push(el("div", { class: "more" }, el("button", { class: "btn", type: "button", onclick: handlers.onMore }, `show ${Math.min(20, items.length - shown.length)} more`)));
  }

  if (response.launch?.length) {
    parts.push(
      el(
        "div",
        { class: "launch" },
        el("h3", { text: "more places to look (opens in a new tab)" }),
        el(
          "ul",
          {},
          response.launch.map((l) => {
            const href = safeUrl(l.url);
            return el("li", {}, href ? el("a", { href, target: "_blank", rel: "noopener noreferrer" }, l.name) : l.name, el("span", { text: l.note }));
          }),
        ),
      ),
    );
  }

  view.replaceChildren(...parts);
}

export function thumb(record, big = false) {
  const src = safeUrl(record.thumbnail);
  const box = el("span", { class: `thumb${big ? " big" : ""}` });
  if (src && record.media !== "book") {
    box.append(el("img", { src, alt: "", loading: "lazy", decoding: "async", referrerpolicy: "no-referrer" }));
  } else {
    box.append(icon(mediaIcon(record.media)));
  }
  return box;
}

export function ring(score, big = false) {
  const n = Math.max(0, Math.min(100, Number(score) || 0));
  const C = 2 * Math.PI * 13;
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "ring");
  svg.setAttribute("viewBox", "0 0 30 30");
  svg.setAttribute("aria-hidden", "true");
  const track = document.createElementNS(NS, "circle");
  track.setAttribute("class", "track");
  const arc = document.createElementNS(NS, "circle");
  arc.setAttribute("class", `arc ${ringTone(n)}`);
  arc.setAttribute("stroke-dasharray", `${((n / 100) * C).toFixed(2)} ${C.toFixed(2)}`);
  for (const c of [track, arc]) {
    c.setAttribute("cx", "15");
    c.setAttribute("cy", "15");
    c.setAttribute("r", "13");
  }
  svg.append(track, arc);
  return el("span", { class: `ring-wrap${big ? " big" : ""}`, title: `trust score: ${n} out of 100` }, svg, el("b", { text: String(n) }));
}

export function kindBadge(record) {
  return el("span", { class: `badge ${kindTone(record.kind?.label)}`, text: kindShort(record.kind?.label) });
}

export function resultRow(record, ctx) {
  const key = keyFor(record);
  const saved = ctx.savedKeys.has(key);
  const flags = record.trust?.flags ?? [];
  const dbs = record.found_in?.length ?? 0;

  return el(
    "div",
    { class: "row", "data-key": key },
    el(
      "button",
      { class: "row-open", type: "button", "aria-current": ctx.selected === key ? "true" : false, onclick: () => ctx.handlers.onSelect(record) },
      thumb(record),
      el(
        "span",
        { class: "row-text" },
        el("span", { class: "row-title", text: record.title }),
        rowMeta(record) ? el("span", { class: "row-meta", text: rowMeta(record) }) : null,
        el(
          "span",
          { class: "row-tags" },
          kindBadge(record),
          el("span", { class: "with-icon" }, icon(mediaIcon(record.media)), mediaLabel(record.media)),
          dbs > 1 ? el("span", { class: "with-icon multi" }, icon("check"), `${dbs} databases`) : null,
          flags.length ? el("span", { class: "with-icon warn", title: flags.join("\n") }, icon("alert"), el("span", { class: "sr-only", text: `heads up: ${flags.join(", ")}` })) : null,
        ),
      ),
      ring(record.trust?.score),
    ),
    el(
      "button",
      { class: "star", type: "button", "aria-pressed": String(saved), "aria-label": saved ? `remove ${record.title} from bibliography` : `save ${record.title} to bibliography`, onclick: () => ctx.handlers.onSave(record) },
      icon("star"),
    ),
  );
}

/** Update stars and the highlighted row in place so the list doesn't jump. */
export function refreshSaved(view, savedKeys) {
  for (const row of view.querySelectorAll(".row")) {
    const saved = savedKeys.has(row.dataset.key);
    const btn = row.querySelector(".star");
    if (btn) btn.setAttribute("aria-pressed", String(saved));
  }
}

export function markSelected(view, key) {
  for (const row of view.querySelectorAll(".row")) {
    const open = row.querySelector(".row-open");
    if (row.dataset.key === key) open.setAttribute("aria-current", "true");
    else open.removeAttribute("aria-current");
  }
}
