import test from "node:test";
import assert from "node:assert/strict";
import * as bib from "../public/lib/bib.js";

const rec = (over = {}) => ({
  title: "Thirteen Days Revisited",
  url: "https://www.loc.gov/item/abc123/?utm_source=x#frag",
  authors: ["Ana Lopez"],
  year: 2004,
  media: "article",
  source: "Library of Congress",
  kind: { label: "secondary" },
  cite: { mla: 'Lopez, Ana. “Thirteen Days Revisited.” *Journal*, 2004.', chicago: 'Lopez, Ana. “Thirteen Days Revisited.” *Journal* (2004).' },
  ...over,
});

test("the same work gets the same key however it was found", () => {
  const a = bib.keyFor(rec());
  assert.equal(a, bib.keyFor(rec({ url: "http://loc.gov/item/abc123" })));
  assert.equal(bib.keyFor(rec({ doi: "10.1/ABC" })), bib.keyFor(rec({ doi: "10.1/abc", url: "https://other.org" })));
  assert.notEqual(a, bib.keyFor(rec({ url: "https://www.loc.gov/item/zzz/" })));
  assert.match(bib.keyFor({ title: "No Link", year: 1999 }), /^t:no link\|1999$/);
});

test("saving twice keeps one copy", () => {
  let items = bib.add([], rec());
  items = bib.add(items, rec({ url: "https://loc.gov/item/abc123" }));
  assert.equal(items.length, 1);
});

test("primary kinds start in the primary group", () => {
  assert.equal(bib.add([], rec({ kind: { label: "primary" } }))[0].group, "primary");
  assert.equal(bib.add([], rec({ kind: { label: "likely_primary" } }))[0].group, "primary");
  assert.equal(bib.add([], rec({ kind: { label: "tertiary" } }))[0].group, "secondary");
});

test("only the group and the note can be edited", () => {
  let items = bib.add([], rec());
  const key = items[0].key;
  items = bib.update(items, key, { group: "primary", note: "Useful for context.", title: "Hacked", key: "x" });
  assert.equal(items[0].group, "primary");
  assert.equal(items[0].note, "Useful for context.");
  assert.equal(items[0].record.title, "Thirteen Days Revisited");
  assert.equal(items[0].key, key);
  assert.equal(bib.update(items, key, { group: "nonsense" })[0].group, "primary");
  assert.equal(bib.update(items, key, { note: "x".repeat(5000) })[0].note.length, bib.MAX_NOTE);
});

test("remove deletes by key", () => {
  const items = bib.add([], rec());
  assert.deepEqual(bib.remove(items, items[0].key), []);
});

test("sorting ignores quotes, italics and leading articles", () => {
  assert.equal(bib.sortKey("“The Great Depression.” *Journal*"), "great depression.” journal");
  assert.equal(bib.sortKey("*A Tale of Two Cities*"), "tale of two cities");
  let items = [];
  items = bib.add(items, rec({ title: "Z", url: "https://a.org/1", cite: { mla: "Zimmer, Hans. Z.", chicago: "" } }));
  items = bib.add(items, rec({ title: "A", url: "https://a.org/2", cite: { mla: "Adams, John. A.", chicago: "" } }));
  const g = bib.grouped(items, "mla");
  assert.deepEqual(g.secondary.map((i) => i.record.title), ["A", "Z"]);
});

test("text export has headings, citations and indented notes", () => {
  let items = bib.add([], rec({ kind: { label: "primary" }, title: "Letter", url: "https://a.org/l", cite: { mla: "Kennedy, John. *Letter*. 1962.", chicago: "" } }));
  items = bib.update(items, items[0].key, { note: "Shows the\n  president's view." });
  items = bib.add(items, rec());
  const t = bib.toText(items, "mla");
  assert.ok(t.startsWith("Annotated Bibliography\n\nPrimary Sources\n\nKennedy, John. Letter. 1962.\n    Shows the president's view.\n"));
  assert.ok(t.includes("Secondary Sources"));
  assert.ok(!t.includes("*"));
  assert.equal(bib.toText([], "mla"), "");
});

test("html export keeps italics, escapes everything and uses hanging indents", () => {
  let items = bib.add([], rec({ cite: { mla: "Lee. *<b>Bold</b>*. 2000.", chicago: "" } }));
  items = bib.update(items, items[0].key, { note: "Quote: <script>x</script>" });
  const h = bib.toHtml(items, "mla");
  assert.ok(h.includes("<em>&lt;b&gt;Bold&lt;/b&gt;</em>"));
  assert.ok(h.includes("&lt;script&gt;"));
  assert.ok(!h.includes("<script>"));
  assert.ok(h.includes("text-indent:-0.5in"));
  assert.equal(bib.toHtml([], "mla"), "");
});

test("a backup round trips", () => {
  let items = bib.add([], rec());
  items = bib.update(items, items[0].key, { note: "n", group: "primary" });
  const back = bib.parseBackup(bib.toJson(items));
  assert.equal(back.length, 1);
  assert.equal(back[0].note, "n");
  assert.equal(back[0].group, "primary");
  assert.equal(back[0].record.title, "Thirteen Days Revisited");
});

test("bad backups are refused in plain words", () => {
  for (const bad of ["", "not json", "{}", '{"app":"other","items":[]}', '{"app":"nhd-source-finder"}']) {
    assert.throws(() => bib.parseBackup(bad), /doesn't look like a Source Finder backup/);
  }
});

test("untrusted data is cleaned on the way in", () => {
  const dirty = [
    { key: "a", group: "weird", note: "x".repeat(9000), record: { title: "Ok", url: "javascript:alert(1)", cite: { mla: "m", chicago: "c", extra: 1 }, evil: "<img>" } },
    { key: "a", record: { title: "Duplicate key" } },
    { key: "b", record: { title: "" } },
    null,
    "string",
    { record: null },
  ];
  const clean = bib.validateItems(dirty);
  assert.equal(clean.length, 1);
  assert.equal(clean[0].record.url, "");
  assert.equal(clean[0].group, "secondary");
  assert.equal(clean[0].note.length, bib.MAX_NOTE);
  assert.equal(clean[0].record.evil, undefined);
  assert.deepEqual(bib.validateItems("nope"), []);
});

test("merging a backup never overwrites what's already there", () => {
  const mine = bib.update(bib.add([], rec()), bib.keyFor(rec()), { note: "mine" });
  const theirs = bib.validateItems([{ key: mine[0].key, note: "theirs", record: rec() }, { key: "new", record: rec({ title: "New one", url: "https://b.org/x" }) }]);
  const merged = bib.merge(mine, theirs);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].note, "mine");
});

test("storage failures are survivable", () => {
  const broken = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); } };
  assert.deepEqual(bib.load(broken), []);
  assert.equal(bib.save(broken, []), false);
  const mem = new Map();
  const ok = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const items = bib.add([], rec());
  assert.equal(bib.save(ok, items), true);
  assert.equal(bib.load(ok).length, 1);
});
