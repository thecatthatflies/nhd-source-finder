// Turning engine data into words a student would use. No DOM in here, so it can be tested.

const KIND_LABELS = {
  primary: "primary source",
  likely_primary: "probably primary",
  secondary: "secondary source",
  tertiary: "reference work",
  unclear: "not sure yet",
};

const KIND_SHORT = {
  primary: "primary",
  likely_primary: "likely primary",
  secondary: "secondary",
  tertiary: "reference",
  unclear: "unclear",
};

const KIND_HINTS = {
  primary: "made at the time of your event, by someone who was there or close to it.",
  likely_primary: "looks like it was made around your event. open it to be sure.",
  secondary: "written later by someone looking back on the event.",
  tertiary: "an encyclopedia or summary. fine for background, not for quoting as evidence.",
  unclear: "we can't tell yet. add the years your topic happened and we'll sort it out.",
};

const MEDIA_LABELS = {
  book: "book",
  article: "article",
  newspaper: "newspaper",
  image: "image",
  audio: "audio",
  video: "video",
  map: "map",
  manuscript: "document",
  web: "website",
  reference: "reference",
  dataset: "data",
  other: "source",
};

const MEDIA_ICONS = {
  book: "book",
  article: "doc",
  newspaper: "news",
  image: "photo",
  audio: "audio",
  video: "video",
  map: "map",
  manuscript: "doc",
  web: "globe",
  reference: "book",
  dataset: "doc",
  other: "archive",
};

export function kindLabel(label) {
  return KIND_LABELS[label] ?? KIND_LABELS.unclear;
}

export function kindShort(label) {
  return KIND_SHORT[label] ?? KIND_SHORT.unclear;
}

/** Name of the sprite icon for a kind of media. */
export function mediaIcon(media) {
  return MEDIA_ICONS[media] ?? MEDIA_ICONS.other;
}

/** Colour band for the trust ring: green, yellow, orange or red. */
export function ringTone(score) {
  const n = Number(score) || 0;
  if (n >= 65) return "good";
  if (n >= 45) return "okay";
  if (n >= 25) return "mixed";
  return "careful";
}

/** "author et al. · 1956 · library of congress", for the line under a title. */
export function rowMeta(record) {
  const bits = [];
  const a = record.authors?.[0];
  if (a) bits.push(record.authors.length > 1 ? `${a} et al.` : a);
  const when = record.date || (record.year ? String(record.year) : "");
  if (when) bits.push(when);
  const where = record.container || record.publisher;
  if (where) bits.push(where);
  return bits.join(" · ");
}

export function kindHint(label) {
  return KIND_HINTS[label] ?? KIND_HINTS.unclear;
}

/** CSS class suffix for a kind label. */
export function kindTone(label) {
  if (label === "primary" || label === "likely_primary") return "primary";
  if (label === "secondary") return "secondary";
  return "neutral";
}

export function mediaLabel(media) {
  return MEDIA_LABELS[media] ?? MEDIA_LABELS.other;
}

/** { word, tone } for a trust score from 0 to 100. */
export function trustWord(score) {
  const n = Number(score) || 0;
  if (n >= 75) return { word: "strong", tone: "good" };
  if (n >= 55) return { word: "good", tone: "okay" };
  if (n >= 35) return { word: "mixed", tone: "mixed" };
  return { word: "be careful", tone: "careful" };
}

/** Split text on *italic* markers (the engine's citation format) into plain and italic runs. */
export function italicRuns(text) {
  const runs = [];
  const re = /\*([^*]+)\*/g;
  let last = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) runs.push({ text: text.slice(last, m.index), italic: false });
    runs.push({ text: m[1], italic: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) runs.push({ text: text.slice(last), italic: false });
  return runs;
}

export function plainText(text) {
  return String(text ?? "").replace(/\*([^*]+)\*/g, "$1");
}

export function escapeHtml(text) {
  return String(text ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/** Citation as safe HTML: escaped text with italics. */
export function citationHtml(text) {
  return italicRuns(String(text ?? ""))
    .map((r) => (r.italic ? `<em>${escapeHtml(r.text)}</em>` : escapeHtml(r.text)))
    .join("");
}

/** "www.loc.gov" from a full link, or an empty string. */
export function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** Only ever let http and https links into href attributes. */
export function safeUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

/** One line of context under a title: where it's from, when, and what it is. */
export function metaLine(record) {
  const bits = [];
  const place = record.container || record.publisher || record.source;
  if (place) bits.push(place);
  if (record.year) bits.push(String(record.year));
  bits.push(mediaLabel(record.media));
  return bits.join(" · ");
}

/** A friendly summary of what the link check found. */
export function describeCheck(v) {
  if (!v || v.ok === false) return { tone: "careful", text: v?.error || "couldn't check this link right now. try again in a minute." };
  const wayback = v.wayback?.available ? { url: safeUrl(v.wayback.url), text: "saved copy on the wayback machine" } : null;
  if (v.live === true) {
    const moved = v.redirected && v.final_url ? ` it sends you to ${hostOf(v.final_url) || "another page"}.` : "";
    const secure = v.https === false ? " the page isn't encrypted, so don't type anything private into it." : "";
    return { tone: "good", text: `the link works.${moved}${secure}`, wayback };
  }
  if (v.error) return { tone: "careful", text: v.error, wayback };
  if (v.status) return { tone: "careful", text: "this link doesn't work anymore. use the saved copy if there is one.", wayback };
  return { tone: "mixed", text: "couldn't tell if this link works.", wayback };
}

export function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}
