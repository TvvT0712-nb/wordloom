// Screenshot + interaction check for Wordloom, via Chrome DevTools Protocol.
// Usage: node tools/verify.mjs
//  1. Serves game/ on a local port (spawns `node serve.ts`).
//  2. Launches headless Chrome, opens the three ?shot= states, screenshots them.
//  3. Plays the real game: clicks Start, types a word, submits it, checks the
//     score updates and a thread appears. Fails loudly on any error.
import { spawn, execFile } from 'node:child_process';
import { writeFileSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`;
const PORT = 8137;
const BASE = `http://127.0.0.1:${PORT}`;
// The staged states come from shots.json (the dossier's own source of truth),
// so the seed can never drift between the screenshots and the submission.
const SHOTS = JSON.parse(readFileSync('shots.json', 'utf8')).map((s) => ({
  name: s.name,
  url: `${BASE}/${s.query}`,
}));

function launchChrome(port) {
  return spawn(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu',
    `--remote-debugging-port=${port}`, '--window-size=1280,950', 'about:blank',
  ], { stdio: 'ignore' });
}

async function getWsUrl(port) {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      const data = await res.json();
      return data.webSocketDebuggerUrl;
    } catch { await sleep(250); }
  }
  throw new Error('Chrome DevTools endpoint never came up');
}

let msgId = 0;
const pending = new Map();
function cdpSend(ws, method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, { resolve, reject });
    const msg = { id, method, params };
    if (sessionId) msg.sessionId = sessionId;
    ws.send(JSON.stringify(msg));
  });
}

async function main() {
  const server = spawn('node', ['serve.ts', '--port', String(PORT)], { cwd: process.cwd(), stdio: 'ignore' });
  const chrome = launchChrome(9223);
  try {
    await sleep(800);
    const browserWs = new WebSocket(await getWsUrl(9223));
    await new Promise((r) => { browserWs.onopen = r; });
    browserWs.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message}`));
        else resolve(msg.result);
      }
    };
    const { targetId } = await cdpSend(browserWs, 'Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdpSend(browserWs, 'Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params = {}) => cdpSend(browserWs, method, params, sessionId);
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 950, deviceScaleFactor: 1, mobile: false });

    const errors = [];
    browserWs.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.method === 'Runtime.exceptionThrown') {
        errors.push(msg.params.exceptionDetails?.text || 'page exception');
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        errors.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
      }
    });

    const shot = async (url, file) => {
      await send('Page.navigate', { url });
      await sleep(1200);
      const { data } = await send('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
      writeFileSync(`screenshots/${file}`, Buffer.from(data, 'base64'));
      console.log(`shot ${file} written`);
    };

    for (const s of SHOTS) await shot(s.url, s.name);

    // --- Interactive play-through on the live game (no ?shot=) ---
    await send('Page.navigate', { url: `${BASE}/` });
    await sleep(1000);
    const evalJs = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(`page eval failed: ${r.exceptionDetails.text} ${r.exceptionDetails.exception?.description ?? ''}`);
      return r.result.value;
    };

    // Start screen is showing; click Start.
    await evalJs(`document.getElementById('btn-start').click(); true`);
    await sleep(300);
    const started = await evalJs(`document.getElementById('overlay').hidden`);
    if (!started) throw new Error('overlay did not hide after Start');

    // Find a real word on this random board and click its tiles.
    const played = await evalJs(`(async () => {
      const eng = await import('./src/engine.js');
      const tiles = [...document.querySelectorAll('.tile')].map(t => t.textContent);
      const grid = tiles.join('');
      const game = { grid: tiles };
      const words = eng.findableWords(game);
      if (!words.length) return { ok: false, reason: 'no findable word on this board' };
      const w = words[0];
      const p = eng.pathForWord(game, w);
      for (const i of p) document.querySelectorAll('.tile')[i].click();
      document.getElementById('btn-submit').click();
      await new Promise(r => setTimeout(r, 200));
      return { ok: true, word: w, score: document.getElementById('score').textContent,
               found: document.querySelectorAll('#found-list li').length,
               msg: document.getElementById('message').textContent };
    })()`);
    console.log('play-through:', JSON.stringify(played));
    if (!played.ok) throw new Error(played.reason);
    if (Number(played.score) < played.word.length * 10) throw new Error('score did not increase');
    if (played.found !== 1) throw new Error('found list did not update');
    const threads = await evalJs(`document.querySelectorAll('#threads polyline').length`);
    if (threads < 1) throw new Error('no thread drawn after weaving a word');
    console.log('interactive play-through OK: word', played.word, 'score', played.score);

    if (errors.length) throw new Error(`page errors: ${errors.join(' | ')}`);
    console.log('VERIFY OK — no page errors');
  } finally {
    chrome.kill();
    server.kill();
  }
}

main().catch((err) => {
  console.error('VERIFY FAILED:', err.message);
  process.exit(1);
});
