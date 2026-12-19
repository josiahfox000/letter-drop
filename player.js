// Letter Drop: a player's phone. It shows the question and sends answers; the TV judges them.
{
const LD = window.LD, G = LD.G, esc = LD.esc, $ = LD.$;
let P = null;   // this phone's seat in the game

const saveKey = code => "ld_player_" + code;

async function join(code) {
  if (!LD.configured()) return LD.notSetUp();
  if (P?.code === code && P.pid) return draw();
  LD.view(`<section class="panel center"><p class="loading">Finding game ${esc(code)}…</p></section>`);
  let relay;
  try { relay = await LD.relay(); } catch (e) { return LD.home(e.message); }
  if (!(await relay.roomExists(code).catch(() => false))) return LD.home(`Couldn't find game ${code}. Check the code on the TV.`);
  const first = await new Promise(res => { const off = relay.onState(code, s => { off(); res(s); }); });
  if (first?.game !== "letter") return LD.home(`${code} isn't a Letter Drop game. Check the code on the TV.`);
  leave();
  P = { code, relay, pid: null, name: "", state: null, players: {}, mine: [], offs: [] };
  P.offs.push(relay.onPlayers(code, p => { P.players = p; if (!seatLost()) update(); }));
  const saved = LD.store.get(saveKey(code));
  if (saved?.pid) {   // same phone coming back: take its seat straight away
    const players = await new Promise(res => { const off = relay.onPlayers(code, p => { off(); res(p); }); });
    if (players[saved.pid]?.uid === relay.uid()) return enter(saved.pid, saved.name);
  }
  nameForm(saved?.name || LD.store.get("ld_name", ""));
}

function nameForm(name, msg) {
  LD.view(`<section class="panel center"><p class="kicker">Game ${esc(P.code)}</p><h2>What's your name?</h2>
    ${msg ? `<p class="note">${esc(msg)}</p>` : ""}
    <form id="jf" autocomplete="off"><input id="nick" maxlength="20" value="${esc(name)}" placeholder="Your name" aria-label="Your name" autocapitalize="words">
    <div class="row center"><button id="joinbtn" class="btn">Join</button></div></form></section>`);
  $("jf").addEventListener("submit", async e => {
    e.preventDefault();
    LD.initAudio();
    const nick = $("nick").value.trim().slice(0, 20);
    if (!nick) return;
    $("joinbtn").disabled = true;
    let pid;
    try { pid = await P.relay.claim(P.code, nick); }
    catch { return nameForm(nick, "The TV didn't answer. Is the game still open on it?"); }
    if (pid === "taken") return nameForm("", "Someone's already using that name. Pick another.");
    LD.store.set("ld_name", nick);
    enter(pid, nick);
  });
}

function enter(pid, name) {
  Object.assign(P, { pid, name });
  LD.store.set(saveKey(P.code), { pid, name });
  P.relay.setOnline(P.code, pid);
  P.offs.push(P.relay.onState(P.code, s => {
    const was = P.state; P.state = s;
    if (!was || !s || was.phase !== s.phase || was.song !== s.song) return draw();
    if (s.phase === "playing") refreshPrompt();
  }));
  P.offs.push(P.relay.onFeed(P.code, (k, f) => {
    if (f.pid !== P.pid || P.mine.some(m => m.k === k)) return;
    P.mine.push({ ...f, k });
    if (f.q !== P.state?.song) return;
    if (f.ok) { LD.sfx.right(); navigator.vibrate?.(60); } else { LD.sfx.wrong(); navigator.vibrate?.([40, 60, 40]); shake(); }
    if (P.state?.phase === "playing") playingStatus();
    update();
  }));
  draw();
}
// Someone took this seat over on another phone (we were offline): go back to picking a name.
function seatLost() {
  if (!P?.pid || !P.players[P.pid] || P.players[P.pid].uid === P.relay.uid()) return false;
  const name = P.name;
  P.relay.stopOnline(P.code, P.pid);
  LD.store.del(saveKey(P.code));
  P.offs.splice(1).forEach(off => off());   // keep only the players listener
  Object.assign(P, { pid: null, state: null, mine: [] });
  nameForm("", `Someone else is playing as ${name}. Pick a name to keep playing.`);
  return true;
}
function leave() { P?.offs.forEach(off => off()); P = null; }

// ---------- my results ----------
const me = () => P.players[P.pid] || {};
const rank = () => G.standings(P.players).find(r => r.pid === P.pid);
const teamRank = () => P.state?.teams ? G.teamStandings(P.players, null, P.state.teams).find(r => r.team === me().team) : null;
function myTry(q) {
  const mine = P.mine.filter(f => f.q === q), win = mine.find(f => f.ok);
  return { got: !!win, pts: win?.pts || 0, wrong: mine.filter(f => !f.ok).length };
}

// ---------- screens ----------
function header() {
  const r = rank(), t = me().team, teams = P.state?.teams;
  const badge = teams && t != null ? `<span class="team" style="--c:${G.TEAMS[t].color}">${esc(G.TEAMS[t].name)} team</span>` : "";
  return `<div class="who"><b>${esc(P.name)}</b>${badge}<span><span id="score">${me().score ?? 0}</span> pts · <span id="rank">${r ? LD.ord(r.place) : ""}</span></span></div>`;
}
const where = s => `<p class="kicker">Round ${s.round + 1}/${s.rounds} · ${esc(s.modeName)} · ${s.k + 1} of ${s.perRound}</p>`;

function draw() {
  const s = P.state || { phase: "lobby" };
  if (s.phase === "lobby") return LD.view(`<section class="pad center">${header()}
    <div class="wait">${LD.LOGO}<h2>You're in!</h2><p class="sub">Eyes on the TV. The game starts when the host is ready.</p></div></section>`);
  if (s.phase === "intro") return LD.view(`<section class="pad center">${header()}
    <p class="kicker">Round ${s.round + 1} of ${s.rounds}</p><h1 class="mode-title">${esc(s.modeName)}</h1>
    <p class="how-big">${esc(s.how)}</p><p class="sub">Get ready…</p></section>`);
  if (s.phase === "playing") return playingScreen(s);
  if (s.phase === "reveal") return revealScreen(s);
  if (s.phase === "standings") return placeScreen(s, false);
  if (s.phase === "podium") return placeScreen(s, true);
}

function playingScreen(s) {
  LD.view(`<section class="pad">${where(s)}${header()}
    <div class="timebar"><i id="bar" style="animation-duration:${Math.max(0.1, s.left || 0)}s"></i></div>
    <div id="prompt" class="prompt">${LD.prompt(s.view, false)}</div>
    <form id="af" class="answer" autocomplete="off">
      <label class="field"><input id="a" type="text" maxlength="30" placeholder="Type the word" aria-label="Your answer"
        autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" enterkeyhint="send">
        <button class="go" aria-label="Send">→</button></label>
    </form>
    <p id="status" class="status"></p></section>`);
  $("af").addEventListener("submit", e => {
    e.preventDefault();
    LD.initAudio();
    const box = $("a"), v = box.value.trim();
    const t = myTry(s.song);
    if (!v || P.state?.phase !== "playing" || t.got || t.wrong >= (P.state.tries || 2)) return;
    box.value = "";
    P.relay.guess(P.code, P.state.song, P.pid, v).catch(() => {});   // refused if time just ran out: fine
  });
  playingStatus();
}
function refreshPrompt() {   // a letter dropped in or the hint appeared; keep what they're typing
  const p = $("prompt"); if (p) LD.patchPrompt(p, P.state.view, false);
  const bar = $("bar");
  if (bar) { bar.style.animation = "none"; void bar.offsetWidth; bar.style.animation = ""; bar.style.animationDuration = Math.max(0.1, P.state.left || 0) + "s"; }
}
function playingStatus() {
  const s = P.state, t = myTry(s.song), tries = s.tries || 2, el = $("status"), input = $("a");
  if (!el) return;
  const done = t.got || t.wrong >= tries;
  if (input) { input.disabled = done; if (done) input.blur(); }
  $("af")?.classList.toggle("done", done);
  el.className = "status " + (t.got ? "good" : done ? "bad" : "");
  el.innerHTML = t.got ? `Got it! <b>+${t.pts}</b>` : done ? "Out of tries. Hang tight." : t.wrong ? `Not quite. ${tries - t.wrong} ${tries - t.wrong === 1 ? "try" : "tries"} left.` : `${tries} tries · faster = more points`;
}
function shake() {
  const f = document.querySelector(".field");
  if (!f) return;
  f.classList.remove("shake"); void f.offsetWidth; f.classList.add("shake");
}

function revealScreen(s) {
  const t = myTry(s.song), a = s.answer || {};
  LD.view(`<section class="pad center">${where(s)}${header()}
    <p class="verdict ${t.got ? "good" : "bad"}">${t.got ? `You got it! +${t.pts}` : "The word was"}</p>
    ${LD.wordTiles(a.word || "", "flip")}
    <p class="def">${esc(a.def)}</p>
    <p class="sub">${s.stats ? `${s.stats.right} of ${s.stats.of} got it` : ""}</p></section>`);
}

function placeScreen(s, final) {
  const r = rank(), tr = teamRank();
  LD.view(`<section class="pad center"><p class="kicker">${final ? "Final results" : `After round ${s.round + 1} of ${s.rounds}`}</p>
    <p class="place">${r ? LD.ord(r.place) : "–"}</p><h2>${esc(P.name)}</h2><p class="sub"><span id="score">${me().score ?? 0}</span> points</p>
    ${tr ? `<p class="team big" style="--c:${tr.color}">${esc(tr.name)} team is ${LD.ord(tr.place)}</p>` : ""}
    ${final ? `<a href="./" class="btn ghost">Done</a>` : `<p class="sub">Next round soon. Watch the TV.</p>`}</section>`);
}

function update() {   // refresh numbers without redrawing (keeps what they're typing)
  if (!P?.pid) return;
  const sc = $("score"); if (sc) sc.textContent = me().score ?? 0;
  const rk = $("rank"), r = rank(); if (rk) rk.textContent = r ? LD.ord(r.place) : "";
}

document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && P?.pid) P.relay.setOnline(P.code, P.pid); });
Object.assign(LD, { join });
}
