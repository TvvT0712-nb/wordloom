// Wordloom engine: pure game logic, no DOM.
// A 5x5 letter board. Trace adjacent tiles to spell a word. The first word
// weaves a coloured thread onto the board; every later word must CROSS an
// existing thread to score. Crossing more threads pays more.
import { WORDS, isWord } from './words.js';
import { mulberry32 } from './rng.js';

export const SIZE = 5;
export const ROUND_SECONDS = 180;
// A word of 6+ letters earns a long-word bonus; weaving TAPESTRY_GOAL words
// completes the tapestry for a one-off bonus. Both are visible depth: the
// player always has a next thing to chase beyond the next word.
export const LONG_WORD_MIN = 6;
export const LONG_WORD_BONUS = 20;
export const TAPESTRY_GOAL = 8;
export const TAPESTRY_BONUS = 100;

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
  // Keep the best grid seen, so even if no grid passes in 400 tries the
  // board handed back is the most playable one generated, never a bare miss.
  let bestGrid = grid;
  let bestCount = findableWords({ grid }).length;
  let attempts = 0;
  while (attempts < 400) {
    const count = findableWords({ grid }).length;
    if (count > bestCount) {
      bestCount = count;
      bestGrid = grid;
    }
    if (vowelsOk(grid) && count >= 12) break;
    grid = randomGrid(rand);
    attempts++;
  }
  if (bestCount < 12) grid = bestGrid;
  const game = {
    seed,
    grid,
    score: 0,
    found: [],
    woven: new Set(),
    threads: [],
    timeLeft: ROUND_SECONDS,
    over: false,
    goalMet: false,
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
        goalMet: game.goalMet,
      };
    },
  };
  return game;
}

export function letterAt(game, row, col) {
  return game.grid[row * SIZE + col];
}

// Typing state machine: the player types letters one at a time and the game
// traces a path. Many paths can spell the same prefix, so the typer keeps
// every path consistent with the letters typed so far and shows the first;
// when the next letter cannot extend the shown path but can extend another,
// the shown path switches to a viable one. Typing a word that is on the
// board therefore always traces it, instead of dying in a greedy dead end
// (a greedy first match walks into one: typing UNION on one board stops at
// UNN, typing SPACE on seed 2 stops at S). States are capped so a board of
// one repeated letter cannot blow the set up.
export function createTyper(game) {
  const MAX_STATES = 200;
  let states = [];
  const nodeFor = (path) => {
    let node = TRIE;
    for (const t of path) {
      node = node.next.get(game.grid[t]);
      if (!node) return null;
    }
    return node;
  };
  return {
    get path() {
      return states.length ? states[0].path : [];
    },
    // Rebuild the state set from a clicked path (one state; typing extends it).
    sync(path) {
      states = [{ path: [...path], node: nodeFor(path) }];
    },
    reset() {
      states = [];
    },
    // Type one letter; returns the displayed path, or null if no path can
    // extend with this letter.
    type(ch) {
      const seeds = states.length ? states : [{ path: [], node: TRIE }];
      const next = [];
      for (const s of seeds) {
        if (s.node === null) {
          // Clicked gibberish has no trie node: fall back to a greedy match.
          const last = s.path.length ? s.path[s.path.length - 1] : null;
          const cands = last === null ? [...Array(SIZE * SIZE).keys()] : NEIGHBOURS.get(last);
          const pick = cands.find((i) => !s.path.includes(i) && game.grid[i] === ch);
          if (pick !== undefined) next.push({ path: [...s.path, pick], node: null });
          continue;
        }
        const child = s.node.next.get(ch);
        if (!child) continue;
        const last = s.path.length ? s.path[s.path.length - 1] : null;
        const cands = last === null ? [...Array(SIZE * SIZE).keys()] : NEIGHBOURS.get(last);
        for (const i of cands) {
          if (s.path.includes(i) || game.grid[i] !== ch) continue;
          next.push({ path: [...s.path, i], node: child });
          if (next.length >= MAX_STATES) break;
        }
        if (next.length >= MAX_STATES) break;
      }
      if (!next.length) return null;
      states = next;
      return states[0].path;
    },
  };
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
  const bonuses = [];
  if (word.length >= LONG_WORD_MIN) bonuses.push({ kind: 'long', points: LONG_WORD_BONUS });
  if (!game.goalMet && game.found.length + 1 >= TAPESTRY_GOAL) {
    game.goalMet = true;
    bonuses.push({ kind: 'tapestry', points: TAPESTRY_BONUS });
  }
  const points =
    scoreWord(word, crossings) + bonuses.reduce((sum, b) => sum + b.points, 0);
  game.score += points;
  game.found.push(word);
  for (const t of path) game.woven.add(t);
  game.threads.push({ word, path: [...path], crossings, points, bonuses });
  return { ok: true, word, points, crossings, bonuses, goalMet: game.goalMet };
}
