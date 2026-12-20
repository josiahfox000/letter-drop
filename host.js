// Letter Drop: the TV. The TV is the referee: it keeps the answers, judges every guess and keeps score.
{
const LD = window.LD, G = LD.G, esc = LD.esc, $ = LD.$;
const SETTINGS_KEY = "ld_settings", RECENT_KEY = "ld_recent";
const DEFAULTS = { teams: 0, difficulty: "medium", perRound: 4, modes: G.ORDER.slice(), slow: false };
let H = null;   // the game this device is hosting

const saveKey = code => "ld_host_" + code;
function save() { if (H) LD.store.set(saveKey(H.code), { settings: H.settings, game: H.game, ref: H.ref.snapshot(), teamOf: H.teamOf }); }
// Run party events one at a time, in the order they arrive.
let queue = Promise.resolve();
const serial = fn => (...a) => { queue = queue.then(() => fn(...a)).catch(e => console.error(e)); };
const now = () => H.relay.serverNow();   // the database's clock, which the phones share
const once = fn => e => { e.currentTarget.disabled = true; fn(); };   // a double tap can't skip a screen
const loading = msg => LD.view(`<section class="panel center"><p class="loading">${esc(msg)}</p></section>`);

// ---------- setup ----------
function hostSetup() {
  if (!LD.configured()) return LD.notSetUp();
  const s = { ...DEFAULTS, ...LD.store.get(SETTINGS_KEY, {}) };
  const seg = (k, opts) => `<div class="seg">${opts.map(([v, l]) =>
    `<button type="button" class="${s[k] === v ? "on" : ""}" data-k="${k}" data-v='${JSON.stringify(v)}'>${esc(l)}</button>`).join("")}</div>`;
  const draw = () => {
    LD.view(`<section class="panel setup"><p class="kicker">Host a game</p><h2>Set up the game</h2>
      <div class="opt"><h3>Play as</h3>${seg("teams", [[0, "Everyone for themselves"], [2, "2 teams"], [3, "3 teams"], [4, "4 teams"]])}</div>
      <div class="opt"><h3>Words</h3>${seg("difficulty", [["chill", "Chill"], ["medium", "Medium"], ["spicy", "Spicy"]])}</div>
      <div class="opt"><h3>Words per round</h3>${seg("perRound", [[3, "3"], [4, "4"], [5, "5"]])}</div>
      <div class="opt"><h3>Rounds</h3><div class="seg wrap">${G.ORDER.map(m =>
        `<button type="button" class="${s.modes.includes(m) ? "on" : ""}" data-mode="${m}">${esc(G.MODES[m].name)}</button>`).join("")}</div></div>
      <div class="opt"><h3>Time</h3>${seg("slow", [[false, "Normal"], [true, "Extra time (+15s)"]])}</div>
      ${s.modes.includes("spell") && !LD.speech.ok ? `<p class="note">This browser can't speak, so the Spelling Bee round will be silent. Turn that round off or host from another device.</p>` : ""}
      <div class="row"><button id="open" class="btn big">Open the room</button><a href="./" class="btn ghost">Back</a></div>
    </section>`);
    document.querySelectorAll("[data-k]").forEach(b => b.addEventListener("click", () => { s[b.dataset.k] = JSON.parse(b.dataset.v); draw(); }));
    document.querySelectorAll("[data-mode]").forEach(b => b.addEventListener("click", () => {
      const m = b.dataset.mode, on = s.modes.includes(m);
      if (on && s.modes.length === 1) return;
      s.modes = on ? s.modes.filter(x => x !== m) : G.ORDER.filter(x => x === m || s.modes.includes(x));
      draw();
    }));
    $("open").addEventListener("click", () => createParty(s));
  };
  draw();
}

async function createParty(s) {
  LD.store.set(SETTINGS_KEY, s);
  loading("Opening the room…");
  const recent = LD.store.get(RECENT_KEY, []);
  const game = G.buildGame(window.LD_WORDS || [], { ...s, avoid: recent });
  let relay, code;
  try {
    relay = await LD.relay();
    for (let i = 0; i < 6 && !code; i++) {
      const c = LD.newCode();
      try { await relay.createRoom(c, game.questions.length, { game: "letter", phase: "lobby", song: 0 }); code = c; }
      catch (e) { if (e.message !== "exists") throw e; }
    }
    if (!code) throw new Error("Couldn't find a free room code. Try again.");
  } catch (e) { return LD.home(e.message); }
  relay.cleanupOldRooms();
  LD.store.set(RECENT_KEY, [...game.questions.map(q => q.word), ...recent].slice(0, 150));
  teardown();
  H = { code, relay, settings: s, game, ref: G.createReferee(game), teamOf: {}, players: {}, fresh: {}, wasOnline: {}, offs: [] };
  history.replaceState(null, "", "#host=" + code);
  save(); listen(); render();
}

// ---------- resume after a reload ----------
async function hostResume(code) {
  if (H?.code === code) return render();
  if (!LD.configured()) return LD.notSetUp();
  const s = LD.store.get(saveKey(code));
  if (!s) return LD.view(`<section class="panel center"><h2>This game can't be reopened on this device</h2><a href="./" class="btn ghost">Back</a></section>`);
  loading("Reopening the game…");
  let relay;
  try { relay = await LD.relay(); } catch (e) { return LD.home(e.message); }
  teardown();
  H = { code, relay, settings: s.settings, game: s.game, ref: G.createReferee(s.game, s.ref), teamOf: s.teamOf || {}, players: {}, fresh: {}, wasOnline: {}, offs: [] };
  H.graceUntil = Date.now() + 2500;   // let answers sent during the reload arrive before time can run out
  listen();
  after();   // phones catch up if the TV died between saving and telling them
  soundPrompt();
}
// After a reload nothing has been tapped yet, so the browser keeps the sound off until someone taps.
function soundPrompt() {
  if (LD.audioOn()) return;
  const b = document.createElement("button");
  b.className = "soundon"; b.textContent = "Tap to turn the sound back on";
  b.addEventListener("click", () => { LD.initAudio(); b.remove(); });
  document.body.appendChild(b);
}

// ---------- live data ----------
let offGuesses = null, guessQ = -1, tick = null;
function listen() {
  const { relay, code } = H;
  H.offs.push(relay.onPlayers(code, p => {
    H.players = p;
    for (const id in p) if (p[id].online) H.wasOnline[id] = true;
    fillTeams(); live();
  }));
  H.offs.push(relay.onClaims(code, serial(onClaim)));
}
function teardown() {
  if (!H) return;
  H.offs.forEach(off => off()); offGuesses?.(); offGuesses = null; guessQ = -1; stopTick(); LD.speech.stop(); H = null;
}
function watchGuesses() {   // listen to the current question's answers only
  const s = H.ref.state;
  if (s.phase !== "playing" || guessQ === s.q) return;
  offGuesses?.();
  const q = guessQ = s.q;
  offGuesses = H.relay.onGuesses(H.code, q, serial((k, g) => onGuess(k, g, q)));
}

async function onClaim(key, c) {
  const name = String(c.name).trim().slice(0, 20);
  const now = Date.now(), seats = Object.fromEntries(Object.entries(H.players).map(([id, p]) =>
    [id, { ...p, online: p.online || (!H.wasOnline[id] && now - (H.fresh[id] || 0) < 15000) }]));   // a brand-new seat counts as taken until its phone checks in
  const r = G.resolveClaim(seats, c.uid, name, c.takeover === true);
  if (r.action === "create" || r.action === "reassign") { H.fresh[r.pid] = now; delete H.wasOnline[r.pid]; }
  if (r.action === "create") {
    H.players[r.pid] = { name, uid: c.uid, online: false, score: 0, joinedAt: now };
    await H.relay.addPlayer(H.code, r.pid, { name, uid: c.uid });
    save();
  } else if (r.action === "reassign") {
    H.players[r.pid].uid = c.uid;
    await H.relay.setPlayerUid(H.code, r.pid, c.uid);
  }
  await H.relay.answerClaim(H.code, key, r.action === "taken" || r.action === "exists" ? r.action : r.pid);
}
// Teams: anyone online without a team (joined late, or was away at Start) goes on the smallest team.
function fillTeams() {
  const n = H.settings.teams;
  if (!n || H.ref.state.phase === "lobby") return;
  let changed = false;
  for (const [pid, p] of Object.entries(H.players)) {
    if (H.teamOf[pid] != null || !p.online) continue;
    H.teamOf[pid] = G.smallestTeam(H.teamOf, n); changed = true;
    H.relay.setTeam(H.code, pid, H.teamOf[pid]).catch(() => {});
  }
  if (changed) save();
}

function onGuess(key, g, forQ) {
  if (!H || !g) return;
  // Timed by when the database got the answer, not when the TV got round to it, so a busy moment costs nobody points.
  const res = H.ref.judge({ key, pid: g.pid, text: g.text, q: forQ, now: typeof g.at === "number" ? g.at : now() });
  if (res.type === "ignored") return;
  save();
  const a = H.ref.answers()[g.pid], right = res.type === "right";
  if (right) LD.sfx.right();
  H.relay.setResult(H.code, g.pid, { q: forQ, tries: a.tries, ok: a.ok, pts: a.pts }, right ? H.ref.scores()[g.pid] : null).catch(() => {});
  live();
  if (H.ref.allDone(online())) finish();
}
const online = () => Object.entries(H.players).filter(([, p]) => p.online).map(([id]) => id);

// ---------- clock ----------
function startTick() { stopTick(); H.viewKey = null; tick = setInterval(onTick, 250); onTick(); }
function stopTick() { clearInterval(tick); tick = null; }
const finishQueued = serial(() => finish());   // after any answers already waiting to be judged
function onTick() {
  if (!H || H.ref.state.phase !== "playing") return stopTick();
  const q = H.ref.question(), ms = H.ref.elapsed(now());
  const key = JSON.stringify(G.view(q, ms));
  if (key !== H.viewKey) {   // a letter dropped in or the hint appeared
    const first = H.viewKey === null; H.viewKey = key;
    if (!first) { const p = $("prompt"); if (p) LD.patchPrompt(p, G.view(q, ms), true); pushState(); }
  }
  const left = Math.max(0, Math.ceil(q.secs - ms / 1000)), c = $("clock");
  if (c) { c.textContent = left; c.classList.toggle("low", left <= 5); }
  if (H.ref.timeUp(now()) && Date.now() > (H.graceUntil || 0) && !H.ending) { H.ending = true; finishQueued(); }
}
function finish() {
  if (!H) return;
  H.ending = false;
  if (H.ref.state.phase !== "playing") return;
  H.ref.end(); stopTick(); LD.speech.stop(); LD.sfx.end();
  save(); pushState(); render();
}

// ---------- what the phones see ----------
function roster() {
  return Object.fromEntries(Object.entries(H.players).map(([id, p]) => [id, { ...p, team: H.teamOf[id] ?? p.team }]));
}
const teamRows = () => G.teamStandings(roster(), H.ref.scores(), H.settings.teams, H.ref.played());
function revealStats() {
  const ans = H.ref.answers(), right = Object.entries(ans).filter(([, a]) => a.ok).sort((a, b) => a[1].ms - b[1].ms);
  const players = Math.max(online().length, Object.keys(ans).length);
  return { right: right.length, of: players,
    fast: right.slice(0, 3).map(([pid, a]) => ({ name: H.players[pid]?.name || "Someone", secs: +(a.ms / 1000).toFixed(1), pts: a.pts })) };
}
function pushState() {
  const s = H.ref.state, q = H.ref.question(), g = H.game;
  const st = { game: "letter", phase: s.phase, song: s.q, round: q.round, rounds: g.modes.length, k: q.k, perRound: g.perRound,
    mode: q.mode, modeName: G.MODES[q.mode].name, how: G.MODES[q.mode].how, teams: H.settings.teams || 0, tries: q.tries };
  if (s.phase === "playing") { const ms = H.ref.elapsed(now()); st.view = G.view(q, ms); st.secs = q.secs; st.endsAt = s.startedAt + q.secs * 1000; }
  if (s.phase === "reveal") { st.answer = { word: q.word, def: q.def }; st.stats = revealStats(); }
  if (H.settings.teams && s.phase !== "lobby") st.teamBoard = teamRows().map(({ team, name, color, score, place }) => ({ team, name, color, score, place }));
  return H.relay.setState(H.code, st);
}

// ---------- host actions ----------
function after() {
  save(); pushState(); watchGuesses(); render();
  if (H.ref.state.phase === "playing") {
    startTick(); LD.sfx.start();
    const q = H.ref.question();
    if (q.mode === "spell") setTimeout(() => sayWord(q), 700);
  } else stopTick();
}
const sayWord = q => { if (H?.ref.question() === q && H.ref.state.phase === "playing") LD.speech.word(q.word, q.sent); };
async function begin() {
  LD.initAudio(); LD.stayAwake();
  const n = H.settings.teams;
  if (n) H.teamOf = G.assignTeams(online(), n);   // people who are here now; anyone else gets a team when they show up
  H.ref.start(); after();
  if (n) await Promise.all(Object.entries(H.teamOf).map(([pid, t]) => H.relay.setTeam(H.code, pid, t).catch(() => {})));
  fillTeams();
}
const next = () => { LD.initAudio(); LD.stayAwake(); H.ref.next(now()); after(); };

// ---------- screens ----------
function joinBox(big) {
  return `<aside class="joinbox ${big ? "big" : ""}"><div id="qr" class="qr"></div>
    <div><small>Join on your phone</small><b id="roomcode">${esc(H.code)}</b><small class="url">${esc(LD.joinUrl(H.code))}</small></div></aside>`;
}
const teamChip = t => t == null || !H.settings.teams ? "" : `<em class="dot" style="--c:${G.TEAMS[t].color}"></em>`;
function board(limit = 8) {
  const players = roster();
  if (H.settings.teams && H.ref.state.phase !== "lobby") {
    return teamRows().map(r =>
      `<li style="--c:${r.color}"><span>${r.place}</span><b>${teamChip(r.team)}${esc(r.name)} <small>${r.size} players</small></b><i>${r.score}</i></li>`).join("");
  }
  const rows = G.standings(players, H.ref.scores());
  if (!rows.length) return `<li class="empty">Waiting for players…</li>`;
  return rows.slice(0, limit).map(r => `<li class="${players[r.pid]?.online ? "" : "off"}"><span>${r.place}</span><b>${esc(r.name)}</b><i>${r.score}</i></li>`).join("")
    + (rows.length > limit ? `<li class="more">+ ${rows.length - limit} more</li>` : "");
}
function chips() {
  const players = roster(), ids = Object.keys(players);
  if (!ids.length) return `<li class="empty">Waiting for players…</li>`;
  return ids.map(id => `<li class="${players[id].online ? "" : "off"}">${esc(players[id].name)}</li>`).join("");
}
function counts() {
  const a = H.ref.answers(), right = Object.values(a).filter(x => x.ok).length, n = online().length;
  return `<span><b>${right}</b> got it</span><span><b>${Object.keys(a).length}</b> of ${n} answered</span>`;
}
const header = q => `<div class="meta"><span>Round ${q.round + 1} of ${H.game.modes.length} · ${esc(G.MODES[q.mode].name)}</span><span>Word ${q.k + 1} of ${H.game.perRound}</span></div>`;
const side = () => `<div class="side">${joinBox(false)}<h3>${H.settings.teams ? "Teams" : "Scores"}</h3><ol id="board" class="board">${board()}</ol></div>`;

function render() {
  if (!H) return;
  const p = H.ref.state.phase;
  ({ lobby, intro, playing, reveal, standings, podium })[p]();
  drawQr();
}

function lobby() {
  const n = Object.keys(H.players).length, t = H.settings.teams;
  LD.view(`<section class="tv">
    <div class="stage-col"><p class="kicker">Letter Drop</p><h1>Join the game</h1>
      <p class="sub">${H.game.modes.length} rounds · ${H.game.perRound} words each · ${t ? `${t} teams, picked when you start` : "everyone for themselves"}</p>
      <p class="sub"><b id="pcount">${n}</b> in the room</p>
      <ul id="chips" class="chips">${chips()}</ul>
      <div class="row"><button id="begin" class="btn big" ${n ? "" : "disabled"}>Start game</button><a href="./" class="btn ghost">Leave</a></div>
      <p class="sub small">Starting also turns on the sound, so tap it on the device that's on the TV.</p>
    </div>${joinBox(true)}</section>`);
  $("begin").addEventListener("click", once(begin));
}

function intro() {
  const q = H.ref.question(), m = G.MODES[q.mode];
  LD.view(`<section class="tv">
    <div class="stage-col center intro"><p class="kicker">Round ${q.round + 1} of ${H.game.modes.length}</p>
      <h1 class="mode-title">${esc(m.name)}</h1>
      <p class="how-big">${esc(m.how)}</p>
      <p class="sub">${H.game.perRound} words · ${q.secs} seconds each · ${m.tries} tries · faster right answers score more</p>
      ${H.settings.teams && q.round === 0 ? teamLists() : ""}
      <div class="row center"><button id="next" class="btn big">Go</button></div>
    </div>${side()}</section>`);
  $("next").addEventListener("click", once(next));
}

// Who's on which team, shown before the first round.
function teamLists() {
  return `<div class="teamlists">${teamRows().sort((a, b) => a.team - b.team).map(r =>
    `<div style="--c:${r.color}"><h3>${esc(r.name)}</h3><p>${r.members.map(esc).join(", ") || "Nobody yet"}</p></div>`).join("")}</div>`;
}

function playing() {
  const q = H.ref.question();
  LD.view(`<section class="tv">
    <div class="stage-col">${header(q)}
      <div class="clockrow"><div id="clock" class="clock">${q.secs}</div>
        <div class="timebar"><i style="animation-duration:${Math.max(0.1, q.secs - H.ref.elapsed(now()) / 1000)}s"></i></div></div>
      <div id="prompt" class="prompt">${LD.prompt(G.view(q, H.ref.elapsed(now())), true)}</div>
      ${q.mode === "spell" ? `<div class="row center"><button id="say" class="btn ghost">Say it again</button></div>` : ""}
      <div id="counts" class="counts">${counts()}</div>
      <div class="row center"><button id="stop" class="btn ghost small-btn">End this word</button></div>
    </div>${side()}</section>`);
  $("say")?.addEventListener("click", () => { LD.initAudio(); LD.speech.word(q.word, q.sent); });
  $("stop").addEventListener("click", once(finishQueued));
}

function reveal() {
  const q = H.ref.question(), st = revealStats(), last = H.ref.isRoundEnd();
  LD.view(`<section class="tv">
    <div class="stage-col center">${header(q)}
      <p class="verdict">${st.right ? `${st.right} of ${st.of} got it` : "Nobody got it!"}</p>
      ${LD.wordTiles(q.word, "big flip")}
      <p class="def">${esc(q.def)}</p>
      ${st.fast.length ? `<ol class="fast">${st.fast.map((f, i) => `<li><span>${["1st", "2nd", "3rd"][i]}</span><b>${esc(f.name)}</b><i>${f.secs}s · +${f.pts}</i></li>`).join("")}</ol>` : ""}
      <div class="row center"><button id="next" class="btn big">${last ? "See the scores" : "Next word"}</button></div>
    </div>${side()}</section>`);
  $("next").addEventListener("click", once(next));
}

function standings() {
  const q = H.ref.question(), done = q.round + 1 >= H.game.modes.length;
  LD.view(`<section class="panel center standings"><p class="kicker">Round ${q.round + 1} of ${H.game.modes.length} done</p>
    <h1>${done ? "That's the last round!" : "Scores so far"}</h1>
    <ol id="board" class="board big">${board(10)}</ol>
    <div class="row center"><button id="next" class="btn big">${done ? "Final results" : "Next round"}</button></div></section>`);
  $("next").addEventListener("click", once(next));
}

function podium() {
  stopTick(); LD.sfx.fanfare();
  const players = roster(), scores = H.ref.scores(), t = H.settings.teams;
  const rows = G.standings(players, scores);
  const top = t ? teamRows().map(r => ({ ...r, label: r.name + " team" })) : rows.map(r => ({ ...r, label: r.name }));
  const pod = [top.find(r => r.place === 2) || top[1], top[0], top.find(r => r.place === 3) || top[2]];
  const winners = top.filter(r => r.place === 1).map(r => r.label);
  const title = !winners.length ? "Game over" : winners.length === 1 ? `${esc(winners[0])} wins!`
    : `It's a tie! ${winners.map(esc).join(" & ")}`;
  LD.view(`<section class="panel center podium-wrap"><p class="kicker">Final results</p><h1>${title}</h1>
    <div class="podium">${pod.map((r, i) => r ? `<div class="step s${[2, 1, 3][i]}" ${r.color ? `style="--c:${r.color}"` : ""}><b>${esc(r.label)}</b><span>${r.score}</span><i>${LD.ord(r.place)}</i></div>` : `<div class="step empty"></div>`).join("")}</div>
    ${t ? `<h3>Top spellers</h3>` : ""}
    <ol class="board final">${rows.slice(0, t ? 5 : 15).map(r => `<li><span>${r.place}</span><b>${teamChip(r.team)}${esc(r.name)}</b><i>${r.score}</i></li>`).join("")}</ol>
    <div class="row center"><a href="#host" class="btn">New game</a><a href="./" class="btn ghost">Done</a></div></section>`);
}

// Update the live parts (players, scores, counts) without redrawing the screen.
function live() {
  if (!H) return;
  const b = $("board"); if (b) b.innerHTML = board(b.classList.contains("big") ? 10 : 8);
  const c = $("chips"); if (c) c.innerHTML = chips();
  const pc = $("pcount"); if (pc) pc.textContent = Object.keys(H.players).length;
  const go = $("begin"); if (go) go.disabled = !Object.keys(H.players).length;
  const ct = $("counts"); if (ct) ct.innerHTML = counts();
}
async function drawQr() {
  const box = $("qr"); if (!box) return;
  try { box.innerHTML = H.qr ||= await LD.qrSvg(LD.joinUrl(H.code)); } catch { box.remove(); }
}

Object.assign(LD, { hostSetup, hostResume, hosting: () => !!H });
}
