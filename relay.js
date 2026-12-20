// Letter Drop party relay (same design as Needle Drop's): a thin wrapper over Firebase Realtime Database + anonymous sign-in.
// Uses the global `firebase` compat SDK. Browser: window.LDRelay. Node tests: module.exports.
(function (root) {

function createRelay(cfg) {
  const fb = root.firebase, name = cfg.appName || "[DEFAULT]";
  const app = fb.apps.find(a => a.name === name) || fb.initializeApp(cfg.firebase, name);
  const auth = app.auth(), db = app.database();
  if (cfg.emulator) {
    auth.useEmulator(cfg.emulator.auth, { disableWarnings: true });
    const u = new URL(cfg.emulator.db); db.useEmulator(u.hostname, +u.port);
  }
  const SV = fb.database.ServerValue.TIMESTAMP;
  const R = (code, path = "") => db.ref(`rooms/${code}${path ? "/" + path : ""}`);
  const clean = o => JSON.parse(JSON.stringify(o));   // Firebase refuses undefined values
  const listen = (ref, ev, fn) => { ref.on(ev, fn); return () => ref.off(ev, fn); };
  let uid = null, readyP = null, offset = 0;
  db.ref(".info/serverTimeOffset").on("value", s => { offset = s.val() || 0; });   // so every device agrees on the time

  // Signs in anonymously once; the browser keeps the same sign-in across reloads.
  function ready() {
    return readyP ||= new Promise((res, rej) => {
      let tried = false;
      const off = auth.onAuthStateChanged(u => {
        if (u) { off(); uid = u.uid; res(uid); }
        else if (!tried) { tried = true; auth.signInAnonymously().catch(rej); }
      });
    });
  }

  return {
    ready,
    uid: () => uid,
    serverNow: () => Date.now() + offset,
    close() { db.goOffline(); return app.delete().catch(() => {}); },

    // ----- host -----
    async createRoom(code, songCount, state) {
      try { await R(code).update({ host: uid, createdAt: SV, songCount, state: state || { phase: "lobby", song: 0 } }); }
      catch (e) { if (/permission/i.test(e.message)) throw new Error("exists"); throw e; }
    },
    async cleanupOldRooms() {
      try {
        const snap = await db.ref("rooms").orderByChild("createdAt").startAt(1).endAt(Date.now() - 86400000 - 60000).limitToFirst(20).once("value");
        await Promise.all(Object.keys(snap.val() || {}).map(c => R(c).remove().catch(() => {})));
      } catch {}
    },
    setState: (code, state) => R(code, "state").set(clean(state)),
    setScore: (code, pid, score) => R(code, `players/${pid}/score`).set(score),
    setTeam: (code, pid, team) => R(code, `players/${pid}/team`).set(team),
    // A player's result for the current word (and their new score), which their phone reads.
    setResult: (code, pid, res, score) => R(code, `players/${pid}`).update(clean(score == null ? { res } : { res, score })),
    addPlayer: (code, pid, { name, uid: puid }) => R(code, `players/${pid}`).set({ name, uid: puid, score: 0, online: false, joinedAt: SV }),
    setPlayerUid: (code, pid, puid) => R(code, `players/${pid}/uid`).set(puid),
    answerClaim: (code, key, result) => R(code, `claims/${key}/result`).set(result),
    pushFeed: (code, item) => R(code, "feed").push(clean(item)),
    onClaims: (code, cb) => listen(R(code, "claims"), "child_added", s => { const c = s.val(); if (c && !c.result) cb(s.key, c); }),
    onGuesses: (code, song, cb) => listen(R(code, `guesses/${song}`).orderByChild("at"), "child_added", s => cb(s.key, s.val())),

    // ----- everyone -----
    onState: (code, cb) => listen(R(code, "state"), "value", s => cb(s.val())),
    onPlayers: (code, cb) => listen(R(code, "players"), "value", s => cb(s.val() || {})),
    onFeed: (code, cb) => listen(R(code, "feed").limitToLast(40), "child_added", s => cb(s.key, s.val())),
    roomExists: async code => (await R(code, "host").once("value")).exists(),

    // ----- player -----
    // Asks the host for a name. Resolves to the player id, or "taken".
    claim(code, name, takeover) {
      const ref = R(code, "claims").push();
      return new Promise((res, rej) => {
        const t = setTimeout(() => { off(); rej(new Error("timeout")); }, 10000);
        const off = listen(ref.child("result"), "value", s => { if (s.exists()) { clearTimeout(t); off(); res(s.val()); } });
        ref.set(takeover ? { uid, name, takeover: true } : { uid, name }).catch(e => { clearTimeout(t); off(); rej(e); });
      });
    },
    // Marks the player online now and after every reconnect; offline when the connection drops.
    setOnline(code, pid) {
      const ref = R(code, `players/${pid}/online`);
      this._offOnline?.();
      this._offOnline = listen(db.ref(".info/connected"), "value", s => {
        if (s.val() === true) ref.onDisconnect().set(false).then(() => ref.set(true)).catch(() => {});
      });
      return ref.set(true);
    },
    stopOnline(code, pid) { this._offOnline?.(); this._offOnline = null; return R(code, `players/${pid}/online`).onDisconnect().cancel().catch(() => {}); },
    guess: (code, song, pid, text) => R(code, `guesses/${song}`).push({ pid, text: String(text).slice(0, 80), at: SV })
  };
}

const api = { createRelay };
if (typeof module !== "undefined" && module.exports) module.exports = api; else root.LDRelay = api;
})(typeof window !== "undefined" ? window : globalThis);
