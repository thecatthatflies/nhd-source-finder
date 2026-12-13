// Tiny helpers for building DOM safely. Text always goes in as text, never as HTML.

const SVG_NS = "http://www.w3.org/2000/svg";

export function el(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : String(v));
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    node.append(typeof kid === "object" && "nodeType" in kid ? kid : document.createTextNode(String(kid)));
  }
  return node;
}

/** An icon from the sprite in app.html. */
export function icon(name, extra = "") {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", `icon ${extra}`.trim());
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const use = document.createElementNS(SVG_NS, "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}

/** Text with *italic* markers turned into <em>, built without innerHTML. */
export function richText(text, italicRuns) {
  const frag = document.createDocumentFragment();
  for (const run of italicRuns(String(text ?? ""))) {
    frag.append(run.italic ? el("em", { text: run.text }) : document.createTextNode(run.text));
  }
  return frag;
}
