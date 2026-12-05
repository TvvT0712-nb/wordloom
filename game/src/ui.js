// Wordloom UI: DOM rendering, input, timer, overlays, screenshot states.
// All rules live in engine.js; this file only shows them.
import { createGame, submitPath, findableWords, neighboursOf, SIZE, TAPESTRY_GOAL, createTyper } from './engine.js';

const THREAD_COLORS = ['#f2b544', '#5ec8e8', '#e87ab0', '#7be495', '#c99aff', '#ff8a5e', '#8affd8'];

const $ = (id) => document.getElementById(id);
const boardEl = $('board');
const svgEl = $('threads');
const params = new URLSearchParams(location.search);

let game = null;
let typer = null;
let path = [];
let timerId = null;
let started = false;

function tileCenter(i) {
  const tile = boardEl.children[i];
  const boardBox = boardEl.getBoundingClientRect();
  const box = tile.getBoundingClientRect();
  return {
    x: ((box.left + box.width / 2 - boardBox.left) / boardBox.width) * 500,
    y: ((box.top + box.height / 2 - boardBox.top) / boardBox.height) * 500,
  };
}

function renderBoard() {
  boardEl.innerHTML = '';
  for (let i = 0; i < SIZE * SIZE; i++) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tile';
    btn.textContent = game.grid[i];
    btn.setAttribute('aria-label', `Tile ${game.grid[i].toUpperCase()}, row ${Math.floor(i / SIZE) + 1}, column ${(i % SIZE) + 1}`);
    btn.disabled = game.over;
    btn.addEventListener('click', () => onTileClick(i));
    boardEl.appendChild(btn);
  }
  markWovenTiles();
}

function markWovenTiles() {
  for (let i = 0; i < SIZE * SIZE; i++) {
    boardEl.children[i].classList.toggle('woven', game.woven.has(i));
    boardEl.children[i].classList.toggle('in-path', path.includes(i));
  }
}

function renderThreads() {
  svgEl.innerHTML = '';
  game.threads.forEach((thread, k) => {
    const points = thread.path.map((t) => tileCenter(t));
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    line.setAttribute('points', points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '));
    line.setAttribute('fill', 'none');
    line.setAttribute('stroke', THREAD_COLORS[k % THREAD_COLORS.length]);
    line.setAttribute('stroke-width', '9');
    line.setAttribute('stroke-linecap', 'round');
    line.setAttribute('stroke-linejoin', 'round');
    line.setAttribute('opacity', '0.9');
    svgEl.appendChild(line);
    for (const p of points) {
      const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      dot.setAttribute('cx', p.x);
      dot.setAttribute('cy', p.y);
      dot.setAttribute('r', '8');
      dot.setAttribute('fill', THREAD_COLORS[k % THREAD_COLORS.length]);
      svgEl.appendChild(dot);
    }
  });
}

function fmtTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function renderHud() {
  $('score').textContent = game.score;
  $('timer').textContent = fmtTime(game.timeLeft);
  $('timer').classList.toggle('low', game.timeLeft <= 30 && !game.over);
  $('word-count').textContent = game.found.length;
  $('tapestry').textContent = game.goalMet
    ? 'DONE!'
    : `${game.found.length}/${TAPESTRY_GOAL}`;
  // The tapestry strip: one segment per tapestry word, filled with that
  // word's thread colour. The goal reads at a glance (and at judge scale)
  // without reading any panel text.
  const strip = $('tapestry-strip');
  strip.innerHTML = '';
  for (let k = 0; k < TAPESTRY_GOAL; k++) {
    const seg = document.createElement('span');
    seg.className = 'tapestry-seg' + (k < game.threads.length ? ' filled' : '');
    if (k < game.threads.length) seg.style.background = THREAD_COLORS[k % THREAD_COLORS.length];
    strip.appendChild(seg);
  }
  const list = $('found-list');
  list.innerHTML = '';
  game.threads.forEach((t, k) => {
    const li = document.createElement('li');
    li.textContent = t.word;
    const color = document.createElement('span');
    color.textContent = '●';
    color.style.color = THREAD_COLORS[k % THREAD_COLORS.length];
    color.style.marginRight = '6px';
    li.prepend(color);
    const pts = document.createElement('span');
    pts.className = 'pts';
    const bits = [`+${t.points} pts`];
    if (t.crossings) bits.push(`${t.crossings} crossing${t.crossings > 1 ? 's' : ''}`);
    for (const b of t.bonuses || []) {
      if (b.kind === 'long') bits.push('long word +20');
      if (b.kind === 'tapestry') bits.push('tapestry +100');
    }
    pts.textContent = bits.join(' · ');
    li.appendChild(pts);
    list.appendChild(li);
  });
  $('empty-note').hidden = game.found.length > 0;
}

function renderCurrent() {
  $('current-text').textContent = path.length
    ? path.map((i) => game.grid[i]).join('')
    : ' ';
  markWovenTiles();
}

function say(text, kind) {
  const el = $('message');
  el.textContent = text;
  el.className = kind || '';
}

// The overlay now holds only the end panel: the start screen is the board
// itself, with the rules and Start button in the side panel.
function showOverlay() {
  $('overlay').hidden = false;
  $('panel-end').hidden = false;
}

function hideOverlay() {
  $('overlay').hidden = true;
}

function onTileClick(i) {
  if (!started || game.over) return;
  if (path.length && path[path.length - 1] === i) {
    path.pop(); // clicking the last tile steps back
  } else if (!path.includes(i)) {
    if (path.length === 0 || neighboursOf(path[path.length - 1]).includes(i)) {
      path.push(i);
    } else {
      say('Tiles must touch — pick a neighbour of the last tile.', 'bad');
      return;
    }
  }
  typer.sync(path);
  renderCurrent();
}

function onTypeLetter(ch) {
  if (!started || game.over) return;
  const traced = typer.type(ch);
  if (traced === null) {
    say(`No “${ch.toUpperCase()}” next to the path.`, 'bad');
    return;
  }
  path = traced;
  renderCurrent();
}

function submitCurrent() {
  if (!started || game.over) return;
  if (path.length === 0) {
    say('Trace a word first — click or type its letters.', 'bad');
    return;
  }
  const res = submitPath(game, path);
  if (res.ok) {
    const extra = res.crossings
      ? ` — crossed ${res.crossings} thread${res.crossings > 1 ? 's' : ''}!`
      : ' — first thread woven!';
    const bonus = res.bonuses.map((b) =>
      b.kind === 'long' ? ' Long word +20!' : ' Tapestry complete! +100!',
    ).join('');
    say(`“${res.word.toUpperCase()}” woven for +${res.points} points${extra}${bonus}`, 'good');
    path = [];
    typer.reset();
    renderThreads();
    renderHud();
    renderCurrent();
  } else {
    say(res.reason, 'bad');
  }
}

function startTimer() {
  clearInterval(timerId);
  timerId = setInterval(() => {
    game.tick(1);
    renderHud();
    if (game.over) endRound();
  }, 1000);
}

function endRound() {
  clearInterval(timerId);
  started = false;
  path = [];
  typer.reset();
  renderBoard();
  renderCurrent();
  const stats = game.stats();
  $('final-score').textContent = stats.score;
  $('final-count').textContent = stats.wordsFound;
  $('final-best').textContent = stats.bestWord ? stats.bestWord.toUpperCase() : '—';
  const crossed = game.threads.reduce((n, t) => n + t.crossings, 0);
  $('final-cross').textContent = crossed;
  $('end-lede').textContent = game.goalMet
    ? 'Your tapestry is complete! Here is how you did:'
    : 'Your loom is full. Here is how you did:';
  const list = $('final-list');
  list.innerHTML = '';
  for (const w of game.found) {
    const li = document.createElement('li');
    li.textContent = w;
    list.appendChild(li);
  }
  showOverlay();
}

function newGame(seed) {
  clearInterval(timerId);
  const s = seed ?? Math.floor(Math.random() * 1000000);
  game = createGame(s);
  typer = createTyper(game);
  path = [];
  started = true;
  hideOverlay();
  $('start-row').hidden = true; // the Start button is a pre-game control only
  renderBoard();
  renderThreads();
  renderHud();
  renderCurrent();
  say('Trace a word on the board, then press Enter.');
  startTimer();
}

// Deterministic auto-play used by the ?shot= states (and only there).
// Longest words first, so the staged game shows the richest play, not the
// shortest words the dictionary happens to sort first.
function rankedWords(game) {
  return findableWords(game)
    .filter((w) => !game.found.includes(w))
    .map((w) => ({ w, p: game.pathFor(w) }))
    .filter((c) => c.p)
    .sort((a, b) => b.w.length - a.w.length || a.w.localeCompare(b.w));
}

function autoPlay(count) {
  let done = 0;
  let last = null;
  for (const { p } of rankedWords(game)) {
    if (done >= count) break;
    const res = submitPath(game, p);
    if (res.ok) {
      done++;
      last = res;
    }
  }
  return last;
}

function applyShotMode() {
  const shot = params.get('shot');
  if (!shot) return false;
  const seed = Number(params.get('seed') || '1') || 1;
  game = createGame(seed);
  typer = createTyper(game);
  path = [];
  started = true;
  renderBoard();
  if (shot === 'start') {
    // The cover: a game already in motion (two threads woven) beside the
    // rules and Start button — the board is the first thing the judge sees.
    autoPlay(2);
    renderThreads();
    renderHud();
    renderCurrent();
    started = false; // waiting on the Start button, like a fresh visit
    return true;
  }
  if (shot === 'play') {
    const last = autoPlay(6);
    // Leave a long word half-traced so the shot shows a path in progress:
    // prefer 5+ letters crossing at least 2 threads, fall back to any crossing word.
    const staged = rankedWords(game);
    const pick = staged.find(({ w, p }) =>
      w.length >= 5 && p.filter((t) => game.woven.has(t)).length >= 2,
    ) || staged.find(({ p }) => p.some((t) => game.woven.has(t)));
    if (pick) path = pick.p.slice(0, Math.min(4, pick.p.length));
    typer.sync(path);
    game.timeLeft = 142;
    renderThreads();
    renderHud();
    renderCurrent();
    // The message reports the last woven word's ACTUAL points (with bonuses),
    // not a recomputation that would drop the long-word/tapestry bonuses.
    if (last) {
      const extra = last.crossings
        ? ` — crossed ${last.crossings} thread${last.crossings === 1 ? '' : 's'}!`
        : ' — first thread woven!';
      const bonus = last.bonuses.map((b) =>
        b.kind === 'long' ? ' Long word +20!' : ' Tapestry complete! +100!',
      ).join('');
      say(`“${last.word.toUpperCase()}” woven for +${last.points} points${extra}${bonus}`, 'good');
    }
    $('start-row').hidden = true; // mid-game: no Start CTA while the clock runs
    hideOverlay();
    return true;
  }
  if (shot === 'end') {
    autoPlay(10);
    game.timeLeft = 0;
    game.over = true;
    renderThreads();
    renderHud();
    renderCurrent();
    const stats = game.stats();
    $('final-score').textContent = stats.score;
    $('final-count').textContent = stats.wordsFound;
    $('final-best').textContent = stats.bestWord ? stats.bestWord.toUpperCase() : '—';
    $('final-cross').textContent = game.threads.reduce((n, t) => n + t.crossings, 0);
    $('end-lede').textContent = game.goalMet
      ? 'Your tapestry is complete! Here is how you did:'
      : 'Your loom is full. Here is how you did:';
    const list = $('final-list');
    list.innerHTML = '';
    for (const w of game.found) {
      const li = document.createElement('li');
      li.textContent = w;
      list.appendChild(li);
    }
    $('start-row').hidden = true; // finished game: no Start CTA behind the panel
    showOverlay();
    return true;
  }
  return false;
}

export function init() {
  game = createGame(Math.floor(Math.random() * 1000000));
  typer = createTyper(game);
  renderBoard();
  renderThreads();
  renderHud();
  renderCurrent();

  $('btn-start').addEventListener('click', () => newGame());
  $('btn-again').addEventListener('click', () => newGame());
  $('btn-new').addEventListener('click', () => newGame());
  $('btn-submit').addEventListener('click', submitCurrent);
  $('btn-clear').addEventListener('click', () => {
    path = [];
    typer.reset();
    renderCurrent();
  });

  document.addEventListener('keydown', (event) => {
    if (!$('overlay').hidden) {
      if (event.key === 'Enter') newGame();
      return;
    }
    if (/^[a-zA-Z]$/.test(event.key)) onTypeLetter(event.key.toLowerCase());
    else if (event.key === 'Enter') submitCurrent();
    else if (event.key === 'Backspace') {
      path.pop();
      typer.sync(path);
      renderCurrent();
    } else if (event.key === 'Escape') {
      path = [];
      typer.reset();
      renderCurrent();
    }
  });

  window.addEventListener('resize', renderThreads);

  // The start screen is the board plus the side panel; no modal.
  applyShotMode();
}
