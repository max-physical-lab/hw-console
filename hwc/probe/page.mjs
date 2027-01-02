// The page's share of a drag, measured in a real browser: node page.mjs <url> [secs]   (env PLAYWRIGHT=<playwright-core's folder>,
// CHROME=<channel, default chrome>, SHOT=<png>, CHECK=1: exit 1 over a limit). It opens a hub's control page, picks Stream, drags the platform with real pointer
// input (moves the machine: a simulated one only) and prints, ms, p50 / p95:
//   send    pointer event → the page's `stream` send
//   draw    pointer event → the first 3D draw after that send (what the hand drags)
//   goal    send → a frame that shows the target (or a later one) arrives
//   held    frame arrival → the page reads its joints to draw them (its playout)
//   shown   send → that frame's joints read (the drawn machine's goal)
const { chromium } = await import(process.env.PLAYWRIGHT ? `${process.env.PLAYWRIGHT}/index.mjs` : 'playwright-core');
const [url, secs = '6'] = process.argv.slice(2);

const address = new URL(url);
address.searchParams.set('embed', '1'); // the machine's own page: without it the host answers with the shell, whose frames this tap does not see

const tap = () => {
  const log = window.__probe = { pointer: [], send: [], draw: [], frames: [], asks: [], types: {} };
  const now = () => performance.now();
  addEventListener('pointermove', (e) => log.pointer.push(e.timeStamp), true);
  const ask = window.fetch;
  window.fetch = async (u, o) => {
    const t = now(), r = await ask(u, o);
    if (String(u).includes('/api/place')) log.asks.push(now() - t);
    return r;
  };
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (text) {
    const m = JSON.parse(text);
    window.__probe.types[m.type] = (window.__probe.types[m.type] ?? 0) + 1;
    if (m.type === 'stream') log.send.push({ at: now(), key: `${m.target[0]},${m.target[1]}`, pointer: log.pointer.at(-1) });
    return send.call(this, text);
  };
  const parse = JSON.parse;
  JSON.parse = function (text, reviver) {
    const m = parse.call(this, text, reviver);
    if (m?.type === 'frame' && Array.isArray(m.q)) {
      const goal = m.host?.stream?.target, rec = { at: now(), goal: goal ? `${goal[0]},${goal[1]}` : null, read: null };
      const q = m.q;
      Object.defineProperty(m, 'q', { enumerable: true, get: () => { rec.read ??= now(); return q; } });
      log.frames.push(rec);
    }
    return m;
  };
  for (const C of [window.WebGL2RenderingContext, window.WebGLRenderingContext])
    for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'multiDrawElementsWEBGL']) {
      const f = C?.prototype[name];
      if (f) C.prototype[name] = function (...a) { const t = now(); if (t - (log.draw.at(-1) ?? 0) > 4) log.draw.push(t); return f.apply(this, a); };
    }
};

// powered first, by a socket that leaves again (the page's Stream is locked while the motors are off)
await new Promise((done, fail) => {
  const ws = new WebSocket(new URL('/ws', url.replace(/^http/, 'ws')));
  let asked = 0;
  const end = setTimeout(() => fail(new Error('never powered')), 180000);
  ws.onmessage = ({ data }) => {
    const f = JSON.parse(data);
    if (f.type !== 'frame') return;
    if (f.host.power.state === 'on') { clearTimeout(end); ws.close(); done(); }
    else if (f.power_can.enable === null && Date.now() - asked > 3000) { asked = Date.now(); ws.send('{"type":"power","action":"enable"}'); }
  };
});

const browser = await chromium.launch({ channel: process.env.CHROME || 'chrome', headless: true, args: ['--use-angle=default', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.addInitScript(tap);
await page.goto(address.href);
await page.waitForFunction(() => window.__probe.frames.length > 20, null, { timeout: 180000 });
await page.getByRole('button', { name: /^stream/i }).or(page.getByRole('radio', { name: /^stream/i })).first().click({ timeout: 60000 });
await page.waitForTimeout(2500);

// a point of the view on the platform: pressed and moved until the page streams
const box = await page.locator('canvas').first().boundingBox();
let grab = null;
for (const [fx, fy] of [0.58, 0.5, 0.55, 0.45, 0.62, 0.4].flatMap((x) => [0.45, 0.26, 0.4, 0.3, 0.5, 0.55].map((y) => [x, y]))) {
  const x = box.x + box.width * fx, y = box.y + box.height * fy;
  const before = await page.evaluate(() => window.__probe.send.length);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 20, y, { steps: 3 });
  await page.waitForTimeout(120);
  if (await page.evaluate((n) => window.__probe.send.length > n, before)) { grab = [x, y]; break; }
  await page.mouse.up();
}
if (!grab && process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
if (!grab) throw new Error(`no platform found to drag: ${errors.slice(0, 3)}`);
await page.evaluate(() => { for (const [k, v] of Object.entries(window.__probe)) if (k === 'types') window.__probe.types = {}; else v.length = 0; });
const t0 = Date.now(), hz = 60;
for (let i = 0; i < Number(secs) * hz; i++) {
  const a = 2 * Math.PI * 0.5 * i / hz, r = 16 + i * 0.002; // small: a target past the machine's reach is slid, and no frame would name it
  await page.mouse.move(grab[0] + r * Math.sin(a), grab[1] + r * (1 - Math.cos(a)) / 2);
  const wait = t0 + (i + 1) * 1000 / hz - Date.now();
  if (wait > 0) await page.waitForTimeout(wait);
}
if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
await page.mouse.up();
await page.waitForTimeout(1500);
const log = await page.evaluate(() => window.__probe);
await browser.close();

const pct = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s.length ? +s[Math.min(s.length - 1, Math.floor(q * s.length))].toFixed(1) : null; };
const both = (xs) => [pct(xs, 0.5), pct(xs, 0.95)];
const index = new Map(log.send.map((s, i) => [s.key, i]));
const goal = [], shown = [];
let g = 0, d = 0;
for (const f of log.frames) {
  const i = index.get(f.goal);
  if (i === undefined) continue;
  for (; g <= i; g++) if (f.at >= log.send[g].at) goal.push(f.at - log.send[g].at);
  if (f.read !== null) for (; d <= i; d++) if (f.read >= log.send[d].at) shown.push(f.read - log.send[d].at);
}
const gaps = log.draw.slice(1).map((t, i) => t - log.draw[i]);
const out = {
  pointer: log.pointer.length, sends: log.send.length,
  send: both(log.send.map((s) => s.at - s.pointer)),
  draw: both(log.send.flatMap((s) => { const t = log.draw.find((x) => x >= s.at); return t === undefined ? [] : [t - s.pointer]; })),
  goal: both(goal), unseen: log.send.filter((x) => !log.frames.some((f) => f.goal === x.key)).length, held: both(log.frames.filter((f) => f.read !== null).map((f) => f.read - f.at)), shown: both(shown),
  drawGap: both(gaps), asks: [log.asks.length, ...both(log.asks)], types: log.types, errors: errors.slice(0, 2),
};
// the guard (p50, p95), the page on the hub's own computer: what the hand drags within one frame, the machine drawn close behind
const LIMITS = { send: [null, 20], draw: [null, 20], shown: [120, 250] };
out.over = Object.entries(LIMITS).flatMap(([k, limits]) => limits.flatMap((l, i) => (l !== null && out[k][i] !== null && out[k][i] > l ? [`${k} p${i ? 95 : 50} ${out[k][i]} > ${l}`] : [])));
// (frames are 30 Hz and sends 60 Hz: half are never named; far more means targets were slid or lost, and goal and shown are not measured)
if (out.unseen > out.sends * 0.75) out.over.push(`unseen ${out.unseen}/${out.sends}`);
console.log(JSON.stringify(out));
if (process.env.CHECK && out.over.length) process.exit(1);
