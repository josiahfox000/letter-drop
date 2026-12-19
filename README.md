# Letter Drop

A living-room spelling showdown for a big group. One screen on the TV hosts; everyone joins on their phone with a QR code or a 4-letter room code, and the whole room answers each word at the same time.

## How it plays

Five kinds of rounds, each a few words long. Right answers score 1000 points if instant, sliding to 500 at the buzzer.

1. **Starts With** – the meaning and the first letter; type the whole word.
2. **Missing Letters** – the tricky letters are blanked out.
3. **Mystery Word** – letters drop in one at a time; the sooner you get it, the more you score.
4. **Scramble** – unscramble the letters; a hint appears halfway.
5. **Spelling Bee** – the TV says the word and a sentence out loud; spell it.

The host picks, per game: everyone for themselves or 2–4 teams (team score is the average per player, so uneven teams are fair), Chill / Medium / Spicy words, 3–5 words per round, which rounds to play, and extra thinking time. Answer boxes turn off autocorrect.

## Tech

- Plain HTML, CSS and JavaScript with no build step. Can be added to a phone's home screen.
- `game.js` holds the rules (building questions, judging, scoring, teams). `host.js` is the TV, which is the referee. `player.js` is a phone. `relay.js` is a thin wrapper over Firebase Realtime Database with anonymous sign-in.
- It uses **Needle Drop's Firebase project**. Letter Drop games live in the same `rooms` list and fit Needle Drop's database rules (`database.rules.json` is a copy), so there's nothing extra to set up. Firebase only allows sign-in from approved sites, so host it on the same site as Needle Drop (`josiahfox000.github.io`), or add the new site under Firebase **Authentication → Settings → Authorized domains**.
- `words.js` has 240 words in three levels, each with a definition and an example sentence.
- Spoken words use the browser's built-in speech. On an iPhone or iPad, the ring/silent switch can mute it.

## Development

- `npm install`, then `npm test` for the rules and word list.
- `npm run test:fb` plays whole games in headless Chromium (a TV and several phones) against the Firebase emulator (needs Java).
