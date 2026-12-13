// The bibliography: saving sources, sorting them into primary and secondary, and exporting.
// Pure data in, pure data out (no DOM), so it can be tested on its own.

import { plainText, citationHtml, safeUrl } from "./format.js";

export const STORAGE_KEY = "nsf.bibliography.v1";
export const MAX_ITEMS = 300;
export const MAX_NOTE = 2000;
export const STYLES = ["mla", "chicago"];
export const STYLE_NAMES = { mla: "MLA 9", chicago: "Chicago" };
export const GROUP_NAMES = { primary: "Primary Sources", secondary: "Secondary Sources" };

const clip = (v, n) => (typeof v === "string" ? v.slice(0, n) : "");
const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function normUrl(url) {
  try {
    const u = new URL(url);
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) if (/^utm_/.test(k) || k === "fbclid" || k === "gclid") u.searchParams.delete(k);
    return (u.hostname.replace(/^www\./, "") + u.pathname.replace(/\/+$/, "") + u.search).toLowerCase();
  } catch {
    return "";
  }
}

/** Two results that are the same work get the same key, so a source can't be saved twice. */
export function keyFor(record) {
  if (record.doi) return `doi:${String(record.doi).toLowerCase().trim()}`;
  const u = normUrl(record.url);
  if (u) return `url:${u}`;
  return `t:${norm(record.title)}|${record.year ?? ""}`;
}

export function defaultGroup(kindLabel) {
  return kindLabel === "primary" || kindLabel === "likely_primary" ? "primary" : "secondary";
}

/** Keep only what the bibliography needs, so storage stays small. */
export function slim(record) {
  return {
    title: clip(record.title, 500),
    url: clip(record.url, 2048),
    authors: Array.isArray(record.authors) ? record.authors.slice(0, 12).map((a) => clip(a, 120)) : [],
    year: Number.isInteger(record.year) ? record.year : null,
    publisher: clip(record.publisher, 200) || null,
    container: clip(record.container, 200) || null,
    media: clip(record.media, 20) || "other",
    source: clip(record.source, 80),
    kind: clip(record.kind?.label ?? record.kind, 20) || "unclear",
    cite: { mla: clip(record.cite?.mla, 2000), chicago: clip(record.cite?.chicago, 2000) },
  };
}

export function makeItem(record, now = Date.now()) {
  const s = slim(record);
  return { key: keyFor(record), savedAt: now, group: defaultGroup(s.kind), note: "", record: s };
}

export const has = (items, key) => items.some((i) => i.key === key);

export function add(items, record, now = Date.now()) {
  const item = makeItem(record, now);
  if (has(items, item.key) || items.length >= MAX_ITEMS) return items;
  return [...items, item];
}

export const remove = (items, key) => items.filter((i) => i.key !== key);

/** Change an item's group or note. Nothing else can be edited. */
export function update(items, key, patch) {
  return items.map((i) => {
    if (i.key !== key) return i;
    const next = { ...i };
    if (patch.group === "primary" || patch.group === "secondary") next.group = patch.group;
    if (typeof patch.note === "string") next.note = patch.note.slice(0, MAX_NOTE);
    return next;
  });
}

/** Alphabetical the way a bibliography wants it: ignore quotes, italics and leading A/An/The. */
export function sortKey(citation) {
  return plainText(citation)
    .toLowerCase()
    .replace(/^[^a-z0-9]+/, "")
    .replace(/^(a|an|the) /, "");
}

export function citationFor(item, style) {
  return item.record.cite[style] || item.record.cite.mla || item.record.title;
}

export function grouped(items, style = "mla") {
  const byName = (a, b) => sortKey(citationFor(a, style)).localeCompare(sortKey(citationFor(b, style)));
  return {
    primary: items.filter((i) => i.group === "primary").sort(byName),
    secondary: items.filter((i) => i.group === "secondary").sort(byName),
  };
}

export function toText(items, style = "mla") {
  const g = grouped(items, style);
  const out = [];
  for (const name of ["primary", "secondary"]) {
    if (!g[name].length) continue;
    out.push(GROUP_NAMES[name], "");
    for (const item of g[name]) {
      out.push(plainText(citationFor(item, style)));
      if (item.note.trim()) out.push("    " + item.note.trim().replace(/\s*\n\s*/g, " "));
      out.push("");
    }
  }
  return out.length ? ["Annotated Bibliography", "", ...out].join("\n").trimEnd() + "\n" : "";
}

/** HTML with hanging indents, made to paste straight into Google Docs or Word. */
export function toHtml(items, style = "mla") {
  const g = grouped(items, style);
  const parts = ["<h1>Annotated Bibliography</h1>"];
  let any = false;
  for (const name of ["primary", "secondary"]) {
    if (!g[name].length) continue;
    any = true;
    parts.push(`<h2>${GROUP_NAMES[name]}</h2>`);
    for (const item of g[name]) {
      parts.push(`<p style="margin:0 0 0 0.5in;text-indent:-0.5in">${citationHtml(citationFor(item, style))}</p>`);
      if (item.note.trim()) parts.push(`<p style="margin:0 0 12pt 0.5in">${citationHtml(item.note.trim().replace(/\*/g, ""))}</p>`);
      else parts.push('<p style="margin:0 0 12pt 0"></p>');
    }
  }
  return any ? parts.join("\n") : "";
}

export function toJson(items, now = new Date()) {
  return JSON.stringify({ app: "nhd-source-finder", version: 1, exported: now.toISOString(), items }, null, 2);
}

/** Make sure whatever came out of storage or a backup file is the shape we expect. */
export function validateItems(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const r of raw) {
    if (out.length >= MAX_ITEMS) break;
    if (!r || typeof r !== "object" || !r.record || typeof r.record !== "object") continue;
    const rec = slim(r.record);
    if (!rec.title) continue;
    if (rec.url && !safeUrl(rec.url)) rec.url = "";
    const key = typeof r.key === "string" && r.key ? r.key.slice(0, 300) : keyFor(rec);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      savedAt: Number.isFinite(r.savedAt) ? r.savedAt : Date.now(),
      group: r.group === "primary" ? "primary" : "secondary",
      note: clip(r.note, MAX_NOTE),
      record: rec,
    });
  }
  return out;
}

export function parseBackup(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("That file doesn't look like a Source Finder backup.");
  }
  if (data?.app !== "nhd-source-finder" || !Array.isArray(data.items)) {
    throw new Error("That file doesn't look like a Source Finder backup.");
  }
  return validateItems(data.items);
}

/** Bring in a backup without overwriting anything already saved. */
export function merge(existing, incoming) {
  const keys = new Set(existing.map((i) => i.key));
  const room = Math.max(0, MAX_ITEMS - existing.length);
  return [...existing, ...incoming.filter((i) => !keys.has(i.key)).slice(0, room)];
}

export function load(storage) {
  try {
    return validateItems(JSON.parse(storage.getItem(STORAGE_KEY) || "[]"));
  } catch {
    return [];
  }
}

/** Returns false if the browser wouldn't let us save (private mode, full, or locked down by a school). */
export function save(storage, items) {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(items));
    return true;
  } catch {
    return false;
  }
}
