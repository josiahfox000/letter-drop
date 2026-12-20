import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const G = require("../game.js");

const WORDS = [
  { w: "rhythm", lvl: 2, def: "A regular pattern of beats.", s: "The drummer kept a steady rhythm." },
  { w: "giraffe", lvl: 1, def: "A tall animal with a long neck.", s: "A giraffe ate from the tree." },
  { w: "necessary", lvl: 2, def: "Needed.", s: "Is all this noise necessary?" },
  { w: "separate", lvl: 2, def: "Apart.", s: "Keep the eggs separate." },
  { w: "calendar", lvl: 1, def: "A chart of days.", s: "Check the calendar." },
  { w: "silhouette", lvl: 3, def: "A dark outline.", s: "Her silhouette filled the window." },
  { w: "pharaoh", lvl: 3, def: "An Egyptian king.", s: "The pharaoh was buried with gold." },
  { w: "bicycle", lvl: 1, def: "A two-wheeled ride.", s: "He rode his bicycle to school." },
  { w: "library", lvl: 1, def: "A place to borrow books.", s: "Meet me at the library." },
  { w: "embarrass", lvl: 2, def: "Make someone feel awkward.", s: "Don't embarrass your brother." },
  { w: "mischievous", lvl: 3, def: "Playfully naughty.", s: "The mischievous cat hid my keys." },
  { w: "sandwich", lvl: 1, def: "Food between two slices of bread.", s: "I packed a sandwich." }
];

test("buildGame makes one round per mode with unique words", () => {
  const g = G.buildGame(WORDS, { perRound: 2 }, 42);
  assert.deepEqual(g.modes, G.ORDER);
  assert.equal(g.questions.length, 10);
  assert.equal(new Set(g.questions.map(q => q.word)).size, 10);
  g.questions.forEach((q, i) => { assert.equal(q.round, Math.floor(i / 2)); assert.equal(q.mode, G.ORDER[q.round]); });
});

test("buildGame respects chosen modes and is repeatable with a seed", () => {
  const a = G.buildGame(WORDS, { modes: ["scramble", "spell"], perRound: 3 }, 7);
  const b = G.buildGame(WORDS, { modes: ["scramble", "spell"], perRound: 3 }, 7);
  assert.deepEqual(a, b);
  assert.deepEqual(a.modes, ["scramble", "spell"]);
  a.questions.filter(q => q.mode === "scramble").forEach(q => {
    assert.ok(q.word.length <= 9);
    assert.notEqual(q.jumble, q.word);
    assert.deepEqual([...q.jumble].sort(), [...q.word].sort());
  });
});

test("slow mode adds time", () => {
  const g = G.buildGame(WORDS, { modes: ["starts"], perRound: 1, slow: true }, 1);
  assert.equal(g.questions[0].secs, G.MODES.starts.secs + 15);
});

test("views never leak the answer", () => {
  const g = G.buildGame(WORDS, { perRound: 2 }, 99);
  for (const q of g.questions) for (const ms of [0, q.secs * 600, q.secs * 1000]) {
    const v = G.view(q, ms);
    const tiles = (v.tiles || []).join("").toLowerCase();
    if (q.mode !== "scramble") assert.notEqual(tiles, q.word, `${q.mode} ${q.word}`);
    assert.ok(!JSON.stringify({ ...v, tiles: null }).toLowerCase().includes(q.word), `${q.mode} leaks ${q.word}`);
  }
});

test("missing letters keeps the first letter and hides about 40%", () => {
  const b = G.blanks("necessary", G.rng(3));
  assert.ok(!b.includes(0));
  assert.equal(b.length, 4);
});

test("mystery word drops letters over time but keeps two hidden", () => {
  const q = { word: "silhouette", secs: 40, order: [...Array(10).keys()] };
  assert.equal(G.revealedCount(q, 0), 0);
  assert.ok(G.revealedCount(q, 20000) > 2);
  assert.equal(G.revealedCount(q, 40000), 8);
});

test("points slide from 1000 to 500", () => {
  assert.equal(G.points(0, 20), 1000);
  assert.equal(G.points(10000, 20), 750);
  assert.equal(G.points(20000, 20), 500);
  assert.equal(G.points(99999, 20), 500);
});

test("answers are judged on letters only, case-insensitive", () => {
  const q = { word: "rhythm", alt: [] };
  assert.ok(G.isRight(" Rhythm ", q));
  assert.ok(!G.isRight("rythm", q));
});

function playthrough() {
  const game = G.buildGame(WORDS, { modes: ["starts", "spell"], perRound: 2 }, 5);
  return { game, ref: G.createReferee(game) };
}

test("referee runs intro, questions, standings and podium", () => {
  const { ref } = playthrough();
  const phases = [];
  ref.start(); phases.push(ref.state.phase);
  let t = 1000;
  while (ref.state.phase !== "podium") {
    if (ref.state.phase === "playing") ref.end(); else ref.next(t += 1000);
    phases.push(`${ref.state.phase}:${ref.state.q}`);
  }
  assert.deepEqual(phases, ["intro", "playing:0", "reveal:0", "playing:1", "reveal:1", "standings:1",
    "intro:2", "playing:2", "reveal:2", "playing:3", "reveal:3", "standings:3", "podium:3"]);
});

test("referee scores right answers by speed and limits tries", () => {
  const { ref } = playthrough();
  ref.start(); ref.next(0);
  const word = ref.question().word, secs = ref.question().secs;
  assert.deepEqual(ref.judge({ key: "a", pid: "p1", text: "nope", q: 0, now: 1000 }), { type: "wrong", left: 1 });
  assert.equal(ref.judge({ key: "a", pid: "p1", text: word, q: 0, now: 1000 }).type, "ignored", "same key twice");
  const r = ref.judge({ key: "b", pid: "p1", text: word, q: 0, now: 0 });
  assert.equal(r.type, "right"); assert.equal(r.pts, 1000);
  assert.equal(ref.judge({ key: "c", pid: "p1", text: word, q: 0, now: 0 }).type, "ignored", "already got it");
  ref.judge({ key: "d", pid: "p2", text: "x", q: 0, now: 0 });
  assert.equal(ref.allDone(["p1", "p2"]), false);
  ref.judge({ key: "e", pid: "p2", text: "y", q: 0, now: 0 });
  assert.equal(ref.judge({ key: "f", pid: "p2", text: word, q: 0, now: 0 }).type, "ignored", "out of tries");
  assert.equal(ref.allDone(["p1", "p2"]), true);
  assert.equal(ref.judge({ key: "g", pid: "p3", text: word, q: 1, now: 0 }).type, "ignored", "wrong question");
  assert.equal(ref.timeUp(secs * 1000 - 1), false);
  assert.equal(ref.timeUp(secs * 1000), true);
  assert.deepEqual(ref.scores(), { p1: 1000 });
});

test("referee survives a reload", () => {
  const { game, ref } = playthrough();
  ref.start(); ref.next(0);
  ref.judge({ key: "a", pid: "p1", text: ref.question().word, q: 0, now: 0 });
  const back = G.createReferee(game, JSON.parse(JSON.stringify(ref.snapshot())));
  assert.equal(back.state.phase, "playing");
  assert.equal(back.scores().p1, 1000);
  assert.equal(back.judge({ key: "a", pid: "p1", text: "x", q: 0, now: 0 }).type, "ignored");
});

test("teams are even and late joiners fill the smallest team", () => {
  const pids = Array.from({ length: 15 }, (_, i) => "p" + i);
  const t = G.assignTeams(pids, 4, G.rng(1));
  const sizes = [0, 0, 0, 0]; Object.values(t).forEach(x => sizes[x]++);
  assert.deepEqual(sizes.sort(), [3, 4, 4, 4]);
  assert.equal(sizes.length, 4);
  const small = G.smallestTeam(t, 4);
  assert.equal(Object.values(t).filter(x => x === small).length, 3);
});

test("team score is the average per member", () => {
  const players = { a: { name: "A", team: 0 }, b: { name: "B", team: 0 }, c: { name: "C", team: 1 } };
  const rows = G.teamStandings(players, { a: 1000, b: 0, c: 900 }, 2);
  assert.equal(rows[0].name, "Blue"); assert.equal(rows[0].score, 900);
  assert.equal(rows[1].score, 500);
  const counted = G.teamStandings(players, { a: 1000, b: 0, c: 900 }, 2, new Set(["a", "c"]));
  assert.equal(counted[0].name, "Red", "no-show b doesn't count"); assert.equal(counted[0].score, 1000);
  assert.deepEqual(counted[0].members, ["A", "B"]);
});

test("words flagged noScramble never get scrambled", () => {
  const words = [{ w: "garden", lvl: 1, def: "d", s: "a garden.", noScramble: true }, { w: "pencil", lvl: 1, def: "d", s: "a pencil." }];
  const g = G.buildGame(words, { modes: ["scramble"], perRound: 2 }, 3);
  assert.deepEqual(g.questions.map(q => q.word), ["pencil"]);
});

test("standings share places on ties", () => {
  const rows = G.standings({ a: { name: "A", joinedAt: 1 }, b: { name: "B", joinedAt: 2 }, c: { name: "C", joinedAt: 3 } }, { a: 5, b: 5, c: 1 });
  assert.deepEqual(rows.map(r => r.place), [1, 1, 3]);
});

test("names: same phone keeps its seat, online names are taken, offline names can be reclaimed", () => {
  const players = { p1: { name: "Mom", uid: "u1", online: true }, p2: { name: "Dad", uid: "u2", online: false } };
  assert.deepEqual(G.resolveClaim(players, "u1", "mom"), { action: "same", pid: "p1" });
  assert.deepEqual(G.resolveClaim(players, "u9", "Mom"), { action: "taken" });
  assert.deepEqual(G.resolveClaim(players, "u9", "Dad"), { action: "exists" }, "asks first");
  assert.deepEqual(G.resolveClaim(players, "u9", "Dad", true), { action: "reassign", pid: "p2" });
  assert.equal(G.resolveClaim(players, "u9", "Kid").action, "create");
});
