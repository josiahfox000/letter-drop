// A whole game: TV host, three phones, teams, wrong and right answers, auto-reveal, every round, podium.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { setup, answer, joinAs, send } from "./helpers.mjs";

const env = await setup();
after(() => env.close());
const T = { timeout: 15000 };

test("party: setup, join, play every round in teams, podium", async () => {
  const host = await env.page();
  await host.goto(env.url + "#host");
  await host.click('[data-k="teams"][data-v="2"]');
  await host.click('[data-k="perRound"][data-v="3"]');
  await host.click("#open");
  await host.waitForSelector("#roomcode", T);
  const code = (await host.textContent("#roomcode")).trim();
  assert.match(code, /^[A-Z]{4}$/);
  await host.waitForSelector("#qr svg", T);

  const chloe = await env.page(), sam = await env.page(), jo = await env.page();
  await joinAs(chloe, env.url, code, "Chloe");
  await joinAs(sam, env.url, code, "Sam");
  await joinAs(jo, env.url, code, "<b>Jo</b>");
  await host.waitForFunction(() => document.getElementById("pcount").textContent === "3", null, T);
  await chloe.waitForSelector("text=You're in!", T);
  assert.equal(await host.$("#chips b"), null, "names render as text");

  const thief = await env.page();
  await joinAs(thief, env.url, code, " chloe ");
  await thief.waitForSelector("text=already using that name", T);

  await host.click("#begin");
  await host.waitForSelector(".mode-title >> text=Starts With", T);
  await sam.waitForSelector(".mode-title >> text=Starts With", T);
  await sam.waitForSelector(".team", T);   // team badge shows once teams are picked

  // Word 1: Sam misses twice (out of tries), Chloe and Jo get it; everyone done -> TV reveals on its own.
  await host.click("#next");
  await sam.waitForSelector("#a", T);
  const w1 = await answer(host, code);
  assert.ok(!(await sam.textContent("#prompt")).toLowerCase().includes(w1), "phone prompt doesn't give the word away");
  await send(sam, "zzzz");
  await sam.waitForSelector("text=Not quite. 1 try left.", T);
  await send(sam, "yyyy");
  await sam.waitForSelector("text=Out of tries", T);
  await send(chloe, w1.toUpperCase());
  await chloe.waitForSelector(".status.good >> text=Got it!", T);
  await send(jo, w1);
  await host.waitForSelector(".verdict >> text=2 of 3 got it", T);
  await jo.waitForSelector("text=You got it!", T);
  await sam.waitForSelector("text=The word was", T);
  const chloeScore = Number(await chloe.textContent("#score"));
  assert.ok(chloeScore >= 500 && chloeScore <= 1000, `score ${chloeScore}`);

  // Rest of the game: the TV's "End this word" and "Next" buttons, checking each round's screen.
  const seen = new Set(["starts"]);
  for (let guard = 0; guard < 80; guard++) {
    if (await host.$(".podium")) break;
    if (await host.$("#stop")) { await host.click("#stop"); continue; }
    const mode = await host.evaluate(c => { const s = JSON.parse(localStorage.getItem("ld_host_" + c)); return s.game.questions[s.ref.state.q].mode; }, code);
    seen.add(mode);
    await host.click("#next");
    await host.waitForTimeout(150);
  }
  assert.deepEqual([...seen].sort(), ["missing", "mystery", "scramble", "spell", "starts"]);
  await host.waitForSelector(".podium", T);
  assert.match(await host.textContent("h1"), /team wins!/);
  await chloe.waitForSelector("text=Final results", T);
  assert.deepEqual(env.errors, []);
});

test("party: mystery word drops letters onto the phones", async () => {
  const host = await env.page();
  await host.goto(env.url + "#host");
  for (const m of ["starts", "missing", "scramble", "spell"]) await host.click(`[data-mode="${m}"]`);
  await host.click('[data-k="teams"][data-v="0"]');
  await host.click("#open");
  await host.waitForSelector("#roomcode", T);
  const code = (await host.textContent("#roomcode")).trim();
  const kid = await env.page();
  await joinAs(kid, env.url, code, "Kid");
  await host.waitForFunction(() => !document.getElementById("begin").disabled, null, T);
  await host.click("#begin");
  await host.click("#next");
  await kid.waitForSelector("#prompt .tiles", T);
  const filled = () => kid.$$eval("#prompt .tile:not(.blank)", t => t.length);
  assert.equal(await filled(), 0);
  await kid.waitForFunction(() => document.querySelectorAll("#prompt .tile:not(.blank)").length >= 1, null, { timeout: 12000 });
  await kid.fill("#a", "typing");
  await kid.waitForFunction(n => document.querySelectorAll("#prompt .tile:not(.blank)").length > n, await filled(), { timeout: 12000 });
  assert.equal(await kid.inputValue("#a"), "typing", "letters dropping in don't wipe what you're typing");
  await send(kid, await answer(host, code));
  await host.waitForSelector(".verdict >> text=1 of 1 got it", T);
  assert.deepEqual(env.errors, []);
});

test("party: phone reload keeps its result, same-name takeover asks first, team lists show", async () => {
  const host = await env.page();
  await host.goto(env.url + "#host");
  await host.click('[data-k="teams"][data-v="2"]');
  for (const m of ["missing", "mystery", "scramble", "spell"]) await host.click(`[data-mode="${m}"]`);
  await host.click("#open");
  await host.waitForSelector("#roomcode", T);
  const code = (await host.textContent("#roomcode")).trim();
  const mom = await env.page(), kid = await env.page();
  await joinAs(mom, env.url, code, "Mom");
  await joinAs(kid, env.url, code, "Kid");
  await host.waitForFunction(() => document.getElementById("pcount").textContent === "2", null, T);
  await mom.waitForSelector("text=You're in!", T);
  await host.click("#begin");
  await host.waitForSelector(".teamlists >> text=Mom", T);

  await host.click("#next");
  await mom.waitForSelector("#a", T);
  const w = await answer(host, code);
  await send(mom, "nope");
  await mom.waitForSelector("text=Not quite. 1 try left.", T);
  assert.equal(await mom.inputValue("#a"), "nope", "a wrong answer stays in the box to fix");
  await send(mom, w);
  await mom.waitForSelector(".status.good >> text=Got it!", T);
  await mom.reload();
  await mom.waitForSelector(".status.good >> text=Got it!", T);
  const delay = await mom.$eval("#bar", b => parseFloat(b.style.animationDelay));
  assert.ok(delay < -0.5, `timer bar picks up where it was (${delay})`);

  // A second "Mom" on another phone, while the first Mom's phone is away: asks before taking over.
  await mom.close();
  await host.waitForFunction(() => /of 1 answered/.test(document.getElementById("counts")?.textContent || ""), null, T);   // TV sees her phone go
  const mom2 = await env.page();
  await joinAs(mom2, env.url, code, "Mom");
  await mom2.waitForSelector("text=Someone already joined as Mom", T);
  await mom2.click("#me");
  await mom2.waitForSelector(".status.good >> text=Got it!", T);   // it's her seat, with her result
  assert.deepEqual(env.errors, []);
});
