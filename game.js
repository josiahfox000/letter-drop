// Letter Drop rules: building a game, judging answers, scoring and teams. No DOM, no network.
// Browser: window.LDGame. Node tests: module.exports.
(function (root) {

const MODES = {
  starts:   { name: "Starts With",    how: "You get the meaning and the first letter. Type the whole word.", tries: 2, secs: 25 },
  missing:  { name: "Missing Letters", how: "Some letters are missing. Type the whole word.", tries: 2, secs: 25 },
  mystery:  { name: "Mystery Word",    how: "Letters drop in one at a time. The sooner you get it, the more you score.", tries: 3, secs: 40 },
  scramble: { name: "Scramble",        how: "Unscramble the letters. A hint shows up halfway.", tries: 2, secs: 30 },
  spell:    { name: "Spelling Bee",    how: "Listen to the TV, then spell the word. Just like a real bee.", tries: 2, secs: 35 }
};
const ORDER = ["starts", "missing", "mystery", "scramble", "spell"];
const DIFFICULTY = { chill: [1, 1, 2], medium: [1, 2, 2, 3], spicy: [2, 3, 3] };   // levels to draw from, by weight
const TEAMS = [
  { name: "Red", color: "#ff5d6c" }, { name: "Blue", color: "#4fa8ff" },
  { name: "Green", color: "#3ddc97" }, { name: "Gold", color: "#ffc93d" }
];
const VOWELS = new Set("aeiouy");

const norm = s => String(s || "").toLowerCase().replace(/[^a-z]/g, "");

function rng(seed) {   // small seeded random, so tests are repeatable
  let a = seed >>> 0 || 1;
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
function shuffle(arr, rand) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// Letters jumbled so the result never matches the word itself.
function scramble(word, rand) {
  if (new Set(word).size < 2) return word;
  for (let i = 0; i < 20; i++) { const s = shuffle([...word], rand).join(""); if (s !== word) return s; }
  return word.slice(1) + word[0];
}

// Which letters to hide for Missing Letters: about 40%, never the first, vowels and doubled letters first.
function blanks(word, rand) {
  const want = Math.max(1, Math.round(word.length * 0.4));
  const spots = [...word].map((c, i) => ({ i, tricky: VOWELS.has(c) || word[i - 1] === c || word[i + 1] === c, r: rand() }))
    .filter(x => x.i > 0)
    .sort((a, b) => (b.tricky - a.tricky) || (a.r - b.r));
  return spots.slice(0, want).map(x => x.i).sort((a, b) => a - b);
}

const fits = {   // which words suit each mode
  starts: w => w.w.length >= 4,
  missing: w => w.w.length >= 5,
  mystery: w => w.w.length >= 5 && w.w.length <= 12,
  scramble: w => w.w.length >= 5 && w.w.length <= 9 && !w.noScramble,   // noScramble: the jumble also spells another word
  spell: w => true
};

// Picks the words and builds every question. opts: { modes, perRound, difficulty, slow, avoid }
function buildGame(words, opts = {}, seed = Date.now()) {
  const rand = rng(seed);
  const modes = (opts.modes?.length ? opts.modes : ORDER).filter(m => MODES[m]);
  const perRound = opts.perRound || 4;
  const levels = DIFFICULTY[opts.difficulty] || DIFFICULTY.medium;
  const avoid = new Set(opts.avoid || []);
  const used = new Set();
  const extra = opts.slow ? 15 : 0;
  const questions = [];

  modes.forEach((mode, round) => {
    for (let k = 0; k < perRound; k++) {
      const lvl = levels[Math.floor(rand() * levels.length)];
      const pick = tries => shuffle(words, rand).find(w => !used.has(w.w) && fits[mode](w) && tries(w));
      const w = pick(w => w.lvl === lvl && !avoid.has(w.w)) || pick(w => !avoid.has(w.w)) || pick(() => true);
      if (!w) break;
      used.add(w.w);
      const q = { mode, round, k, word: w.w, alt: w.alt || [], lvl: w.lvl, def: w.def, sent: w.s, tries: MODES[mode].tries, secs: MODES[mode].secs + extra };
      if (mode === "missing") q.hide = blanks(w.w, rand);
      if (mode === "scramble") q.jumble = scramble(w.w, rand);
      if (mode === "mystery") q.order = shuffle([...w.w].map((_, i) => i), rand);
      questions.push(q);
    }
  });
  return { modes, perRound, questions };
}

// The sentence with the word blanked out, so it can be shown without giving the spelling away.
function blankSentence(sent, word) {
  return String(sent).replace(new RegExp(`\\b${word}\\b`, "i"), "_____");
}

// Mystery Word: how many letters have dropped in after `ms`. Always leaves at least 2 hidden.
function revealedCount(q, ms) {
  const max = Math.max(1, q.word.length - 2);
  const every = (q.secs * 1000 * 0.85) / (max + 1);
  return Math.min(max, Math.floor(ms / every));
}
const hintShown = (q, ms) => ms >= q.secs * 500;   // hint (meaning) appears halfway in Mystery Word and Scramble

// What the phones and the TV show for a question at time `ms`. Never contains the answer.
function view(q, ms = 0) {
  const v = { mode: q.mode, len: q.word.length, tries: q.tries, secs: q.secs };
  if (q.mode === "starts") Object.assign(v, { first: q.word[0].toUpperCase(), def: q.def });
  if (q.mode === "missing") Object.assign(v, { tiles: [...q.word].map((c, i) => q.hide.includes(i) ? "" : c.toUpperCase()), def: q.def });
  if (q.mode === "scramble") Object.assign(v, { tiles: [...q.jumble.toUpperCase()], def: hintShown(q, ms) ? q.def : null });
  if (q.mode === "mystery") {
    const shown = new Set(q.order.slice(0, revealedCount(q, ms)));
    Object.assign(v, { tiles: [...q.word].map((c, i) => shown.has(i) ? c.toUpperCase() : ""), def: hintShown(q, ms) ? q.def : null });
  }
  if (q.mode === "spell") Object.assign(v, { def: q.def, sent: blankSentence(q.sent, q.word) });
  return v;
}

// Right answers score 1000 if instant, sliding to 500 at the buzzer.
function points(ms, secs) {
  const f = Math.max(0, Math.min(1, ms / (secs * 1000)));
  return Math.round((1000 - 500 * f) / 10) * 10;
}
const isRight = (text, q) => [q.word, ...(q.alt || [])].some(w => norm(text) === norm(w));

// The host's referee. saved: a snapshot() from before a reload.
function createReferee(game, saved) {
  const qs = game.questions;
  const s = saved?.state ? { ...saved.state } : { phase: "lobby", q: 0, startedAt: 0 };
  let scores = { ...(saved?.scores || {}) };
  let answers = { ...(saved?.answers || {}) };   // for the current question: pid -> { tries, ok, pts, ms }
  let seen = new Set(saved?.seen || []);
  const played = new Set(saved?.played || []);   // everyone who has answered at least once this game
  const cur = () => qs[s.q];
  const roundEnds = i => i + 1 >= qs.length || qs[i + 1].round !== qs[i].round;

  return {
    state: s,
    game,
    question: cur,
    scores: () => scores,
    answers: () => answers,
    start() { if (s.phase === "lobby") Object.assign(s, { phase: "intro", q: 0 }); },
    // intro -> playing; reveal -> next question / standings; standings -> next intro / podium
    next(now = Date.now()) {
      if (s.phase === "intro") { Object.assign(s, { phase: "playing", startedAt: now }); answers = {}; seen = new Set(); return; }
      if (s.phase === "reveal") {
        if (roundEnds(s.q)) { s.phase = "standings"; return; }
        Object.assign(s, { phase: "playing", q: s.q + 1, startedAt: now }); answers = {}; seen = new Set(); return;
      }
      if (s.phase === "standings") {
        if (s.q + 1 >= qs.length) { s.phase = "podium"; return; }
        Object.assign(s, { phase: "intro", q: s.q + 1 });
      }
    },
    end() { if (s.phase === "playing") s.phase = "reveal"; },
    elapsed: (now = Date.now()) => now - s.startedAt,
    timeUp(now = Date.now()) { return s.phase === "playing" && now - s.startedAt >= cur().secs * 1000; },
    // Everyone still playing has either got it or run out of tries.
    allDone(pids) {
      if (s.phase !== "playing" || !pids.length) return false;
      return pids.every(p => answers[p] && (answers[p].ok || answers[p].tries >= cur().tries));
    },
    judge({ key, pid, text, q, now = Date.now() }) {
      if (s.phase !== "playing" || q !== s.q || seen.has(key)) return { type: "ignored" };
      seen.add(key);
      played.add(pid);
      const a = answers[pid] ||= { tries: 0, ok: false, pts: 0, ms: 0 };
      if (a.ok || a.tries >= cur().tries) return { type: "ignored" };
      a.tries++;
      const ms = Math.max(0, now - s.startedAt);
      if (isRight(text, cur())) {
        Object.assign(a, { ok: true, ms, pts: points(ms, cur().secs) });
        scores[pid] = (scores[pid] || 0) + a.pts;
        return { type: "right", pts: a.pts, ms };
      }
      return { type: "wrong", left: cur().tries - a.tries };
    },
    isRoundEnd: () => roundEnds(s.q),
    played: () => played,
    snapshot() { return { state: { ...s }, scores: { ...scores }, answers: JSON.parse(JSON.stringify(answers)), seen: [...seen], played: [...played] }; }
  };
}

// Even teams, shuffled. Returns pid -> team index.
function assignTeams(pids, n, rand = Math.random) {
  const out = {};
  shuffle(pids, rand).forEach((p, i) => { out[p] = i % n; });
  return out;
}
// A late joiner goes on the smallest team.
function smallestTeam(teamOf, n) {
  const sizes = Array(n).fill(0);
  Object.values(teamOf).forEach(t => { if (t < n) sizes[t]++; });
  return sizes.indexOf(Math.min(...sizes));
}

// Highest score first, earlier joiners first on ties; tied scores share a place.
function standings(players, scores) {
  const rows = Object.entries(players || {}).map(([pid, p]) => ({ pid, name: p.name, team: p.team, score: scores?.[pid] ?? p.score ?? 0, joinedAt: p.joinedAt || 0 }))
    .sort((a, b) => b.score - a.score || a.joinedAt - b.joinedAt);
  rows.forEach((r, i) => { r.place = i && r.score === rows[i - 1].score ? rows[i - 1].place : i + 1; });
  return rows;
}
// Team score is the average per member, so a team of 3 can beat a team of 5.
// counted: only these players count toward the average (people who've actually played), so no-shows don't drag a team down.
function teamStandings(players, scores, n, counted) {
  const rows = TEAMS.slice(0, n).map((t, i) => ({ team: i, name: t.name, color: t.color, total: 0, size: 0, active: 0, members: [] }));
  Object.entries(players || {}).forEach(([pid, p]) => {
    const r = rows[p.team]; if (!r) return;
    r.size++; r.members.push(p.name);
    if (counted && !counted.has(pid)) return;
    r.active++; r.total += scores?.[pid] ?? p.score ?? 0;
  });
  rows.forEach(r => { r.score = r.active ? Math.round(r.total / r.active) : 0; });
  rows.sort((a, b) => b.score - a.score);
  rows.forEach((r, i) => { r.place = i && r.score === rows[i - 1].score ? rows[i - 1].place : i + 1; });
  return rows;
}

// Who gets a name: a new player, their own seat back, or "taken" while the owner is online.
// An offline seat with that name ("exists") is only handed over when the person confirms it's them on a new phone,
// so a second "Mom" can't take the first Mom's seat and score by accident.
function resolveClaim(players, uid, name, takeover) {
  const want = String(name || "").trim().toLowerCase();
  for (const [pid, p] of Object.entries(players || {})) {
    if (String(p.name || "").trim().toLowerCase() !== want) continue;
    if (p.uid === uid) return { action: "same", pid };
    if (p.online) return { action: "taken" };
    return takeover ? { action: "reassign", pid } : { action: "exists" };
  }
  return { action: "create", pid: "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) };
}

const api = { MODES, ORDER, TEAMS, DIFFICULTY, norm, rng, shuffle, scramble, blanks, buildGame, blankSentence, revealedCount, hintShown, view, points, isRight,
  createReferee, assignTeams, smallestTeam, standings, teamStandings, resolveClaim };
if (typeof module !== "undefined" && module.exports) module.exports = api; else root.LDGame = api;
})(typeof window !== "undefined" ? window : globalThis);
