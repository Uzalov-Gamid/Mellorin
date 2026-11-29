const test = require("node:test");
const assert = require("node:assert/strict");
const trainer = require("../vocabulary.js")({});
const today = "2026-11-29";

function fixture(entries) {
  const dictionary = entries.map(([key, status, added = "20.11.2026"]) =>
    `| ${key} | meaning of ${key} | lesson | ${added} | ${status} |`
  ).join("\n");
  return {
    getAbstractFileByPath: () => ({path: "dictionary.md"}),
    cachedRead: async () => dictionary,
    getMarkdownFiles: () => []
  };
}

const entries = Array.from({length: 23}, (_, i) => ["phrase " + (i + 1), "learning"]);
const keys = cards => cards.map(card => card.key);

test("flashcard batches traverse the whole dictionary once, including learned entries without examples", async () => {
  const vault = fixture([...entries, ["What's next?", "known"]]);
  const seen = [];
  for (const expected of [10, 10, 4, 0]) {
    const deck = await trainer.buildDeck(vault, today, "flashcards", seen);
    assert.equal(deck.length, expected);
    seen.push(...keys(deck));
  }
  assert.equal(new Set(seen).size, 24);
  assert.ok(seen.includes("What's next?"));
});

test("Test and Spelling keep the same ten active words and refill only vacant places", async () => {
  const first = await trainer.buildDeck(fixture(entries), today, "test");
  const existing = keys(first);
  const reversed = [...entries].reverse();
  const spelling = await trainer.buildDeck(fixture(reversed), today, "spelling", [], existing);
  assert.deepEqual(keys(spelling), existing);
  const revised = reversed.map(([key, status]) => [key, key === existing[4] ? "known" : status]);
  const next = await trainer.buildDeck(fixture(revised), today, "test", [], existing);
  assert.deepEqual(keys(next).slice(0, 9), existing.filter(key => key !== existing[4]));
  assert.ok(!existing.includes(next[9].key));
});

test("a due retention check does not displace an active word", async () => {
  const vault = fixture([...entries, ["remember this", "known", "01.01.2026"]]);
  const deck = await trainer.buildDeck(vault, today, "test");
  assert.equal(deck.filter(card => !card.retention).length, 10);
  assert.deepEqual(keys(deck.filter(card => card.retention)), ["remember this"]);
});
