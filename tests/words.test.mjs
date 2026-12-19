import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const WORDS = require("../words.js");
const G = require("../game.js");

test("word list is clean", () => {
  assert.ok(WORDS.length >= 200);
  assert.equal(new Set(WORDS.map(w => w.w)).size, WORDS.length, "no duplicates");
  for (const w of WORDS) {
    assert.match(w.w, /^[a-z]{4,14}$/, w.w);
    assert.ok([1, 2, 3].includes(w.lvl), w.w);
    assert.ok(w.def && w.def.length <= 90 && !w.def.toLowerCase().includes(w.w.slice(0, Math.max(4, w.w.length - 2))), `def gives away ${w.w}`);
    assert.equal((w.s.match(new RegExp(`\\b${w.w}\\b`, "gi")) || []).length, 1, `sentence for ${w.w}`);
  }
});

test("every difficulty can fill a full 5-word game in every mode", () => {
  for (const difficulty of Object.keys(G.DIFFICULTY)) for (let seed = 1; seed < 30; seed++) {
    const g = G.buildGame(WORDS, { perRound: 5, difficulty }, seed);
    assert.equal(g.questions.length, 25);
    assert.equal(new Set(g.questions.map(q => q.word)).size, 25);
    for (const q of g.questions) assert.ok(!JSON.stringify({ ...G.view(q, 0), tiles: null }).toLowerCase().includes(q.word), q.word);
  }
});
