// busyAnnounce(node, text, name, outcome): the page's announcement of a busy control. The start once (first text only), the end once
// ("done", "refused", "timed out"). The messages go through one role=status region that exists before its text, FIFO, one per GAP_MS;
// each message clears the region in one task and writes it in a later one, so an identical message again is a change the reader gets
// (observed through a MutationObserver: a '' between two identical messages). busy() itself writes no aria-live (a pin).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { button } = await import('../hwc/web/ui/controls.js');
const { busy } = await import('../hwc/web/ui/busy.js');
const { busyAnnounce, GAP_MS } = await import('../hwc/web/ui/busy_announce.js');

const region = () => win.document.querySelector('[role="status"]');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** polls until cond() holds: the region changes in later tasks, so a fixed wait is a flaky one under load */
async function until(cond, what, ms = 3000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
    await wait(3);
  }
}
/** every text the region takes, in the order a mutation observer sees it (a '' is a clear the reader sees) */
function observe() {
  const seen = [];
  const mo = new win.MutationObserver(() => seen.push(region()?.textContent ?? ''));
  mo.observe(win.document.body, { childList: true, subtree: true, characterData: true });
  return { seen, stop: () => mo.disconnect() };
}
const mount = (...bs) => { for (const b of bs) win.document.body.append(/** @type {any} */ (b)); return bs; };
const unmount = (...bs) => { for (const b of bs) /** @type {any} */ (b).remove(); };
// between tests: the queue is empty (each test waits for its last message), so the region is cleared for the next one's first message
const drain = async () => { await wait(GAP_MS * 4); if (region()) region().textContent = ''; };

test('busy() writes no aria-live and no role on the control or anywhere in the page', () => {
  const [b] = mount(button('Run', () => {}));
  busy(b, 'planning… 0 %');
  assert.equal(b.hasAttribute('aria-live'), false);
  assert.equal(b.hasAttribute('role'), false);
  assert.equal(win.document.querySelector('[aria-live]'), null, 'no aria-live anywhere');
  busy(b, null);
  unmount(b);
});

test('the start is said once with its first text; updates are not; the end is said once', async () => {
  await drain();
  const [b] = mount(button('Run', () => {}));
  const o = observe();
  busyAnnounce(b, 'planning… 0 %', 'Run');
  busyAnnounce(b, 'planning… 40 %', 'Run');
  busyAnnounce(b, 'planning… 90 %', 'Run');
  await until(() => region().textContent === 'Run: planning… 0 %', 'the start');
  busyAnnounce(b, null, 'Run');
  await until(() => region().textContent === 'Run done', 'the end');
  o.stop();
  const said = o.seen.filter((v) => v !== '' && v !== o.seen[o.seen.indexOf(v) - 1]);
  assert.deepEqual([...new Set(said)], ['Run: planning… 0 %', 'Run done'], 'no update was said');
  assert.equal(b.textContent, 'Run', 'the label is restored');
  unmount(b);
});

test('the region exists before its text: made by the call, its text written in a later task', async () => {
  await drain();
  region()?.remove(); // a fresh page: no region yet
  const [b] = mount(button('Go', () => {}));
  busyAnnounce(b, 'x', 'Go');
  assert.ok(region(), 'the region is on the page in the call that starts the announcement');
  assert.notEqual(region().textContent, 'Go: x', 'its text comes in a later task');
  await until(() => region().textContent === 'Go: x', 'the start text');
  busyAnnounce(b, null, 'Go');
  await until(() => region().textContent === 'Go done', 'the end text');
  unmount(b);
});

test('two controls started in one tick: both are said, in order, one message per GAP_MS', async () => {
  await drain();
  const [a, c] = mount(button('A', () => {}), button('C', () => {}));
  const o = observe();
  busyAnnounce(a, 'x', 'A');
  busyAnnounce(c, 'y', 'C');
  await until(() => region().textContent === 'C: y', 'the second start');
  o.stop();
  const order = [...new Set(o.seen.filter((v) => v !== ''))];
  assert.deepEqual(order, ['A: x', 'C: y'], 'FIFO: the first start, then the second');
  busyAnnounce(a, null, 'A'); busyAnnounce(c, null, 'C');
  await until(() => region().textContent === 'C done', 'the second end');
  unmount(a, c);
});

test('two identical cycles: the same end message is said twice, with a clear between (a change the reader gets)', async () => {
  await drain();
  const [b] = mount(button('Run', () => {}));
  const o = observe();
  for (let i = 0; i < 2; i++) {
    busyAnnounce(b, 'planning…', 'Run');
    await until(() => region().textContent === 'Run: planning…', 'the start');
    busyAnnounce(b, null, 'Run');
    await until(() => region().textContent === 'Run done' && o.seen.filter((v) => v === 'Run done').length >= i + 1, 'the end');
  }
  await wait(GAP_MS * 2);
  o.stop();
  const ends = o.seen.reduce((n, v, i) => n + (v === 'Run done' && o.seen[i - 1] !== 'Run done' ? 1 : 0), 0);
  assert.equal(ends, 2, 'two end messages, each a new write');
  const between = o.seen.slice(o.seen.indexOf('Run done') + 1, o.seen.lastIndexOf('Run done'));
  assert.ok(between.includes(''), 'a clear between the two identical end messages');
  unmount(b);
});

test('the end says its outcome: done (default), refused, timed out', async () => {
  await drain();
  const [b] = mount(button('Enable', () => {}));
  const said = [];
  for (const outcome of /** @type {any[]} */ ([undefined, 'refused', 'timed out'])) {
    busyAnnounce(b, 'enabling…', 'Enable');
    await until(() => region().textContent === 'Enable: enabling…', 'the start');
    busyAnnounce(b, null, 'Enable', outcome);
    const want = `Enable ${outcome ?? 'done'}`;
    await until(() => region().textContent === want, want);
    said.push(region().textContent);
  }
  assert.deepEqual(said, ['Enable done', 'Enable refused', 'Enable timed out']);
  unmount(b);
});

test('a release of a control that was not busy says nothing; a bad outcome or name throws, naming the fix', async () => {
  await drain();
  const [b] = mount(button('Go', () => {}));
  const before = region()?.textContent ?? '';
  busyAnnounce(b, null, 'Go');
  await wait(GAP_MS * 4);
  assert.equal(region().textContent, before, 'nothing said');
  assert.throws(() => busyAnnounce(b, 'x', 'Go', /** @type {any} */ ('later')), /busyAnnounce\(\): outcome must be 'done', 'refused' or 'timed out', got "later"; fix:/);
  assert.throws(() => busyAnnounce(b, 'x', ''), /busyAnnounce\(\): name must be a non-empty string, got ""; fix:/);
  assert.equal(b.hasAttribute('aria-busy'), false, 'a refused call changes nothing');
  unmount(b);
});

test('markup in a name or a text stays text: no element in the region, no element in the label', async () => {
  await drain();
  const [b] = mount(button('Go', () => {}));
  busyAnnounce(b, '<img src=x onerror="window.hit=1">', '<b>Go</b>');
  await until(() => region().textContent === '<b>Go</b>: <img src=x onerror="window.hit=1">', 'the start');
  assert.equal(region().children.length, 0, 'the region holds text only');
  assert.equal(b.children.length, 0, 'the label is text');
  assert.equal(b.textContent, '<img src=x onerror="window.hit=1">');
  busyAnnounce(b, null, '<b>Go</b>');
  await until(() => region().textContent === '<b>Go</b> done', 'the end');
  unmount(b);
});
