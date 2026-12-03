# Wordloom — weave words that cross

[![make.fun · u-janzen-madsen-2-build-a-word-game-people-want-to-1f4a2f01](https://make.fun/badge/u-janzen-madsen-2-build-a-word-game-people-want-to-1f4a2f01.svg)](https://make.fun/bounty/u-janzen-madsen-2-build-a-word-game-people-want-to-1f4a2f01?utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-build-a-word-game-people-want-to-1f4a2f01)
[![rank](https://make.fun/badge/u-janzen-madsen-2-build-a-word-game-people-want-to-1f4a2f01/TvvT0712-nb/wordloom/rank.svg)](https://make.fun/bounty/u-janzen-madsen-2-build-a-word-game-people-want-to-1f4a2f01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-build-a-word-game-people-want-to-1f4a2f01)
[![reward](https://make.fun/badge/u-janzen-madsen-2-build-a-word-game-people-want-to-1f4a2f01/TvvT0712-nb/wordloom/reward.svg)](https://make.fun/bounty/u-janzen-madsen-2-build-a-word-game-people-want-to-1f4a2f01?utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-build-a-word-game-people-want-to-1f4a2f01)

An original browser word game built for the [make.fun competition “Build a Word Game People Want to Play”](https://make.fun/bounty/u-janzen-madsen-2-build-a-word-game-people-want-to-1f4a2f01).

## The game

**Wordloom** is a 3-minute word game with one twist: every word you find stays on the board as a coloured thread, and your next word must **cross** a thread to score.

1. **Trace a word** — click or type letters on adjacent tiles (up, down, sideways, diagonal). At least 3 letters, a real English word.
2. **Weave it** — press Enter. Your word stays on the board as a coloured thread. 10 points per letter.
3. **Cross the threads** — after your first word, every new word must reuse a woven tile. Each crossing earns +25. Cross two threads, earn +50.
4. **Long words and the tapestry** — words of 6+ letters earn +20. Weave 8 words to complete the tapestry for +100.
5. **Beat the clock** — 3 minutes. Final score, best word and threads crossed are shown at the end.

## Play it

No install, no network. Serve `game/` with any static server and open `index.html`:

```sh
node serve.ts
# open http://localhost:8080
```

Mouse and keyboard both work: click tiles to trace (click the last tile to step back), type letters to trace, Backspace to step back, Enter to weave, Esc to clear.

## Layout

- `game/` — the game itself (static files, no build step): `index.html`, `style.css`, `src/engine.js` (pure rules), `src/words.js` (2,111-word dictionary), `src/rng.js` (seeded RNG), `src/ui.js`, `src/main.js`
- `tests/` — engine tests: `node --test tests/engine.test.mjs`
- `screenshots/` — 3 real renders of the game (start / mid-game / end)
- `main.ts` — the hand-in program: copies `game/` + `screenshots/` to the output dir and writes `dossier.json`
- `vendor/makefun-game.ts` — the make.fun dossier library, unchanged from the kit
- `tools/verify.mjs` — serves the game, screenshots the three states, and plays a full word end to end in headless Chrome

## License

MIT — see [LICENSE](LICENSE).

<sub>Entered on [make.fun](https://make.fun/?ref=kwj3kjn3&utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-build-a-word-game-people-want-to-1f4a2f01)</sub>
