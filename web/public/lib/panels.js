// The two dialogs: citing one source, and the bibliography.

import { el, icon, richText } from "./dom.js";
import * as bib from "./bib.js";
import { italicRuns, plainText, citationHtml, kindLabel, plural } from "./format.js";
import { copyRich, download, pickFile } from "./clipboard.js";

function header(id, title, dialog) {
  return el(
    "div",
    { class: "dlg-head" },
    el("h2", { id, text: title }),
    el("button", { class: "icon-btn", type: "button", "aria-label": "Close", onclick: () => dialog.close() }, icon("close")),
  );
}

function styleTabs(current, onPick) {
  return el(
    "div",
    { class: "tabs", role: "group", "aria-label": "Citation style" },
    bib.STYLES.map((s) => el("button", { type: "button", "aria-pressed": String(s === current), onclick: () => onPick(s) }, bib.STYLE_NAMES[s])),
  );
}

/** Show the MLA and Chicago citation for one result. */
export function openCite(dialog, record, ctx) {
  const key = bib.keyFor(record);
  const draw = () => {
    const style = ctx.getStyle();
    const text = record.cite?.[style] || "";
    const saved = ctx.isSaved(key);
    dialog.replaceChildren(
      header("cite-title", "Cite this source", dialog),
      el(
        "div",
        { class: "dlg-body" },
        styleTabs(style, (s) => {
          ctx.setStyle(s);
          draw();
        }),
        text
          ? el("p", { class: "citation" }, richText(text, italicRuns))
          : el("p", { class: "bib-note", text: "We couldn't build a citation for this one. Open the source and add the details yourself." }),
        el("p", { class: "bib-note", text: "Check this against the source before you hand it in. Sites and databases don't always list the author or date clearly." }),
      ),
      el(
        "div",
        { class: "dlg-foot" },
        el(
          "button",
          {
            class: "btn primary",
            type: "button",
            disabled: !text,
            onclick: async () => ctx.toast((await copyRich({ html: `<p>${citationHtml(text)}</p>`, text: plainText(text) })) ? "Copied. Paste it into your doc." : "Couldn't copy. Select the text and copy it by hand."),
          },
          icon("copy"),
          "Copy citation",
        ),
        el(
          "button",
          { class: "btn quiet", type: "button", "aria-pressed": String(saved), onclick: () => { ctx.onSave(record); draw(); } },
          icon("bookmark"),
          saved ? "Saved to bibliography" : "Save to bibliography",
        ),
      ),
    );
  };
  draw();
  dialog.showModal();
}

/**
 * The bibliography sheet. Notes are edited in place (no redraw, so typing never loses focus).
 * ctx: { getItems, getStyle, setStyle, onGroup, onNote, onRemove, onImport, toast, persistOk, print }
 */
export function openBibliography(dialog, ctx) {
  const draw = () => {
    const items = ctx.getItems();
    const style = ctx.getStyle();
    const g = bib.grouped(items, style);

    const body = el("div", { class: "dlg-body" });
    if (!items.length) {
      body.append(
        el("p", { class: "lede", text: "Nothing saved yet. Press Save on any result and it'll show up here, sorted into primary and secondary sources." }),
        el("div", { class: "bib-tools" }, importButton(ctx, draw)),
      );
    } else {
      body.append(
        styleTabs(style, (s) => {
          ctx.setStyle(s);
          draw();
        }),
      );
      if (!ctx.persistOk()) {
        body.append(el("p", { class: "bib-note warn", text: "Your browser isn't letting us remember this list. Download a backup before you leave." }));
      } else {
        body.append(el("p", { class: "bib-note", text: "Saved on this device only. If your school clears the browser when you sign out, download a backup first." }));
      }
      for (const name of ["primary", "secondary"]) {
        if (!g[name].length) continue;
        body.append(
          el(
            "section",
            { class: "bib-group" },
            el("h3", { text: `${bib.GROUP_NAMES[name]} (${g[name].length})` }),
            g[name].map((item) => bibItem(item, style, ctx, draw)),
          ),
        );
      }
    }

    const foot = items.length
      ? el(
          "div",
          { class: "dlg-foot" },
          el(
            "button",
            {
              class: "btn primary",
              type: "button",
              onclick: async () => ctx.toast((await copyRich({ html: bib.toHtml(items, style), text: bib.toText(items, style) })) ? "Copied. Paste it into Google Docs or Word." : "Couldn't copy. Try the download instead."),
            },
            icon("copy"),
            "Copy all",
          ),
          el("button", { class: "btn quiet", type: "button", onclick: () => download("annotated-bibliography.txt", bib.toText(items, style)) }, icon("download"), "Download .txt"),
          el("button", { class: "btn quiet", type: "button", onclick: ctx.print }, icon("print"), "Print"),
          el("button", { class: "btn quiet", type: "button", onclick: () => download("source-finder-backup.json", bib.toJson(items), "application/json") }, icon("download"), "Backup"),
          importButton(ctx, draw),
        )
      : null;

    dialog.replaceChildren(header("bib-title", `My bibliography (${plural(items.length, "source", "sources")})`, dialog), body, foot);
  };
  draw();
  if (!dialog.open) dialog.showModal();
  return draw;
}

function importButton(ctx, redraw) {
  return el(
    "button",
    {
      class: "btn quiet",
      type: "button",
      onclick: async () => {
        const text = await pickFile("application/json,.json");
        if (text == null) return;
        try {
          const added = ctx.onImport(bib.parseBackup(text));
          ctx.toast(added ? `Added ${plural(added, "source", "sources")} from your backup.` : "Everything in that backup is already here.");
          redraw();
        } catch (err) {
          ctx.toast(err.message);
        }
      },
    },
    icon("upload"),
    "Restore backup",
  );
}

function bibItem(item, style, ctx, redraw) {
  const noteId = `note-${item.key.replace(/[^a-z0-9]/gi, "").slice(0, 24)}-${Math.random().toString(36).slice(2, 7)}`;
  const text = bib.citationFor(item, style);
  return el(
    "article",
    { class: "bib-item" },
    el("p", { class: "citation" }, richText(text, italicRuns)),
    el(
      "label",
      { for: noteId },
      "Your annotation",
      el("textarea", {
        id: noteId,
        rows: "3",
        maxlength: String(bib.MAX_NOTE),
        placeholder: "What is it, and how did you use it? Two or three sentences is plenty.",
        oninput: (e) => ctx.onNote(item.key, e.currentTarget.value),
      }, item.note),
    ),
    el(
      "div",
      { class: "row" },
      el(
        "label",
        {},
        "Counts as",
        el(
          "select",
          {
            onchange: (e) => {
              ctx.onGroup(item.key, e.currentTarget.value);
              redraw();
            },
          },
          ["primary", "secondary"].map((g) => el("option", { value: g, selected: item.group === g }, g === "primary" ? "A primary source" : "A secondary source")),
        ),
      ),
      el("span", { class: "bib-note", text: `We rated it: ${kindLabel(item.record.kind)}` }),
      el(
        "button",
        {
          class: "btn quiet small danger",
          type: "button",
          onclick: () => {
            ctx.onRemove(item.key);
            redraw();
          },
        },
        icon("trash"),
        "Remove",
      ),
    ),
  );
}

/** Fill the hidden print area, then print it. */
export function printBibliography(area, items, style) {
  const g = bib.grouped(items, style);
  const nodes = [el("h1", { text: "Annotated Bibliography" })];
  for (const name of ["primary", "secondary"]) {
    if (!g[name].length) continue;
    nodes.push(el("h2", { text: bib.GROUP_NAMES[name] }));
    for (const item of g[name]) {
      nodes.push(el("p", {}, richText(bib.citationFor(item, style), italicRuns)));
      if (item.note.trim()) nodes.push(el("p", { class: "note", text: item.note.trim() }));
    }
  }
  area.replaceChildren(...nodes);
  window.print();
}

