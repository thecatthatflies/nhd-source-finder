// Turning engine data into words a student would use. No DOM in here, so it can be tested.

const KIND_LABELS = {
  primary: "Primary source",
  likely_primary: "Probably primary",
  secondary: "Secondary source",
  tertiary: "Reference work",
  unclear: "Not sure yet",
};

const KIND_HINTS = {
  primary: "Made at the time of your event, by someone who was there or close to it.",
  likely_primary: "Looks like it was made around your event. Open it to be sure.",
  secondary: "Written later by someone looking back on the event.",
  tertiary: "An encyclopedia or summary. Good for background, not for quoting as evidence.",
  unclear: "We can't tell. Add your event's years under Refine to help.",
};

const MEDIA_LABELS = {
  book: "Book",
  article: "Article",
  newspaper: "Newspaper",
  image: "Photo or image",
  audio: "Audio",
  video: "Video",
  map: "Map",
  manuscript: "Letter or manuscript",
  web: "Website",
  reference: "Reference",
  dataset: "Data",
  other: "Source",
};

export function kindLabel(label) {
  return KIND_LABELS[label] ?? KIND_LABELS.unclear;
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
  if (n >= 75) return { word: "Strong", tone: "good" };
  if (n >= 55) return { word: "Good", tone: "okay" };
  if (n >= 35) return { word: "Mixed", tone: "mixed" };
  return { word: "Be careful", tone: "careful" };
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
  if (!v || v.ok === false) return { tone: "careful", text: v?.error || "We couldn't check this link." };
  const wayback = v.wayback?.available ? { url: safeUrl(v.wayback.url), text: "Saved copy on the Wayback Machine" } : null;
  if (v.live === true) {
    const moved = v.redirected && v.final_url ? ` It sends you to ${hostOf(v.final_url) || "another page"}.` : "";
    const secure = v.https === false ? " The page isn't encrypted, so don't type anything private into it." : "";
    return { tone: "good", text: `The link works.${moved}${secure}`, wayback };
  }
  if (v.error) return { tone: "careful", text: v.error, wayback };
  if (v.status) return { tone: "careful", text: "This link isn't working right now (the site said it can't be found or opened).", wayback };
  return { tone: "mixed", text: "We couldn't tell if this link works.", wayback };
}

export function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}
