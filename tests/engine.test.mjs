// Tests for the Wordloom engine (pure logic, no DOM).
// Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, submitPath, letterAt, findableWords, scoreWord } from '../game/src/engine.js';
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
