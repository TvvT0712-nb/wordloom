// Wordloom UI: DOM rendering, input, timer, overlays, screenshot states.
// All rules live in engine.js; this file only shows them.
import { createGame, submitPath, findableWords, neighboursOf, SIZE } from './engine.js';

const THREAD_COLORS = ['#f2b544', '#5ec8e8', '#e87ab0', '#7be495', '#c99aff', '#ff8a5e', '#8affd8'];

const $ = (id) => document.getElementById(id);
const boardEl = $('board');
const svgEl = $('threads');
const params = new URLSearchParams(location.search);

let game = null;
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
    line.setAttribute('stroke-width', '7');
    line.setAttribute('stroke-linecap', 'round');
    line.setAttribute('stroke-linejoin', 'round');
    line.setAttribute('opacity', '0.85');
    svgEl.appendChild(line);
    for (const p of points) {
      const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      dot.setAttribute('cx', p.x);
      dot.setAttribute('cy', p.y);
      dot.setAttribute('r', '7');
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
    pts.textContent = `+${t.word.length * 10 + t.crossings * 25} pts${t.crossings ? ` (${t.crossings} crossing${t.crossings > 1 ? 's' : ''})` : ''}`;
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

function showOverlay(which) {
  $('overlay').hidden = false;
  for (const name of ['start', 'howto', 'end']) {
    $(`panel-${name}`).hidden = name !== which;
  }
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
  renderCurrent();
}

function onTypeLetter(ch) {
  if (!started || game.over) return;
  const last = path.length ? path[path.length - 1] : null;
  const candidates = last === null
    ? [...Array(SIZE * SIZE).keys()]
    : neighboursOf(last);
  for (const i of candidates) {
    if (!path.includes(i) && game.grid[i] === ch) {
      path.push(i);
      renderCurrent();
      return;
    }
  }
  say(`No “${ch.toUpperCase()}” next to the path.`, 'bad');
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
    say(`“${res.word.toUpperCase()}” woven for +${res.points} points${extra}`, 'good');
    path = [];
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
  renderBoard();
  renderCurrent();
  const stats = game.stats();
  $('final-score').textContent = stats.score;
  $('final-count').textContent = stats.wordsFound;
  $('final-best').textContent = stats.bestWord ? stats.bestWord.toUpperCase() : '—';
  const crossed = game.threads.reduce((n, t) => n + t.crossings, 0);
  $('final-cross').textContent = crossed;
  const list = $('final-list');
  list.innerHTML = '';
  for (const w of game.found) {
    const li = document.createElement('li');
    li.textContent = w;
    list.appendChild(li);
  }
  showOverlay('end');
}

function newGame(seed) {
  clearInterval(timerId);
  const s = seed ?? Math.floor(Math.random() * 1000000);
  game = createGame(s);
  path = [];
  started = true;
  hideOverlay();
  renderBoard();
  renderThreads();
  renderHud();
  renderCurrent();
  say('Trace a word on the board, then press Enter.');
  startTimer();
}

// Deterministic auto-play used by the ?shot= states (and only there).
function autoPlay(count) {
  const words = findableWords(game);
  let done = 0;
  for (const w of words) {
    if (done >= count) break;
    const p = game.pathFor(w);
    if (!p) continue;
    const res = submitPath(game, p);
    if (res.ok) done++;
  }
  return done;
}

function applyShotMode() {
  const shot = params.get('shot');
  if (!shot) return false;
  const seed = Number(params.get('seed') || '1') || 1;
  game = createGame(seed);
  path = [];
  started = true;
  renderBoard();
  if (shot === 'start') {
    renderThreads();
    renderHud();
    renderCurrent();
    showOverlay('start');
    started = false; // waiting on the Start button, like a fresh visit
    return true;
  }
  if (shot === 'play') {
    autoPlay(2);
    // Leave a third word half-traced so the shot shows a path in progress.
    const words = findableWords(game);
    for (const w of words) {
      if (game.found.includes(w)) continue;
      const p = game.pathFor(w);
      if (p && p.some((t) => game.woven.has(t))) {
        path = p.slice(0, Math.min(3, p.length));
        break;
      }
    }
    game.timeLeft = 142;
    renderThreads();
    renderHud();
    renderCurrent();
    const last = game.threads[game.threads.length - 1];
    if (last) {
      say(`“${last.word.toUpperCase()}” woven for +${last.word.length * 10 + last.crossings * 25} points — crossed ${last.crossings} thread${last.crossings === 1 ? '' : 's'}!`, 'good');
    }
    hideOverlay();
    return true;
  }
  if (shot === 'end') {
    autoPlay(5);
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
    const list = $('final-list');
    list.innerHTML = '';
    for (const w of game.found) {
      const li = document.createElement('li');
      li.textContent = w;
      list.appendChild(li);
    }
    showOverlay('end');
    return true;
  }
  return false;
}

export function init() {
  game = createGame(Math.floor(Math.random() * 1000000));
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
    renderCurrent();
  });
  $('btn-howto').addEventListener('click', () => showOverlay('howto'));
  $('btn-close-howto').addEventListener('click', () => {
    if (started) hideOverlay();
    else showOverlay('start');
  });

  document.addEventListener('keydown', (event) => {
    if (!$('overlay').hidden) {
      if (event.key === 'Enter' && !$('panel-start').hidden) newGame();
      if (event.key === 'Enter' && !$('panel-end').hidden) newGame();
      return;
    }
    if (/^[a-zA-Z]$/.test(event.key)) onTypeLetter(event.key.toLowerCase());
    else if (event.key === 'Enter') submitCurrent();
    else if (event.key === 'Backspace') {
      path.pop();
      renderCurrent();
    } else if (event.key === 'Escape') {
      path = [];
      renderCurrent();
    }
  });

  window.addEventListener('resize', renderThreads);

  if (!applyShotMode()) {
    showOverlay('start');
  }
}
