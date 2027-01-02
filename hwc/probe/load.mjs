// What the app shell's first paint and a switch of machine cost, in a real browser: node load.mjs <url of the shell> [machine ids…]
// (env PLAYWRIGHT=<playwright-core's folder>, CHROME=<channel>, SHOT=<folder>). For each machine, ms from the navigation or the click:
//   shown  its frame is on the stage      state  its first state frame (or a state the page already had)      model  the first 3D draw of a model
// `cold`: a fresh browser on ?m=<machine>. `switch`: clicked as soon as the first machine drew. `warm`: clicked after everything settled.
// PROFILE=1: a cold load's CPU time by function too. `again`: the same page reloaded, what a second visit moves. KEEP=<folder>: the
// browser's cache stays there between runs (run, deploy, run again: `cold` is then the first visit after a deploy). Per cold load also: requests, bytes on the wire, the largest and the latest files, long tasks; and what frames out of sight do in 5 s.
const { chromium } = await import(process.env.PLAYWRIGHT ? `${process.env.PLAYWRIGHT}/index.mjs` : 'playwright-core');
const [url, ...only] = process.argv.slice(2);

const tap = () => {
  const wall = () => performance.timeOrigin + performance.now();
  const log = window.__load = { state: [], draw: [], sends: [], long: [], contexts: 0, socket: [], shown: {} };
  if (window.top === window) new MutationObserver(() => {
    for (const f of document.querySelectorAll('iframe:not(.off)')) (log.shown[f.title] ??= []).push(wall());
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  const parse = JSON.parse;
  JSON.parse = function (text, reviver) {
    const m = parse.call(this, text, reviver);
    if (m?.type === 'frame' || m?.type === 'hello') { log.state.push(wall()); if (log.state.length > 400) log.state.splice(1, 200); }
    return m;
  };
  const Socket = window.WebSocket;
  const send = Socket.prototype.send;
  Socket.prototype.send = function (text) { log.sends.push([wall(), String(text).slice(0, 60)]); return send.call(this, text); };
  window.WebSocket = class extends Socket { constructor(...a) { super(...a); const t = wall(); this.addEventListener('open', () => log.socket.push([t, wall()])); } };
  const context = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...a) {
    const c = context.call(this, kind, ...a);
    if (c && String(kind).startsWith('webgl') && !this.__counted) { this.__counted = true; log.contexts += 1; }
    return c;
  };
  for (const C of [window.WebGL2RenderingContext, window.WebGLRenderingContext])
    for (const [name, at] of [['drawElements', 1], ['drawArrays', 2], ['drawElementsInstanced', 1], ['multiDrawElementsWEBGL', 0]]) {
      const f = C?.prototype[name];
      if (f) C.prototype[name] = function (...a) {
        const n = at ? a[at] : 1e9; // (a batched draw: the model's)
        if (n > 600) { const t = wall(); if (t - (log.draw.at(-1) ?? 0) > 4) { log.draw.push(t); if (log.draw.length > 600) log.draw.splice(1, 300); } }
        return f.apply(this, a);
      };
    }
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) log.long.push([performance.timeOrigin + e.startTime, e.duration]); }).observe({ type: 'longtask', buffered: true }); } catch { /* no long tasks here */ }
};

const launch = { channel: process.env.CHROME || 'chrome', headless: true, args: ['--use-angle=default', '--enable-gpu'] };
const browser = await chromium.launch(launch);
async function open(m) {
  const view = { viewport: { width: 1440, height: 900 } };
  const context = process.env.KEEP && m ? await chromium.launchPersistentContext(`${process.env.KEEP}/${m}`, { ...launch, ...view }) : await browser.newContext(view);
  await context.addInitScript(tap);
  const page = await context.newPage();
  const cdp = process.env.PROFILE ? await context.newCDPSession(page) : null;
  if (cdp) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 1000 }); await cdp.send('Profiler.start'); }
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 120)));
  const t0 = Date.now();
  await page.goto(m ? `${url}?m=${m}&hub=sim&view=control` : url, { timeout: 120000 });
  return { context, page, t0, errors, cdp };
}

/** ms of the page's main thread by function (its own time), the largest first. */
async function busiest(cdp) {
  const { profile } = await cdp.send('Profiler.stop');
  const nodes = new Map(profile.nodes.map((n) => [n.id, n])), own = new Map();
  profile.samples.forEach((id, i) => {
    const f = nodes.get(id).callFrame;
    if (f.functionName === '(idle)') return;
    const key = `${f.functionName || '(anonymous)'} ${f.url.split('/').slice(-2).join('/')}:${f.lineNumber + 1}`;
    own.set(key, (own.get(key) ?? 0) + (profile.timeDeltas[i] ?? 0) / 1000);
  });
  return [...own].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, ms]) => `${Math.round(ms)} ${k}`);
}

/** The machine's frame: its title begins with the machine's title (web/shell/shell.js). */
const frameOf = async (page, title) => {
  const node = await page.$(`iframe[title^="${title} sim"]`);
  return node ? { node, frame: await node.contentFrame() } : null;
};

/** Waits for the machine's three marks after `since`; null where it never came within `limit` ms. */
async function marks(page, title, since, limit = 60000) {
  const out = { shown: null, state: null, model: null };
  const end = Date.now() + limit;
  while (Date.now() < end && (out.shown === null || out.state === null || out.model === null)) {
    const f = await frameOf(page, title);
    if (f) {
      const shown = await page.evaluate(([t, title]) => Object.entries(window.__load.shown).find(([k]) => k.startsWith(`${title} sim`))?.[1].find((x) => x >= t), [since, title]);
      if (shown && out.shown === null) out.shown = Math.round(shown - since);
      const got = f.frame && await f.frame.evaluate((t) => window.__load && { state: window.__load.state.find((x) => x >= t), model: window.__load.draw.find((x) => x >= t) }, since).catch(() => null);
      if (got?.state && out.state === null) out.state = Math.round(got.state - since);
      if (got?.model && out.model === null) out.model = Math.round(got.model - since);
    }
    await page.waitForTimeout(30);
  }
  return out;
}

const files = (frame) => frame.evaluate(() => {
  const all = performance.getEntriesByType('resource').map((e) => ({ name: new URL(e.name).pathname.replace(/^\/@[0-9a-f]+/, ''), bytes: e.transferSize, start: Math.round(e.startTime), end: Math.round(e.responseEnd) }));
  const top = (key) => [...all].sort((a, b) => b[key] - a[key]).slice(0, 5);
  return { requests: all.length, kB: Math.round(all.reduce((s, e) => s + e.bytes, 0) / 1000), largest: top('bytes').map((e) => `${e.name} ${Math.round(e.bytes / 1000)}kB ${e.start}-${e.end}`),
    last: top('end').map((e) => `${e.name} ${e.start}-${e.end}`), long: window.__load.long.map(([, d]) => Math.round(d)).sort((a, b) => b - a).slice(0, 5), contexts: window.__load.contexts,
    sockets: window.__load.socket.map(([a, b]) => Math.round(b - a)) };
});

const list = await (await fetch(new URL('/api/hubs', url))).json();
const machines = list.machines.filter((m) => m.hubs.some((h) => h.name === 'sim' && h.up !== false) && (!only.length || only.includes(m.id)));
for (const m of machines) {
  const { context, page, t0, errors, cdp } = await open(m.id);
  const got = await marks(page, m.title, t0);
  const f = await frameOf(page, m.title);
  console.log(JSON.stringify({ kind: 'cold', machine: m.id, ...got, ...(f?.frame ? await files(f.frame).catch((e) => ({ error: String(e).slice(0, 100) })) : {}), errors: errors.slice(0, 2) }));
  await page.waitForTimeout(3000); // (the full model in)
  const since = Date.now();
  await page.reload({ timeout: 120000 });
  const second = await marks(page, m.title, since);
  const g = await frameOf(page, m.title);
  await page.waitForTimeout(3000);
  const moved = g?.frame ? await files(g.frame).catch(() => null) : null;
  console.log(JSON.stringify({ kind: 'again', machine: m.id, ...second, requests: moved?.requests, kB: moved?.kB }));
  if (cdp) { await page.waitForTimeout(8000); console.log(JSON.stringify({ kind: 'profile', machine: m.id, ms: await busiest(cdp) })); }
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/${m.id}.png`, timeout: 60000 }).catch((e) => console.log(`screenshot ${m.id}: ${e.message.slice(0, 80)}`));
  await context.close();
}
for (const [kind, settle] of [['switch', 0], ['warm', 25000]]) {
  const { context, page, t0 } = await open(machines[0].id);
  await marks(page, machines[0].title, t0);
  await page.waitForTimeout(settle);
  for (const m of [...machines.slice(1), machines[0]]) {
    const since = Date.now();
    await page.locator('nav[aria-label="Machine"] a', { hasText: m.title }).click({ timeout: 60000 });
    const clicked = Date.now() - since;
    console.log(JSON.stringify({ kind, machine: m.id, clicked, ...await marks(page, m.title, since) }));
    await page.waitForTimeout(1500);
  }
  if (kind === 'warm') { // out of sight: every frame but the first machine's, which is on the stage again
    const since = Date.now() + 500;
    await page.waitForTimeout(5500);
    for (const m of machines.slice(1)) {
      const f = await frameOf(page, m.title);
      const idle = f?.frame && await f.frame.evaluate((t) => ({ draws: window.__load.draw.filter((x) => x >= t).length, sends: window.__load.sends.filter(([x]) => x >= t).map((s) => s[1]).slice(0, 3), contexts: window.__load.contexts }), since).catch(() => null);
      console.log(JSON.stringify({ kind: 'hidden', machine: m.id, ...idle }));
    }
  }
  await context.close();
}
await browser.close();
