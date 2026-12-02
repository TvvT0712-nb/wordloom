// Wordloom engine: pure game logic, no DOM.
// A 5x5 letter board. Trace adjacent tiles to spell a word. The first word
// weaves a coloured thread onto the board; every later word must CROSS an
// existing thread to score. Crossing more threads pays more.
import { WORDS, isWord } from './words.js';
import { mulberry32 } from './rng.js';

export const SIZE = 5;
export const ROUND_SECONDS = 180;

// Weighted letter frequencies (rough English), so boards stay playable.
const LETTER_BAG =
  'aaaaaaaaabbccddddeeeeeeeeeeee' +
  'ffgghhiiiiiiiiijkllllmmnnnnnn' +
  'oooooooopppqrrrrrrsssstttttt' +
  'uuuuuvvwwxyyz';

const NEIGHBOURS = new Map();
for (let i = 0; i < SIZE * SIZE; i++) {
  const r = Math.floor(i / SIZE);
  const c = i % SIZE;
  const list = [];
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < SIZE && nc >= 0 && nc < SIZE) list.push(nr * SIZE + nc);
    }
  }
  NEIGHBOURS.set(i, list);
}

export function neighboursOf(i) {
  return NEIGHBOURS.get(i);
}

function buildTrie() {
  const root = { word: null, next: new Map() };
  for (const w of WORDS) {
    let node = root;
    for (const ch of w) {
      if (!node.next.has(ch)) node.next.set(ch, { word: null, next: new Map() });
      node = node.next.get(ch);
    }
    node.word = w;
  }
  return root;
}

const TRIE = buildTrie();

// All dictionary words traceable on this board (any adjacent path, no tile reused).
export function findableWords(game) {
  const found = new Set();
  const grid = game.grid;
  const visit = (i, node, used) => {
    const ch = grid[i];
    const child = node.next.get(ch);
    if (!child) return;
    if (child.word) found.add(child.word);
    used.add(i);
    for (const n of NEIGHBOURS.get(i)) {
      if (!used.has(n)) visit(n, child, used);
    }
    used.delete(i);
  };
  for (let i = 0; i < grid.length; i++) visit(i, TRIE, new Set());
  return [...found].sort();
}

// One path spelling `word` on the board, or null. DFS, row-major order.
export function pathForWord(game, word) {
  const grid = game.grid;
  const path = [];
  const used = new Set();
  const dfs = (i, pos) => {
    if (grid[i] !== word[pos]) return null;
    path.push(i);
    used.add(i);
    if (pos === word.length - 1) return [...path];
    for (const n of NEIGHBOURS.get(i)) {
      if (used.has(n)) continue;
      const hit = dfs(n, pos + 1);
      if (hit) return hit;
    }
    path.pop();
    used.delete(i);
    return null;
  };
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] !== word[0]) continue;
    const hit = dfs(i, 0);
    if (hit) return hit;
    path.length = 0;
    used.clear();
  }
  return null;
}

function randomGrid(rand) {
  const grid = [];
  for (let i = 0; i < SIZE * SIZE; i++) {
    grid.push(LETTER_BAG[Math.floor(rand() * LETTER_BAG.length)]);
  }
  return grid;
}

function vowelsOk(grid) {
  return grid.filter((c) => 'aeiou'.includes(c)).length >= 6;
}

export function createGame(seed) {
  const rand = mulberry32(seed);
  let grid = randomGrid(rand);
  // Regenerate until the board is playable: enough vowels and enough words.
  let attempts = 0;
  while (attempts < 400) {
    const probe = { grid };
    if (vowelsOk(grid) && findableWords(probe).length >= 12) break;
    grid = randomGrid(rand);
    attempts++;
  }
  const game = {
    seed,
    grid,
    score: 0,
    found: [],
    woven: new Set(),
    threads: [],
    timeLeft: ROUND_SECONDS,
    over: false,
    pathFor(word) {
      return pathForWord(game, word);
    },
    tick(seconds) {
      if (game.over) return;
      game.timeLeft = Math.max(0, game.timeLeft - seconds);
      if (game.timeLeft === 0) game.over = true;
    },
    stats() {
      let bestWord = '';
      for (const w of game.found) {
        if (w.length > bestWord.length) bestWord = w;
      }
      return {
        wordsFound: game.found.length,
        bestWord,
        score: game.score,
        threads: game.threads.length,
      };
    },
  };
  return game;
}

export function letterAt(game, row, col) {
  return game.grid[row * SIZE + col];
}

// Score: 10 points per letter, +25 per thread crossed.
export function scoreWord(word, crossings) {
  return word.length * 10 + crossings * 25;
}

function pathWord(game, path) {
  return path.map((i) => game.grid[i]).join('');
}

export function submitPath(game, path) {
  if (game.over) return { ok: false, reason: 'Time is up — the round is over.' };
  if (!Array.isArray(path) || path.length < 3) {
    return { ok: false, reason: 'Words need at least 3 letters.' };
  }
  const seen = new Set();
  for (let k = 0; k < path.length; k++) {
    const tile = path[k];
    if (!Number.isInteger(tile) || tile < 0 || tile >= SIZE * SIZE) {
      return { ok: false, reason: 'That path leaves the board.' };
    }
    if (seen.has(tile)) return { ok: false, reason: 'A tile cannot be reused in one word.' };
    seen.add(tile);
    if (k > 0 && !NEIGHBOURS.get(path[k - 1]).includes(tile)) {
      return { ok: false, reason: 'Tiles must be adjacent — no jumping across the board.' };
    }
  }
  const word = pathWord(game, path);
  if (!isWord(word)) {
    return { ok: false, reason: `"${word.toUpperCase()}" is not in the dictionary.` };
  }
  if (game.found.includes(word)) {
    return { ok: false, reason: `"${word.toUpperCase()}" is already woven.` };
  }
  const crossings = path.filter((t) => game.woven.has(t)).length;
  if (game.found.length > 0 && crossings === 0) {
    return {
      ok: false,
      reason: 'New words must CROSS an existing thread — reuse a woven tile.',
    };
  }
  const points = scoreWord(word, crossings);
  game.score += points;
  game.found.push(word);
  for (const t of path) game.woven.add(t);
  game.threads.push({ word, path: [...path], crossings });
  return { ok: true, word, points, crossings };
}
