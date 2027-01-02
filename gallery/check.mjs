// The layout and accessibility check of the component page (npm run check:pages; needs an installed Chrome, or
// ENGINE=webkit,firefox or ENGINE=all, with those playwright builds): every view at several widths opens without a script error, never
// scrolls sideways, no two desk windows overlap, and axe-core finds no serious fault. It judges no looks.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const pw = createRequire(import.meta.url)('playwright-core');
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const server = createServer(async (req, res) => {
  const path = join(ROOT, normalize(new URL(req.url, 'http://x').pathname));
  try {
    const file = path.endsWith('/') ? `${path}index.html` : path;
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));

const VIEWS = ['view=kit', 'view=kit&long=1', 'view=desk', 'view=desk&state=none', 'view=desk&state=down&long=1', 'view=operator&state=down', 'view=cookbook', 'view=play&long=1'];
const SIZES = [[320, 568, 'dark'], [390, 844, 'light'], [844, 390, 'dark'], [1024, 700, 'light'], [1440, 900, 'dark'], [2560, 1080, 'light'], [720, 450, 'dark'], [1440, 900, 'light', 24]]; // 720x450: 1440x900 at 200 % zoom; 24: the browser's text size
const asked = process.env.ENGINE ?? 'chromium';
const engines = asked === 'all' ? ['chromium', 'webkit', 'firefox'] : asked.split(',');
const axe = await readFile(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const faults = [];
for (const engine of engines) {
let browser;
try {
  browser = await pw[engine].launch(engine === 'chromium' ? { channel: 'chrome' } : {});
} catch (e) { // not installed here: said, the others still run, and the run fails
  faults.push(`${engine}: not run, no such browser: ${e.message.split('\n')[0]}`);
  continue;
}
for (const [width, height, colorScheme, text] of SIZES) {
  const phone = width <= 640 || height <= 520;
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: phone, colorScheme, ...(engine === 'firefox' ? {} : { isMobile: phone }) });
  for (const view of VIEWS) {
    const page = await ctx.newPage();
    const at = `${engine} ${view} ${width}x${height} ${colorScheme}${text ? ` text ${text}px` : ''}`;
    page.on('pageerror', (e) => faults.push(`${at}: ${e.message}`));
    await page.goto(`http://127.0.0.1:${server.address().port}/gallery/?${view}${text ? `&text=${text}` : ''}`, { waitUntil: 'networkidle' });
    const found = await page.evaluate(() => {
      const out = [];
      if (document.body.innerText.trim().length < 12) out.push('nothing was drawn');
      const wide = Math.max(...[document.documentElement, document.body].map((e) => e.scrollWidth - e.clientWidth));
      if (wide > 0) out.push(`scrolls sideways by ${wide}px`);
      const wins = [...document.querySelectorAll('.desk .win')].filter((w) => w.checkVisibility() && !w.closest('.sheet'));
      for (const [i, a] of wins.entries()) {
        for (const b of wins.slice(i + 1)) {
          const r = a.getBoundingClientRect(), s = b.getBoundingClientRect();
          if (Math.min(r.right, s.right) - Math.max(r.left, s.left) > 1 && Math.min(r.bottom, s.bottom) - Math.max(r.top, s.top) > 1) out.push(`windows ${a.id} and ${b.id} overlap`);
        }
      }
      for (const e of document.querySelectorAll('input[type=number], input[type=text], output, .big, td, .val')) {
        if (e.checkVisibility() && e.clientWidth && e.scrollWidth > e.clientWidth + 1) out.push(`cut off: "${e.value || e.textContent}"`);
      }
      for (const label of document.querySelectorAll('.dial-label')) { // a dial's name stays under its own dial
        const a = label.getBoundingClientRect(), d = label.parentElement.getBoundingClientRect();
        if (a.width && (a.left < d.left - 1 || a.right > d.right + 1)) out.push(`dial name spills: "${label.textContent}"`);
      }
      for (const e of document.querySelectorAll('.win, .win *')) { // nothing in a window scrolls sideways
        if (e.checkVisibility() && ['auto', 'scroll'].includes(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth + 1) {
          out.push(`${e.closest('.win').id} scrolls sideways by ${e.scrollWidth - e.clientWidth}px`);
        }
      }
      const across = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
      const shown = (sel) => [...document.querySelectorAll(sel)].filter((e) => e.checkVisibility({ visibilityProperty: true }));
      for (const tag of shown('.jux-tag')) { // a name tag stays in the free part, or is not shown
        for (const e of shown('.desk > .win, .console, .jux, body.phone .desk')) {
          if (across(tag.getBoundingClientRect(), e.getBoundingClientRect())) out.push(`tag "${tag.textContent}" lies across ${e.id || e.classList[0]}`);
        }
      }
      if (document.body.classList.contains('phone') && innerWidth >= 360) { // the model is seen whole, sheet at its default height
        for (const m of shown('.gallery-model')) {
          for (const e of shown('.console, .jux, .desk, .stopdock')) {
            if (across(m.getBoundingClientRect(), e.getBoundingClientRect())) out.push(`the model is under ${e.classList[0]}`);
          }
        }
        for (const note of shown('.view-note')) { // the view's note is read under the bar, not through it
          for (const e of shown('.console')) if (across(note.getBoundingClientRect(), e.getBoundingClientRect())) out.push('the view note is under the bar');
        }
        for (const s of shown('.jux:not(.open)')) {
          if (s.getBoundingClientRect().height > 40 || !s.closest('.console')) out.push('the two-machine strip is not one line in the bar');
        }
      }
      for (const w of wins) { // what a window holds is on the screen, or its body scrolls to it
        const body = w.querySelector(':scope > .body'), r = body.getBoundingClientRect();
        if (!body.checkVisibility()) continue;
        const scrolls = ['auto', 'scroll'].includes(getComputedStyle(body).overflowY);
        if ((!scrolls && body.scrollHeight > body.clientHeight + 1) || (!document.body.classList.contains('phone') && r.bottom > innerHeight + 1) || r.bottom > w.getBoundingClientRect().bottom + 1) {
          out.push(`window ${w.id} holds content that cannot be reached`);
        }
      }
      for (const b of document.querySelectorAll('.btn, .seg button, .seg-b')) { // never squashed under its control height
        const h = parseFloat(getComputedStyle(b).getPropertyValue('--btn-h'));
        if (h && b.checkVisibility() && b.offsetHeight < h - 1) out.push(`button "${b.textContent}" is ${b.offsetHeight}px high, not ${h}px`);
      }
      for (const note of document.querySelectorAll('.view-note')) { // a note of the view lies under the windows
        note.style.pointerEvents = 'auto';
        const n = note.getBoundingClientRect();
        for (const w of wins) {
          const r = w.getBoundingClientRect();
          const x = (Math.max(n.left, r.left) + Math.min(n.right, r.right)) / 2, y = (Math.max(n.top, r.top) + Math.min(n.bottom, r.bottom)) / 2;
          if (x > Math.max(n.left, r.left) && y > Math.max(n.top, r.top) && note.contains(document.elementFromPoint(x, y))) out.push(`a view note covers window ${w.id}`);
        }
        note.style.pointerEvents = '';
      }
      const words = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let node; (node = words.nextNode());) {
        if (!node.parentElement.checkVisibility() || node.parentElement.closest('.sr-only, .vh, script, style')) continue;
        for (const m of node.data.matchAll(/\S+/g)) {
          if (m[0].length > 15) continue; // a longer run with no space may have to break
          range.setStart(node, m.index);
          range.setEnd(node, m.index + m[0].length);
          if (new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1) out.push(`word broken apart: "${m[0]}" in .${node.parentElement.className || node.parentElement.tagName}`);
        }
      }
      return [...new Set(out)];
    });
    if (view.startsWith('view=desk') && width > 640 && height > 520) { // the E-stop is pressable with the Components menu open
      await page.locator('.lib-fab').click();
      found.push(...await page.evaluate(() => [...document.querySelectorAll('.win [data-stop]')].filter((s) => s.checkVisibility())
        .filter((s) => { const r = s.getBoundingClientRect(); return !s.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })
        .map(() => 'the Components menu covers the E-stop')));
      await page.keyboard.press('Escape');
    }
    await page.addStyleTag({ content: '.panel { background: rgb(28, 29, 32) }' }); // axe cannot judge text over a see-through panel
    await page.addScriptTag({ content: axe });
    // scrollable-region-focusable: only the forced long text makes a table scroll, and browsers that matter focus a scroller themselves
    const bad = await page.evaluate(async () => (await globalThis.axe.run(document, { resultTypes: ["violations"], rules: { "scrollable-region-focusable": { enabled: false } } })).violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(', ')}${v.nodes.length > 3 ? ` (+${v.nodes.length - 3})` : ''}`));
    faults.push(...[...found, ...bad].map((f) => `${at}: ${f}`));
    await page.close();
  }
  await ctx.close();
}
await browser.close();
}
server.close();
console.log(faults.length ? faults.join('\n') : `${SIZES.length * VIEWS.length} pages clean (${engines.join(', ')})`);
process.exitCode = faults.length ? 1 : 0;
