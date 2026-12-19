// Party test helpers: a static server for the repo, plus browser pages that load Firebase from node_modules
// and talk to the Firebase emulator. Each new page is its own phone (own sign-in and storage).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const config = `window.LETTER_CONFIG = {
  firebase: { apiKey: "demo-key", authDomain: "demo-letter-drop.firebaseapp.com", projectId: "demo-letter-drop", databaseURL: "http://127.0.0.1:9000?ns=demo-letter-drop-default-rtdb" },
  firebaseEmulator: { db: "http://127.0.0.1:9000", auth: "http://127.0.0.1:9099" } };`;

function serve() {
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    if (u.pathname === "/config.js") { res.writeHead(200, { "Content-Type": "text/javascript" }); return res.end(config); }
    const f = path.join(root, u.pathname === "/" ? "index.html" : decodeURIComponent(u.pathname));
    if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "Content-Type": types[path.extname(f)] || "application/octet-stream" });
    fs.createReadStream(f).pipe(res);
  });
  return new Promise(r => srv.listen(0, "127.0.0.1", () => r({ url: `http://127.0.0.1:${srv.address().port}/`, close: () => srv.close() })));
}

export async function setup() {
  const srv = await serve();
  const browser = await chromium.launch();
  const errors = [];
  async function page() {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx.route(/www\.gstatic\.com\/firebasejs\/[\d.]+\/(.+\.js)/, r =>
      r.fulfill({ contentType: "text/javascript", body: fs.readFileSync(path.join(root, "node_modules/firebase", r.request().url().split("/").pop())) }));
    await ctx.route(/cdn\.jsdelivr\.net\/npm\/qrcode-generator/, r =>
      r.fulfill({ contentType: "text/javascript", body: fs.readFileSync(path.join(root, "node_modules/qrcode-generator/qrcode.js")) }));
    await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
    const p = await ctx.newPage();
    p.on("pageerror", e => errors.push(e.message));
    return p;
  }
  return { url: srv.url, page, errors, close: async () => { await browser.close(); srv.close(); } };
}

// The TV keeps the answers; tests read the current word from its saved game.
export const answer = (host, code) => host.evaluate(c => {
  const s = JSON.parse(localStorage.getItem("ld_host_" + c));
  return s.game.questions[s.ref.state.q].word;
}, code);

export async function joinAs(p, url, code, name) {
  await p.goto(`${url}#join=${code}`);
  await p.fill("#nick", name);
  await p.click("#joinbtn");
}
export async function send(p, text) {
  await p.fill("#a", text);
  await p.click(".go");
}
