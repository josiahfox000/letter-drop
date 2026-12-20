// Letter Drop: a player's phone. It shows the question and sends answers; the TV judges them.
{
const LD = window.LD, G = LD.G, esc = LD.esc, $ = LD.$;
const num = v => Number(v) || 0;   // numbers from the database go into the page as numbers only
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
  P = { code, relay, pid: null, name: "", state: null, players: {}, sent: {}, lastRes: null, offs: [] };
  P.offs.push(relay.onPlayers(code, p => { P.players = p; if (!seatLost()) { onMine(); stayOnline(); update(); } }));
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
    <form id="jf" autocomplete="off"><input id="nick" maxlength="20" value="${esc(name)}" placeholder="Your name" aria-label="Your name"
      autocapitalize="words" autocorrect="off" spellcheck="false">
    <div class="row center"><button id="joinbtn" class="btn">Join</button></div></form></section>`);
  $("jf").addEventListener("submit", e => {
    e.preventDefault();
    LD.initAudio();
    const nick = $("nick").value.trim().slice(0, 20);
    if (nick) claim(nick, false);
  });
}

async function claim(nick, takeover) {
  document.querySelectorAll("#app button").forEach(b => b.disabled = true);
  let pid;
  try { pid = await P.relay.claim(P.code, nick, takeover); }
  catch { return nameForm(nick, "The TV didn't answer. Is the game still open on it?"); }
  if (pid === "taken") return nameForm("", "Someone's already using that name. Pick another.");
  if (pid === "exists") return confirmSeat(nick);
  LD.store.set("ld_name", nick);
  enter(pid, nick);
}
// That name belongs to someone whose phone is away. Only take their seat if it's really you.
function confirmSeat(nick) {
  LD.view(`<section class="panel center"><p class="kicker">Game ${esc(P.code)}</p><h2>Someone already joined as ${esc(nick)}</h2>
    <p class="sub">Is that you on a different phone? You'll keep their score.</p>
    <div class="row center"><button id="me" class="btn">Yes, that's me</button><button id="other" class="btn ghost">Pick another name</button></div></section>`);
  $("me").addEventListener("click", () => claim(nick, true));
  $("other").addEventListener("click", () => nameForm(""));
}

function enter(pid, name) {
  Object.assign(P, { pid, name });
  P.lastRes = me().res || null;
  LD.store.set(saveKey(P.code), { pid, name });
  P.relay.setOnline(P.code, pid);
  P.offs.push(P.relay.onState(P.code, s => {
    const was = P.state; P.state = s;
    if (!was || !s || was.phase !== s.phase || was.song !== s.song) return draw();
    if (s.phase === "playing") refreshPrompt();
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
  Object.assign(P, { pid: null, state: null, sent: {}, lastRes: null });
  nameForm("", `Someone else is playing as ${name} on another phone. Pick a name to keep playing.`);
  return true;
}
// If a stale disconnect marked us offline while we're clearly here, mark us online again.
let lastFix = 0;
function stayOnline() {
  if (!P?.pid || me().online !== false || document.visibilityState !== "visible" || Date.now() - lastFix < 3000) return;
  lastFix = Date.now(); P.relay.setOnline(P.code, P.pid);
}
function leave() { P?.offs.forEach(off => off()); P = null; }

// ---------- my results (the TV writes them to my seat) ----------
const me = () => P.players[P.pid] || {};
const rank = () => G.standings(P.players).find(r => r.pid === P.pid);
const teamRank = () => (P.state?.teamBoard || []).find(r => r.team === me().team);
function myTry(q) {
  const r = me().res, mine = r && r.q === q ? r : null;
  return { got: !!mine?.ok, pts: num(mine?.pts), tries: num(mine?.tries), waiting: Math.max(0, (P.sent[q] || 0) - num(mine?.tries)) };
}
// A new result arrived for me: right or wrong feedback (not for results that were already there when the page loaded).
function onMine() {
  if (!P?.pid) return;
  const r = me().res, key = r ? `${r.q}:${r.tries}:${r.ok}` : null, was = P.lastRes ? `${P.lastRes.q}:${P.lastRes.tries}:${P.lastRes.ok}` : null;
  if (key === was) return;
  P.lastRes = r;
  if (!r || r.q !== P.state?.song || P.state?.phase !== "playing") return;
  if (r.ok) { LD.sfx.right(); navigator.vibrate?.(60); const a = $("a"); if (a) a.value = ""; }
  else { LD.sfx.wrong(); navigator.vibrate?.([40, 60, 40]); shake(); }
  playingStatus();
}

// ---------- screens ----------
function header() {
  const r = rank(), t = me().team, teams = num(P.state?.teams);
  const badge = teams && t != null && G.TEAMS[t] ? `<span class="team" style="--c:${G.TEAMS[t].color}">${esc(G.TEAMS[t].name)} team</span>` : "";
  return `<div id="who" class="who"><b>${esc(P.name)}</b>${badge}<span class="pts"><span id="score">${num(me().score)}</span> pts · <span id="rank">${r ? LD.ord(r.place) : ""}</span></span></div>`;
}
const where = s => `<p class="kicker">Round ${num(s.round) + 1}/${num(s.rounds)} · ${esc(s.modeName)} · ${num(s.k) + 1} of ${num(s.perRound)}</p>`;

function draw() {
  const s = P.state || { phase: "lobby" };
  if (s.phase === "lobby") return LD.view(`<section class="pad center">${header()}
    <div class="wait">${LD.LOGO}<h2>You're in!</h2><p class="sub">Eyes on the TV. The game starts when the host is ready.</p></div></section>`);
  if (s.phase === "intro") return LD.view(`<section class="pad center">${header()}
    <p class="kicker">Round ${num(s.round) + 1} of ${num(s.rounds)}</p><h1 class="mode-title">${esc(s.modeName)}</h1>
    <p class="how-big">${esc(s.how)}</p><p class="sub">Get ready…</p></section>`);
  if (s.phase === "playing") return playingScreen(s);
  if (s.phase === "reveal") return revealScreen(s);
  if (s.phase === "standings") return placeScreen(s, false);
  if (s.phase === "podium") return placeScreen(s, true);
}

function playingScreen(s) {
  LD.view(`<section class="pad">${where(s)}${header()}
    <div class="timebar"><i id="bar"></i></div>
    <div id="prompt" class="prompt">${LD.prompt(s.view, false)}</div>
    <p id="status" class="status"></p>
    <form id="af" class="answer" autocomplete="off">
      <label class="field"><input id="a" type="text" maxlength="30" placeholder="Type the word" aria-label="Your answer"
        autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" enterkeyhint="send">
        <button class="go" aria-label="Send">→</button></label>
    </form></section>`);
  setBar();
  $("af").addEventListener("submit", e => {
    e.preventDefault();
    LD.initAudio();
    const v = $("a").value.trim(), q = P.state?.song, t = myTry(q);
    // Keep what they typed: after a wrong answer they can fix one letter instead of retyping it all.
    if (!v || P.state?.phase !== "playing" || t.got || t.tries + t.waiting >= num(P.state.tries || 2)) return;
    P.sent[q] = (P.sent[q] || 0) + 1;
    playingStatus();
    P.relay.guess(P.code, q, P.pid, v).catch(() => { P.sent[q]--; playingStatus(); });   // refused if time just ran out
  });
  playingStatus();
}
// The timer bar shows the real time left, even for a phone that joined or reloaded partway through.
function setBar() {
  const bar = $("bar"), s = P.state;
  if (!bar || !s) return;
  const secs = num(s.secs) || 20, left = Math.max(0, Math.min(secs, (num(s.endsAt) - P.relay.serverNow()) / 1000));
  bar.style.animation = "none"; void bar.offsetWidth; bar.style.animation = "";
  bar.style.animationDuration = secs + "s"; bar.style.animationDelay = -(secs - left) + "s";
}
function refreshPrompt() {   // a letter dropped in or the hint appeared; keep what they're typing
  const p = $("prompt"); if (p) LD.patchPrompt(p, P.state.view, false);
}
function playingStatus() {
  const s = P.state, el = $("status"), input = $("a");
  if (!el || !s) return;
  const t = myTry(s.song), tries = num(s.tries) || 2, wrong = t.got ? t.tries - 1 : t.tries;
  const done = t.got || t.tries >= tries;
  if (input) { input.disabled = done; if (done) input.blur(); }
  $("af")?.classList.toggle("done", done);
  el.className = "status " + (t.got ? "good" : done || wrong ? "bad" : "");
  el.innerHTML = t.got ? `Got it! <b>+${t.pts}</b>` : done ? "Out of tries. Hang tight."
    : t.waiting ? "Checking…" : wrong ? `Not quite. ${tries - wrong} ${tries - wrong === 1 ? "try" : "tries"} left.` : `${tries} tries · faster = more points`;
}
function shake() {
  const f = document.querySelector(".field");
  if (!f) return;
  f.classList.remove("shake"); void f.offsetWidth; f.classList.add("shake");
}

function revealScreen(s) {
  const t = myTry(s.song), a = s.answer || {}, st = s.stats;
  LD.view(`<section class="pad center">${where(s)}${header()}
    <p class="verdict ${t.got ? "good" : "bad"}">${t.got ? `You got it! +${t.pts}` : "The word was"}</p>
    ${LD.wordTiles(a.word || "", "flip")}
    <p class="def">${esc(a.def)}</p>
    <p class="sub">${st ? `${num(st.right)} of ${num(st.of)} got it` : ""}</p></section>`);
}

function placeScreen(s, final) {
  const r = rank(), tr = teamRank();
  LD.view(`<section class="pad center"><p class="kicker">${final ? "Final results" : `After round ${num(s.round) + 1} of ${num(s.rounds)}`}</p>
    <p class="place">${r ? LD.ord(r.place) : "–"}</p><h2>${esc(P.name)}</h2><p class="sub"><span id="score">${num(me().score)}</span> points</p>
    ${tr ? `<p class="team big" style="--c:${esc(tr.color)}">${esc(tr.name)} team is ${LD.ord(num(tr.place))}</p>` : ""}
    ${final ? `<a href="./" class="btn ghost">Done</a>` : `<p class="sub">Next round soon. Watch the TV.</p>`}</section>`);
}

function update() {   // refresh numbers without redrawing (keeps what they're typing)
  if (!P?.pid) return;
  const who = $("who"); if (who && who.outerHTML !== header()) who.outerHTML = header();   // e.g. my team was just picked
  const sc = $("score"); if (sc) sc.textContent = num(me().score);
  const rk = $("rank"), r = rank(); if (rk) rk.textContent = r ? LD.ord(r.place) : "";
  if (P.state?.phase === "playing") playingStatus();
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || !P?.pid) return;
  P.relay.setOnline(P.code, P.pid);
  setBar();
});
Object.assign(LD, { join });
}
