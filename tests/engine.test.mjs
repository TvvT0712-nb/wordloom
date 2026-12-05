// Tests for the Wordloom engine (pure logic, no DOM).
// Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, submitPath, letterAt, findableWords, scoreWord, createTyper, neighboursOf } from '../game/src/engine.js';
import { WORDS, isWord } from '../game/src/words.js';
import { mulberry32 } from '../game/src/rng.js';

test('rng is deterministic for the same seed', () => {
  const a = mulberry32(42);
  const b = mulberry32(42);
  const seqA = [a(), a(), a(), a(), a()];
  const seqB = [b(), b(), b(), b(), b()];
  assert.deepEqual(seqA, seqB);
  assert.ok(seqA.every((v) => v >= 0 && v < 1));
});

test('rng differs across seeds', () => {
  assert.notEqual(mulberry32(1)(), mulberry32(2)());
});

test('word list is clean: lowercase, 3-8 letters, unique, sorted', () => {
  assert.ok(WORDS.length >= 300, `only ${WORDS.length} words`);
  const seen = new Set();
  for (const w of WORDS) {
    assert.match(w, /^[a-z]{3,8}$/, w);
    assert.ok(!seen.has(w), `duplicate ${w}`);
    seen.add(w);
  }
  assert.deepEqual(WORDS, [...WORDS].sort());
  assert.ok(isWord('apple'));
  assert.ok(!isWord('zzz'));
  assert.ok(!isWord('ap'));
});

test('grid is 5x5, deterministic per seed, has enough vowels', () => {
  const g1 = createGame(7);
  const g2 = createGame(7);
  assert.deepEqual(g1.grid, g2.grid);
  assert.equal(g1.grid.length, 25);
  const vowels = g1.grid.filter((c) => 'aeiou'.includes(c)).length;
  assert.ok(vowels >= 6, `only ${vowels} vowels`);
  assert.ok(g1.grid.every((c) => /^[a-z]$/.test(c)));
});

test('different seeds give different grids', () => {
  assert.notDeepEqual(createGame(1).grid, createGame(2).grid);
});

test('seeded grid always has at least 12 findable words', () => {
  for (const seed of [1, 2, 3, 4, 5, 11, 42, 99, 123, 777, 2026]) {
    const game = createGame(seed);
    const found = findableWords(game);
    assert.ok(found.length >= 12, `seed ${seed}: only ${found.length} findable`);
    assert.ok(found.every((w) => isWord(w)));
  }
});

test('letterAt maps row/col to the grid', () => {
  const game = createGame(5);
  assert.equal(letterAt(game, 0, 0), game.grid[0]);
  assert.equal(letterAt(game, 4, 4), game.grid[24]);
  assert.equal(letterAt(game, 2, 3), game.grid[13]);
});

test('submitPath accepts a valid first word on an adjacent path', () => {
  const game = createGame(11);
  const words = findableWords(game);
  assert.ok(words.length > 0);
  // Rebuild a path for the first findable word via the helper.
  const path = game.pathFor(words[0]);
  assert.ok(path, `no path for ${words[0]}`);
  const before = game.score;
  const res = submitPath(game, path);
  assert.equal(res.ok, true);
  assert.equal(res.word, words[0]);
  assert.ok(game.score > before);
  assert.ok(game.found.includes(words[0]));
});

test('submitPath rejects non-adjacent jumps', () => {
  const game = createGame(11);
  const res = submitPath(game, [0, 1, 24]); // 1 -> 24 jumps across the board
  assert.equal(res.ok, false);
  assert.match(res.reason, /adjacent/i);
});

test('submitPath rejects a tile reused inside one word', () => {
  const game = createGame(11);
  const res = submitPath(game, [0, 1, 0]);
  assert.equal(res.ok, false);
  assert.match(res.reason, /reuse/i);
});

test('submitPath rejects words under 3 letters', () => {
  const game = createGame(11);
  const res = submitPath(game, [0, 1]);
  assert.equal(res.ok, false);
  assert.match(res.reason, /3 letters/i);
});

test('submitPath rejects a non-dictionary string', () => {
  const game = createGame(11);
  // Find any adjacent pair+ that spells a non-word; brute force a 3-path.
  let rejected = false;
  outer: for (let a = 0; a < 25; a++) {
    for (const b of neighbours(a)) {
      for (const c of neighbours(b)) {
        if (c === a || c === b) continue;
        const w = game.grid[a] + game.grid[b] + game.grid[c];
        if (!isWord(w)) {
          const res = submitPath(game, [a, b, c]);
          assert.equal(res.ok, false);
          assert.match(res.reason, /dictionary/i);
          rejected = true;
          break outer;
        }
      }
    }
  }
  assert.ok(rejected, 'could not find a non-word 3-path to test');
});

test('second word must cross an existing thread', () => {
  const game = createGame(11);
  const words = findableWords(game);
  const p1 = game.pathFor(words[0]);
  assert.equal(submitPath(game, p1).ok, true);
  // Find a valid dictionary word whose path shares no tile with the first word.
  let tried = false;
  for (const w of words.slice(1)) {
    const p = game.pathFor(w);
    if (!p) continue;
    const shares = p.some((t) => game.woven.has(t));
    if (!shares) {
      const res = submitPath(game, p);
      assert.equal(res.ok, false);
      assert.match(res.reason, /cross/i);
      tried = true;
      break;
    }
  }
  assert.ok(tried, 'no non-crossing word found to test');
});

test('second word that crosses a thread is accepted and scores a bonus', () => {
  const game = createGame(11);
  const words = findableWords(game);
  const p1 = game.pathFor(words[0]);
  submitPath(game, p1);
  let accepted = false;
  for (const w of words.slice(1)) {
    const p = game.pathFor(w);
    if (!p) continue;
    if (p.some((t) => game.woven.has(t))) {
      const res = submitPath(game, p);
      assert.equal(res.ok, true, `crossing word ${w} rejected: ${res.reason}`);
      assert.ok(res.crossings >= 1);
      assert.ok(res.points > w.length * 10, 'crossing bonus missing');
      accepted = true;
      break;
    }
  }
  assert.ok(accepted, 'no crossing word found to test');
});

test('same word cannot be scored twice', () => {
  const game = createGame(11);
  const words = findableWords(game);
  const p = game.pathFor(words[0]);
  assert.equal(submitPath(game, p).ok, true);
  const again = submitPath(game, p);
  assert.equal(again.ok, false);
  assert.match(again.reason, /already/i);
});

test('scoreWord: length points plus crossing bonus', () => {
  assert.equal(scoreWord('cat', 0), 30);
  assert.equal(scoreWord('cats', 1), 40 + 25);
  assert.equal(scoreWord('planet', 2), 60 + 50);
});

test('long words earn a bonus', () => {
  // Find a seed whose board offers a 6+ letter word as the first weave.
  let game = null;
  let longWord = '';
  for (let seed = 1; seed <= 40 && !game; seed++) {
    const g = createGame(seed);
    const w = findableWords(g).find((x) => x.length >= 6);
    if (w) {
      game = g;
      longWord = w;
    }
  }
  assert.ok(game, 'no 6+ letter word found on 40 seeds');
  const res = submitPath(game, game.pathFor(longWord));
  assert.equal(res.ok, true);
  assert.equal(res.points, longWord.length * 10 + 20, `no long-word bonus on ${longWord}`);
});

test('tapestry goal pays +100 once at 8 words', () => {
  const game = createGame(11);
  let woven = 0;
  while (woven < 9) {
    const words = findableWords(game).filter((w) => !game.found.includes(w));
    let progressed = false;
    for (const w of [...words].sort((a, b) => b.length - a.length)) {
      const p = game.pathFor(w);
      if (!p) continue;
      if (game.found.length > 0 && !p.some((t) => game.woven.has(t))) continue;
      const before = game.score;
      const res = submitPath(game, p);
      assert.equal(res.ok, true, `${w} rejected: ${res.reason}`);
      if (woven === 7) {
        // 8th word: exactly +100 goal bonus on top of letter/crossing/long-word points.
        const base = w.length * 10 + res.crossings * 25 + (w.length >= 6 ? 20 : 0);
        assert.equal(res.points, base + 100, 'tapestry bonus missing on 8th word');
        assert.equal(game.goalMet, true);
      }
      if (woven === 8) {
        const base = w.length * 10 + res.crossings * 25 + (w.length >= 6 ? 20 : 0);
        assert.equal(res.points, base, 'tapestry bonus paid twice');
      }
      woven++;
      progressed = true;
      break;
    }
    assert.ok(progressed, `stuck after ${woven} words`);
  }
  assert.equal(game.found.length, 9);
});

test('seeded grid always has at least 12 findable words across 60 seeds', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const game = createGame(seed);
    const found = findableWords(game);
    assert.ok(found.length >= 12, `seed ${seed}: only ${found.length} findable`);
  }
});

test('typing traces any findable word, even where greedy fails', () => {
  // A greedy first match walks into a dead end (typing SPACE on seed 2 stops
  // at S, UNION on another board stops at UNN). The typer keeps every path
  // consistent with the letters typed, so any word on the board types clean.
  for (let seed = 1; seed <= 20; seed++) {
    const words = findableWords(createGame(seed)).filter((w) => w.length >= 5).slice(0, 5);
    assert.ok(words.length > 0, `seed ${seed}: no 5+ letter words`);
    for (const word of words) {
      // A fresh game per word: each word is woven as the first word, so no
      // crossing is required and the test isolates the typing itself.
      const game = createGame(seed);
      const typer = createTyper(game);
      for (const ch of word) {
        const traced = typer.type(ch);
        assert.ok(traced !== null, `seed ${seed}: typer stuck typing ${word} at ${ch}`);
      }
      assert.equal(typer.path.map((i) => game.grid[i]).join(''), word);
      const res = submitPath(game, typer.path);
      assert.equal(res.ok, true, `seed ${seed}: ${word} rejected: ${res.reason}`);
    }
  }
});

test('typer returns null when the letter cannot continue the path', () => {
  const game = createGame(11);
  const typer = createTyper(game);
  // Type a prefix, then a letter no neighbour holds.
  const first = game.grid[0];
  assert.ok(typer.type(first) !== null);
  const cands = neighboursOf(typer.path[typer.path.length - 1])
    .map((i) => game.grid[i]);
  const missing = 'abcdefghijklmnopqrstuvwxyz'.split('').find((c) => !cands.includes(c));
  assert.ok(missing, 'every letter is a neighbour here, cannot test null');
  assert.equal(typer.type(missing), null);
});

test('longest-first crossing play weaves 10 words and completes the tapestry on seed 3', () => {
  // Guards the round-2 staging premise: the ?shot=play/?shot=end states weave
  // longest-first with the crossing rule, exactly as ui.js autoPlay does.
  // Seed 3 (not 1): its board offers 6+ letter words, so the staged shots
  // demonstrate the long-word +20 as well as the tapestry +100.
  const game = createGame(3);
  const ranked = () => findableWords(game)
    .filter((w) => !game.found.includes(w))
    .map((w) => ({ w, p: game.pathFor(w) }))
    .filter((c) => c.p)
    .sort((a, b) => b.w.length - a.w.length || a.w.localeCompare(b.w));
  let woven = 0;
  for (const { p } of ranked()) {
    if (woven >= 10) break;
    const res = submitPath(game, p);
    if (res.ok) woven++;
  }
  assert.ok(woven >= 10, `only ${woven} words woven`);
  assert.equal(game.goalMet, true);
  assert.ok(game.score >= 1000, `score only ${game.score}`);
  assert.ok(game.stats().bestWord.length >= 6, `best word only ${game.stats().bestWord}`);
});

test('game ends after the timer and reports stats', () => {
  const game = createGame(11);
  const words = findableWords(game);
  submitPath(game, game.pathFor(words[0]));
  game.timeLeft = 0;
  assert.equal(game.over, false);
  game.tick(1);
  assert.equal(game.over, true);
  const stats = game.stats();
  assert.equal(stats.wordsFound, 1);
  assert.equal(stats.bestWord, words[0]);
});

// Small neighbour helper for the tests (mirrors engine adjacency).
function neighbours(i) {
  const r = Math.floor(i / 5);
  const c = i % 5;
  const out = [];
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < 5 && nc >= 0 && nc < 5) out.push(nr * 5 + nc);
    }
  }
  return out;
}
