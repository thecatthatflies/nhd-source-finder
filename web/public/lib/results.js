// Drawing the results area: the start screen, loading, errors and the list itself.

import { el, icon } from "./dom.js";
import { keyFor } from "./bib.js";
import { kindLabel, kindHint, kindTone, trustWord, metaLine, safeUrl, describeCheck, plural } from "./format.js";

export function renderStart(view, { examples, onTry }) {
  view.replaceChildren(
    el(
      "div",
      { class: "start" },
      el(
        "p",
        { class: "lede" },
        "Search once and we check the Library of Congress, old newspapers, the Internet Archive, the Smithsonian and more. Then we tell you which results are primary sources and how far to trust them.",
      ),
      el(
        "div",
        { class: "try" },
        el("span", { text: "Try one:" }),
        examples.map((t) => el("button", { class: "chip", type: "button", onclick: () => onTry(t) }, t)),
      ),
      el(
        "ul",
        { class: "howto" },
        howto("Primary sources are from the time.", "Letters, photos, speeches, and newspapers printed that day. Secondary sources look back, like books and articles written later."),
        howto("Tell us when your topic happened.", "Open Refine and add the years. That's how we sort primary from secondary."),
        howto("Save what you like.", "Your bibliography builds itself, with MLA and Chicago citations and a spot for your annotations."),
        howto("Read it before you use it.", "We help you find sources. You decide if they're good. Open them and check."),
      ),
    ),
  );
}

function howto(title, body) {
  return el("li", {}, el("b", { text: title }), el("span", { text: body }));
}

export function renderLoading(view, message) {
  view.replaceChildren(
    el("p", { class: "loading-note", role: "status" }, message),
    ...Array.from({ length: 4 }, () => el("div", { class: "skeleton", "aria-hidden": "true" }, el("i"), el("i"), el("i"))),
  );
}

/** A friendly box for errors and empty results. Always says what to do next. */
export function renderNotice(view, { title, body, tips = [], actions = [] }) {
  view.replaceChildren(
    el(
      "div",
      { class: "notice", role: "alert" },
      el("h2", { text: title }),
      body ? el("p", { text: body }) : null,
      tips.length ? el("ul", {}, tips.map((t) => el("li", { text: t }))) : null,
      actions.length ? el("div", { class: "actions" }, actions.map((a) => el("button", { class: `btn ${a.primary ? "primary" : "quiet"}`, type: "button", onclick: a.run }, a.label))) : null,
    ),
  );
}

/**
 * The results list.
 * ctx: { savedKeys:Set, shown:number, partial:boolean, related:string[], handlers }
 */
export function renderResults(view, response, ctx) {
  const { handlers } = ctx;
  const items = response.results;
  const shown = items.slice(0, ctx.shown);
  const ok = response.sources.filter((s) => s.ok).length;

  const parts = [];

  parts.push(
    el(
      "div",
      { class: "summary" },
      el("span", {}, el("strong", { text: plural(response.returned, "source", "sources") }), ` from ${plural(ok, "database", "databases")}`),
      el("span", { text: `${(response.took_ms / 1000).toFixed(1)}s` }),
    ),
  );

  if (ctx.partial) {
    parts.push(el("p", { class: "progress-note", role: "status" }, "Showing quick results. Still checking the slower archives, like the Library of Congress…"));
  }

  if (ctx.related?.length) {
    parts.push(
      el(
        "div",
        { class: "related" },
        el("span", { text: "Related:" }),
        ctx.related.slice(0, 8).map((t) => el("button", { class: "chip", type: "button", onclick: () => handlers.onTry(t) }, t)),
      ),
    );
  }

  const list = el("div", { class: "list" }, shown.map((r) => resultRow(r, ctx)));
  parts.push(list);

  if (items.length > shown.length) {
    parts.push(
      el(
        "div",
        { class: "more" },
        el("button", { class: "btn quiet", type: "button", onclick: handlers.onMore }, `Show ${Math.min(20, items.length - shown.length)} more`),
      ),
    );
  }

  parts.push(extras(response));
  view.replaceChildren(...parts);
}

export function resultRow(record, ctx) {
  const key = keyFor(record);
  const href = safeUrl(record.url);
  const tone = kindTone(record.kind?.label);
  const trust = trustWord(record.trust?.score);
  const thumb = safeUrl(record.thumbnail);
  const saved = ctx.savedKeys.has(key);

  const checkSlot = el("div", { class: "check-slot" });

  const saveBtn = el(
    "button",
    { class: "btn quiet small save", type: "button", "aria-pressed": String(saved), onclick: () => ctx.handlers.onSave(record) },
    icon("bookmark"),
    el("span", { text: saved ? "Saved" : "Save" }),
  );

  const checkBtn = el(
    "button",
    {
      class: "btn quiet small",
      type: "button",
      onclick: async (e) => {
        const b = e.currentTarget;
        b.setAttribute("aria-busy", "true");
        b.disabled = true;
        const result = await ctx.handlers.onCheck(record);
        b.removeAttribute("aria-busy");
        b.disabled = false;
        checkSlot.replaceChildren(checkResult(result));
      },
    },
    icon("check"),
    el("span", { text: "Check link" }),
  );

  return el(
    "article",
    { class: "result", "data-key": key },
    thumb && record.media !== "book" ? el("img", { class: "thumb", src: thumb, alt: "", loading: "lazy", decoding: "async", referrerpolicy: "no-referrer", width: "72", height: "72" }) : null,
    el(
      "h3",
      {},
      href
        ? el("a", { href, target: "_blank", rel: "noopener noreferrer" }, record.title, el("span", { class: "sr-only", text: " (opens in a new tab)" }))
        : record.title,
    ),
    el("p", { class: "meta", text: metaLine(record) }),
    el(
      "p",
      { class: "tags" },
      el("span", { class: `badge ${tone}`, title: kindHint(record.kind?.label), text: kindLabel(record.kind?.label) }),
      el("span", { class: `trust ${trust.tone}`, text: `Trust ${record.trust?.score ?? 0} · ${trust.word}` }),
    ),
    record.description ? el("p", { class: "desc", text: record.description }) : null,
    el(
      "div",
      { class: "actions" },
      saveBtn,
      el("button", { class: "btn quiet small", type: "button", onclick: () => ctx.handlers.onCite(record) }, icon("cite"), el("span", { text: "Cite" })),
      checkBtn,
    ),
    checkSlot,
    whyBox(record),
  );
}

function whyBox(record) {
  const factors = record.trust?.factors ?? [];
  const flags = record.trust?.flags ?? [];
  const reasons = record.kind?.reasons ?? [];
  if (!factors.length && !flags.length && !reasons.length) return null;
  return el(
    "details",
    { class: "why" },
    el("summary", { text: "Why this rating?" }),
    el("p", { text: kindHint(record.kind?.label) }),
    reasons.length ? el("ul", {}, reasons.map((r) => el("li", { text: r }))) : null,
    factors.length
      ? el("ul", {}, factors.map((f) => el("li", { text: `${f.points > 0 ? "+" : ""}${f.points} ${f.label}` })))
      : null,
    flags.length ? el("p", { text: `Worth knowing: ${flags.join(", ")}` }) : null,
  );
}

function checkResult(v) {
  const d = describeCheck(v);
  const note = el("p", { class: `check-result ${d.tone}` }, icon(d.tone === "good" ? "check" : "alert"));
  const text = el("span", { text: d.text });
  note.append(text);
  if (d.wayback?.url) {
    text.append(" ", el("a", { href: d.wayback.url, target: "_blank", rel: "noopener noreferrer" }, d.wayback.text));
  }
  return note;
}

function extras(response) {
  const blocks = [];
  if (response.sources?.length) {
    blocks.push(
      el(
        "details",
        {},
        el("summary", { text: "Which databases did we search?" }),
        el(
          "ul",
          {},
          response.sources.map((s) =>
            el(
              "li",
              { class: s.ok ? "" : "bad" },
              `${s.name}: ${s.ok ? plural(s.count, "result", "results") : "didn't answer this time"}`,
            ),
          ),
        ),
      ),
    );
  }
  if (response.launch?.length) {
    blocks.push(
      el(
        "details",
        {},
        el("summary", { text: "More places to look" }),
        el(
          "ul",
          {},
          response.launch.map((l) => {
            const href = safeUrl(l.url);
            return el(
              "li",
              {},
              href ? el("a", { href, target: "_blank", rel: "noopener noreferrer" }, l.name) : l.name,
              el("span", { text: l.note }),
            );
          }),
        ),
      ),
    );
  }
  if (response.tips?.length) {
    blocks.push(el("details", {}, el("summary", { text: "Search tips" }), el("ul", {}, response.tips.map((t) => el("li", { text: t })))));
  }
  return el("div", { class: "extras" }, blocks);
}

/** Update the Save buttons in place so the list doesn't jump. */
export function refreshSaved(view, savedKeys) {
  for (const row of view.querySelectorAll(".result")) {
    const saved = savedKeys.has(row.dataset.key);
    const btn = row.querySelector(".save");
    if (!btn) continue;
    btn.setAttribute("aria-pressed", String(saved));
    btn.querySelector("span").textContent = saved ? "Saved" : "Save";
  }
}

