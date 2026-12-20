// Letter Drop: shared helpers, the home screen and routing. Plain script, no build step.
{
const CFG = window.LETTER_CONFIG || {};
const G = window.LDGame;
const app = document.getElementById("app");
const REDIRECT = location.origin + location.pathname.replace(/index\.html$/, "");
const FB = "https://www.gstatic.com/firebasejs/10.14.1/";
const QR = "https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js";
const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";   // no I or O, so codes are easy to read off a TV

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} }
};
const view = html => { app.innerHTML = html; window.scrollTo(0, 0); };
const ord = n => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");
const $ = id => document.getElementById(id);

// ---------- letter tiles ----------
function tiles(list, cls = "") {
  return `<div class="tiles ${cls}" style="--n:${list.length}">${list.map((c, i) =>
    `<span class="tile ${c ? "" : "blank"}" style="--i:${i}">${esc(c || "")}</span>`).join("")}</div>`;
}
const wordTiles = (word, cls) => tiles([...String(word).toUpperCase()], cls);
const LOGO = `<span class="logo-tiles" aria-label="Letter Drop">${[..."LETTER"].map((c, i) => `<i style="--i:${i}">${c}</i>`).join("")}<br>${[..."DROP"].map((c, i) => `<i style="--i:${i + 6}">${c}</i>`).join("")}</span>`;

// The question as the TV and phones show it (never includes the answer): letter tiles, then the words under them.
function prompt(v, big) {
  if (!v) return "";
  const b = big ? "big" : "";
  const def = v.def ? `<p class="def">${esc(v.def)}</p>` : "";
  const later = `<p class="hint">${v.len} letters · hint at halftime</p>`;
  if (v.mode === "starts") return tiles([v.first, ...Array(v.len - 1).fill("")], b) + `<div class="rest"><p class="hint">Starts with <b>${esc(v.first)}</b> · ${v.len} letters</p>${def}</div>`;
  if (v.mode === "missing") return tiles(v.tiles, b) + `<div class="rest">${def}</div>`;
  if (v.mode === "scramble") return tiles(v.tiles, b + " jumble") + `<div class="rest">${def || later}</div>`;
  if (v.mode === "mystery") return tiles(v.tiles, b) + `<div class="rest">${def || later}</div>`;
  if (v.mode === "spell") return `<div class="listen">${SPEAKER}<span>${big ? "Listen up" : "Listen to the TV"}</span></div><div class="rest">${def}<p class="sent">“${esc(v.sent)}”</p></div>`;
  return "";
}
// Update a prompt in place, so only newly dropped letters animate.
function patchPrompt(el, v, big) {
  const html = prompt(v, big), old = el.querySelector(".tiles");
  const t = document.createElement("div"); t.innerHTML = html;
  const fresh = t.querySelector(".tiles");
  if (!old || !fresh || old.children.length !== fresh.children.length) { el.innerHTML = html; return; }
  [...fresh.children].forEach((n, i) => {
    const o = old.children[i];
    if (o.textContent !== n.textContent) { o.textContent = n.textContent; o.className = n.className; o.style.setProperty("--i", 0); }
  });
  el.querySelector(".rest").innerHTML = t.querySelector(".rest").innerHTML;
}
const SPEAKER = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none"/></svg>`;

// ---------- sound ----------
let ctx = null, out = null, lastDing = 0;
function initAudio() {
  try {
    if (!ctx) {   // everything goes through one volume and a limiter, so 20 dings at once don't distort
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      const comp = ctx.createDynamicsCompressor(); out = ctx.createGain(); out.gain.value = 0.8;
      out.connect(comp).connect(ctx.destination);
    }
    if (ctx.state !== "running") ctx.resume();   // iPhones leave it "interrupted" after a lock or a call
  } catch {}
  speech.unlock();
}
const audioOn = () => !!ctx && ctx.state === "running";
function beep(notes, type = "sine", vol = 0.18) {
  if (!ctx) return;
  const t0 = ctx.currentTime;
  notes.forEach(([f, at, len]) => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = f;
    g.gain.setValueAtTime(0, t0 + at); g.gain.linearRampToValueAtTime(vol, t0 + at + 0.01); g.gain.exponentialRampToValueAtTime(0.001, t0 + at + len);
    o.connect(g).connect(out); o.start(t0 + at); o.stop(t0 + at + len + 0.05);
  });
}
const sfx = {
  right() {   // at most one ding every 300ms, and none while the TV is reading a word
    const now = Date.now();
    if (now - lastDing < 300 || speech.speaking()) return;
    lastDing = now; beep([[880, 0, 0.12], [1320, 0.08, 0.25]], "triangle", 0.12);
  },
  wrong: () => beep([[180, 0, 0.18], [150, 0.12, 0.25]], "square", 0.06),
  start: () => beep([[523, 0, 0.12], [659, 0.1, 0.12], [784, 0.2, 0.3]], "triangle"),
  end: () => beep([[784, 0, 0.12], [659, 0.12, 0.12], [523, 0.24, 0.4]], "triangle"),
  fanfare: () => beep([[523, 0, 0.15], [659, 0.15, 0.15], [784, 0.3, 0.15], [1047, 0.45, 0.6]], "triangle", 0.2)
};

// ---------- speech (Spelling Bee round, on the TV) ----------
const speech = (() => {
  const ok = "speechSynthesis" in window;
  let voice = null, unlocked = false, gen = 0, talking = false;
  const pick = () => {
    const vs = ok ? speechSynthesis.getVoices().filter(v => /^en[-_]US/i.test(v.lang)) : [];
    voice = vs.find(v => /samantha|aria|jenny|google us english|ava|allison/i.test(v.name)) || vs.find(v => v.localService) || vs[0] || null;
  };
  if (ok) { pick(); speechSynthesis.addEventListener?.("voiceschanged", pick); }
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const say = (text, rate = 0.85, volume = 1) => new Promise(res => {
    const u = new SpeechSynthesisUtterance(text);
    if (voice) u.voice = voice;
    u.lang = "en-US"; u.rate = rate; u.volume = volume; u.onend = u.onerror = res;
    speechSynthesis.speak(u);
    setTimeout(res, 8000);   // never hang if a browser forgets to fire onend
  });
  return {
    ok,
    hasVoices: () => ok && speechSynthesis.getVoices().length > 0,
    speaking: () => talking,
    unlock() { if (ok && !unlocked) { unlocked = true; say("ready", 1, 0); } },   // a real word at zero volume; some browsers skip a blank one
    // The word, the sentence, then the word again. A newer call (or stop) cuts an older one off.
    async word(word, sentence) {
      if (!ok) return;
      const me = ++gen;
      speechSynthesis.cancel(); talking = true;
      await wait(80);   // Chrome and Safari can drop a line spoken right after a cancel
      const steps = [() => say(word, 0.75), () => wait(400), () => sentence && say(sentence, 0.9), () => wait(400), () => say(word, 0.75)];
      for (const step of steps) { if (me !== gen) return; await step(); }
      if (me === gen) talking = false;
    },
    stop() { gen++; talking = false; if (ok) speechSynthesis.cancel(); }
  };
})();

// ---------- party plumbing ----------
const loaded = {};
const loadScript = src => loaded[src] ||= new Promise((res, rej) => {
  const s = document.createElement("script");
  s.src = src; s.onload = res; s.onerror = () => { delete loaded[src]; rej(new Error("Couldn't load part of the game. Check your connection.")); };
  document.head.appendChild(s);
});
let relayP = null;
function relay() {
  return relayP ||= (async () => {
    await loadScript(FB + "firebase-app-compat.js");
    await Promise.all([loadScript(FB + "firebase-auth-compat.js"), loadScript(FB + "firebase-database-compat.js")]);
    const r = LDRelay.createRelay({ firebase: CFG.firebase, emulator: CFG.firebaseEmulator });
    await r.ready();
    return r;
  })().catch(e => { relayP = null; throw e; });
}
async function qrSvg(text) {
  await loadScript(QR);
  const q = qrcode(0, "M"); q.addData(text); q.make();
  return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}
const newCode = () => Array.from({ length: 4 }, () => CODE_LETTERS[Math.floor(Math.random() * CODE_LETTERS.length)]).join("");
const cleanCode = s => String(s || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
const joinUrl = code => REDIRECT + "#join=" + code;

let lock = null;
async function stayAwake() {   // keep the TV's screen on during a game
  try { if (!lock && navigator.wakeLock) { lock = await navigator.wakeLock.request("screen"); lock.addEventListener("release", () => lock = null); } } catch {}
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && LD.hosting?.()) stayAwake(); });

const notSetUp = () => view(`<section class="panel center"><h2>The live connection isn't set up yet</h2>
  <p class="sub">Letter Drop needs its Firebase settings in config.js.</p><a href="./" class="btn ghost">Back</a></section>`);

// ---------- home ----------
function home(msg) {
  history.replaceState(null, "", REDIRECT);
  view(`<section class="home">
    <h1 class="logo">${LOGO}</h1>
    <p class="tag">The living-room spelling showdown. One TV, everyone's phones, five kinds of word rounds.</p>
    ${msg ? `<p class="note">${esc(msg)}</p>` : ""}
    <div class="cards">
      <div class="card">
        <h2>Join a game</h2><p class="sub">Type the code on the TV.</p>
        <form id="jf" class="joinf" autocomplete="off"><input id="code" maxlength="4" placeholder="CODE" aria-label="Room code" autocapitalize="characters" autocorrect="off" spellcheck="false">
        <button class="btn">Join</button></form>
      </div>
      <div class="card">
        <h2>Host on the TV</h2><p class="sub">Open this page on the TV or a laptop hooked up to it.</p>
        <a href="#host" class="btn ghost">Host a game</a>
      </div>
    </div>
    <ol class="how">${G.ORDER.map(m => `<li><b>${esc(G.MODES[m].name)}</b> ${esc(G.MODES[m].how)}</li>`).join("")}</ol>
  </section>`);
  $("jf").addEventListener("submit", e => {
    e.preventDefault();
    const c = cleanCode($("code").value);
    if (c.length === 4) location.hash = "join=" + c;
  });
}

function route() {
  const h = location.hash.slice(1);
  if (h === "host") return LD.hostSetup();
  if (h.startsWith("host=")) return LD.hostResume(cleanCode(h.slice(5)));
  if (h.startsWith("join=")) return LD.join(cleanCode(h.slice(5)));
  home();
}

window.LD = Object.assign(window.LD || {}, { CFG, G, esc, store, view, ord, $, tiles, wordTiles, prompt, patchPrompt, initAudio, audioOn, sfx, speech,
  relay, qrSvg, newCode, cleanCode, joinUrl, stayAwake, notSetUp, home, configured: () => !!CFG.firebase, LOGO });
window.addEventListener("hashchange", route);
document.addEventListener("DOMContentLoaded", route);
}
