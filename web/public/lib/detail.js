// The right column: everything about one source, laid out like the mac app's detail view.

import { el, icon, richText } from "./dom.js";
import { keyFor, STYLES, STYLE_NAMES, MAX_NOTE } from "./bib.js";
import { italicRuns, plainText, citationHtml, kindHint, mediaLabel, describeCheck, safeUrl } from "./format.js";
import { copyRich } from "./clipboard.js";
import { thumb, ring, kindBadge } from "./results.js";

export function renderDetailEmpty(pane) {
  pane.replaceChildren(
    el(
      "div",
      { class: "blank" },
      icon("doc"),
      el("h2", { text: "pick a source" }),
      el("p", { text: "select a result to see why it's trusted, whether it's primary, and its citation." }),
    ),
  );
}

/**
 * ctx: { saved:boolean, note:string, check:object|undefined, checking:boolean, sourceNames:Map, handlers }
 * handlers: onBack, onSave, onCheck, onNote, toast
 */
export function renderDetail(pane, record, ctx) {
  const { handlers } = ctx;
  const href = safeUrl(record.url);
  const found = (record.found_in ?? []).map((id) => ctx.sourceNames.get(id) ?? id);
  const when = [record.date || (record.year ? String(record.year) : ""), record.container, record.publisher].filter(Boolean).join(" · ");

  const box = el("div", { class: "detail" });

  box.append(
    el("button", { class: "btn small back", type: "button", onclick: handlers.onBack }, icon("back"), "results"),
    el(
      "div",
      { class: "d-head" },
      thumb(record, true),
      el(
        "div",
        {},
        el("h2", { text: record.title }),
        record.authors?.length ? el("p", { text: record.authors.slice(0, 5).join(", ") }) : null,
        when ? el("p", { text: when }) : null,
        el("div", { class: "found" }, kindBadge(record), el("span", { text: `found in: ${found.join(", ") || "one database"}` })),
      ),
    ),
    el(
      "div",
      { class: "d-actions" },
      href ? el("a", { class: "btn primary", href, target: "_blank", rel: "noopener noreferrer" }, icon("external"), "open source", el("span", { class: "sr-only", text: " (new tab)" })) : null,
      el("button", { class: "btn", type: "button", "aria-pressed": String(ctx.saved), onclick: () => handlers.onSave(record) }, icon("star"), ctx.saved ? "saved" : "save to bibliography"),
      el("button", { class: "btn", type: "button", disabled: ctx.checking, "aria-busy": ctx.checking ? "true" : false, onclick: () => handlers.onCheck(record) }, icon("link"), ctx.checking ? "checking…" : "check the link"),
    ),
  );

  if (ctx.check) box.append(linkBox(ctx.check));

  if (record.description) {
    box.append(el("section", { class: "box" }, el("h3", { text: "about" }), el("p", { text: record.description })));
  }

  const reasons = record.kind?.reasons ?? [];
  box.append(
    el(
      "section",
      { class: "box" },
      el("h3", {}, "primary or secondary? ", kindBadge(record)),
      el("p", { text: kindHint(record.kind?.label) }),
      reasons.length ? el("ul", {}, reasons.map((r) => el("li", { class: "plain", text: r }))) : null,
      el("p", { class: "small", text: "this is a best guess. read the source to be sure." }),
    ),
  );

  const factors = record.trust?.factors ?? [];
  const flags = record.trust?.flags ?? [];
  box.append(
    el(
      "section",
      { class: "box" },
      el("h3", {}, "trust score ", ring(record.trust?.score, true)),
      el(
        "ul",
        {},
        factors.map((f) =>
          el("li", {}, el("span", { text: f.label }), el("span", { class: `pts ${f.points >= 0 ? "plus" : "minus"}`, text: f.points >= 0 ? `+${f.points}` : `${f.points}` })),
        ),
      ),
      flags.map((f) => el("p", { class: "flag" }, icon("alert"), f)),
    ),
  );

  box.append(
    el(
      "section",
      { class: "box" },
      el("h3", { text: "citation" }),
      STYLES.map((s) => citeRow(s, record.cite?.[s] ?? "", handlers.toast)),
      el("p", { class: "small", text: "check capitalization and the publisher before you hand it in. database info isn't always perfect." }),
    ),
  );

  if (ctx.saved) {
    const id = `note-${keyFor(record).replace(/[^a-z0-9]/gi, "").slice(0, 20)}`;
    box.append(
      el(
        "section",
        { class: "box" },
        el("label", { class: "box-label", for: id }, el("h3", { text: "your annotation" })),
        el("textarea", { id, maxlength: String(MAX_NOTE), placeholder: "what is it, and how did it help your project?", oninput: (e) => handlers.onNote(record, e.currentTarget.value) }, ctx.note),
        el("p", { class: "small", text: "two or three sentences is plenty." }),
      ),
    );
  }

  const foot = [];
  if (record.citations > 0) foot.push(el("span", { text: `cited by ${record.citations} other works` }));
  if (record.doi) foot.push(el("span", { text: `doi ${record.doi}` }));
  if (foot.length) box.append(el("div", { class: "d-foot" }, foot));

  pane.replaceChildren(box);
}

function citeRow(style, text, toast) {
  return el(
    "div",
    { class: "cite-row" },
    el(
      "div",
      { class: "cite-top" },
      el("span", { text: STYLE_NAMES[style].toLowerCase() }),
      el(
        "button",
        {
          class: "btn small",
          type: "button",
          disabled: !text,
          onclick: async () => toast((await copyRich({ html: `<p>${citationHtml(text)}</p>`, text: plainText(text) })) ? "copied. paste it into your doc." : "couldn't copy. select the text and copy it by hand."),
        },
        icon("copy"),
        "copy",
      ),
    ),
    text ? el("p", { class: "citation" }, richText(text, italicRuns)) : el("p", { class: "small", text: "we couldn't build one for this. open the source and add the details yourself." }),
  );
}

function linkBox(v) {
  const d = describeCheck(v);
  const note = el("p", { class: `check-result ${d.tone}` }, icon(d.tone === "good" ? "check" : "alert"));
  const text = el("span", { text: d.text });
  note.append(text);
  if (d.wayback?.url) text.append(" ", el("a", { href: d.wayback.url, target: "_blank", rel: "noopener noreferrer" }, d.wayback.text));
  else if (v?.ok !== false) text.append(" no saved copy on the wayback machine yet.");
  return el("section", { class: "box", role: "status" }, el("h3", { text: "link check" }), note);
}

export { mediaLabel };
