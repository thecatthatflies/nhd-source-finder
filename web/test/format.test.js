import test from "node:test";
import assert from "node:assert/strict";
import {
  kindLabel, kindTone, trustWord, italicRuns, plainText, escapeHtml, citationHtml, hostOf, safeUrl, metaLine, describeCheck, plural, mediaLabel, rowMeta, ringTone, mediaIcon,
} from "../public/lib/format.js";

test("a row's second line reads like a citation stub", () => {
  assert.equal(rowMeta({ authors: ["Ada Lovelace", "Charles Babbage"], year: 1843, container: "Taylor's Scientific Memoirs" }), "Ada Lovelace et al. · 1843 · Taylor's Scientific Memoirs");
  assert.equal(rowMeta({ authors: [], date: "1956-01-01", publisher: "Library of Congress" }), "1956-01-01 · Library of Congress");
  assert.equal(rowMeta({}), "");
});

test("the trust ring changes colour at the same points as the mac app", () => {
  assert.deepEqual([70, 65, 64, 45, 44, 25, 24, 0].map(ringTone), ["good", "good", "okay", "okay", "mixed", "mixed", "careful", "careful"]);
});

test("every kind of media has an icon", () => {
  for (const m of ["book", "article", "newspaper", "image", "audio", "video", "map", "manuscript", "web", "reference", "other", "nonsense"]) assert.ok(mediaIcon(m));
});

test("kind labels are plain English", () => {
  assert.equal(kindLabel("primary"), "primary source");
  assert.equal(kindLabel("likely_primary"), "probably primary");
  assert.equal(kindLabel("nonsense"), "not sure yet");
  assert.equal(kindTone("primary"), "primary");
  assert.equal(kindTone("likely_primary"), "primary");
  assert.equal(kindTone("secondary"), "secondary");
  assert.equal(kindTone("tertiary"), "neutral");
});

test("trust words follow the thresholds", () => {
  assert.equal(trustWord(90).word, "strong");
  assert.equal(trustWord(75).word, "strong");
  assert.equal(trustWord(74).word, "good");
  assert.equal(trustWord(55).word, "good");
  assert.equal(trustWord(54).word, "mixed");
  assert.equal(trustWord(35).word, "mixed");
  assert.equal(trustWord(34).word, "be careful");
  assert.equal(trustWord(undefined).word, "be careful");
});

test("italic markers become runs", () => {
  assert.deepEqual(italicRuns("A *Book Title*. Press, 2012."), [
    { text: "A ", italic: false },
    { text: "Book Title", italic: true },
    { text: ". Press, 2012.", italic: false },
  ]);
  assert.deepEqual(italicRuns("no italics"), [{ text: "no italics", italic: false }]);
  assert.deepEqual(italicRuns(""), []);
});

test("plain text drops the markers", () => {
  assert.equal(plainText("Smith. *Title*. Press."), "Smith. Title. Press.");
  assert.equal(plainText(null), "");
});

test("citation html escapes before it emphasizes", () => {
  assert.equal(citationHtml('Lee. *<script>alert(1)</script>*. "Q" & A'), 'Lee. <em>&lt;script&gt;alert(1)&lt;/script&gt;</em>. &quot;Q&quot; &amp; A');
  assert.equal(escapeHtml("<a href='x'>"), "&lt;a href=&#39;x&#39;&gt;");
});

test("hostOf and safeUrl", () => {
  assert.equal(hostOf("https://www.loc.gov/item/123"), "loc.gov");
  assert.equal(hostOf("nope"), "");
  assert.equal(safeUrl("https://example.org/a"), "https://example.org/a");
  assert.equal(safeUrl("http://example.org/"), "http://example.org/");
  assert.equal(safeUrl("javascript:alert(1)"), null);
  assert.equal(safeUrl("data:text/html,hi"), null);
  assert.equal(safeUrl("not a url"), null);
});

test("meta line shows place, year and type", () => {
  assert.equal(metaLine({ container: "The Evening Star", year: 1962, media: "newspaper", source: "Chronicling America" }), "The Evening Star · 1962 · newspaper");
  assert.equal(metaLine({ source: "Library of Congress", media: "image" }), "Library of Congress · image");
  assert.equal(mediaLabel("whatever"), "source");
});

test("link check summaries", () => {
  assert.equal(describeCheck({ ok: true, live: true }).tone, "good");
  const moved = describeCheck({ ok: true, live: true, redirected: true, final_url: "https://www.example.org/new", https: true });
  assert.ok(moved.text.includes("example.org"));
  assert.ok(describeCheck({ ok: true, live: true, https: false }).text.includes("isn't encrypted"));
  const dead = describeCheck({ ok: true, live: false, status: 404, wayback: { available: true, url: "http://web.archive.org/x" } });
  assert.equal(dead.tone, "careful");
  assert.equal(dead.wayback.url, "http://web.archive.org/x");
  assert.equal(describeCheck({ ok: true, live: false, error: "that link points somewhere private, so we skipped it." }).text, "that link points somewhere private, so we skipped it.");
  assert.equal(describeCheck(null).tone, "careful");
});

test("plural", () => {
  assert.equal(plural(1, "source", "sources"), "1 source");
  assert.equal(plural(0, "source", "sources"), "0 sources");
  assert.equal(plural(12, "source", "sources"), "12 sources");
});
