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

test('a control removed from the page is not started: its pending start is dropped, and its end is not queued once it is gone', async () => {
  await drain();
  const [keep] = mount(button('Keep', () => {}));
  const [gone] = mount(button('Gone', () => {}));
  const o = observe();
  busyAnnounce(gone, 'p', 'Gone');
  unmount(gone);
  busyAnnounce(gone, null, 'Gone');
  busyAnnounce(keep, 'q', 'Keep');
  await until(() => region().textContent === 'Keep: q', 'the kept control start');
  o.stop();
  assert.ok(!o.seen.some((t) => t.includes('Gone')), `the removed control is never said: ${JSON.stringify(o.seen)}`);
  busyAnnounce(keep, null, 'Keep');
  await until(() => region().textContent === 'Keep done', 'the kept control end');
  unmount(keep);
});

test('one node, many updates in one tick: its latest state is what is said (the start is replaced, not queued behind)', async () => {
  await drain();
  const [b] = mount(button('Run', () => {}));
  const o = observe();
  busyAnnounce(b, 'p1', 'Run');
  busyAnnounce(b, 'p2', 'Run');
  busyAnnounce(b, null, 'Run', 'refused');
  await until(() => region().textContent === 'Run refused', 'the latest end');
  o.stop();
  assert.ok(!o.seen.some((t) => t.startsWith('Run:')), `the start was replaced by the latest state: ${JSON.stringify(o.seen)}`);
  unmount(b);
});

test('100 starts in one tick: at most MAX_STARTS starts wait (the newest are said), and the last message comes within about 1 s', async () => {
  await drain();
  const bs = mount(...Array.from({ length: 100 }, (_, i) => button(`B${i}`, () => {})));
  const t0 = Date.now();
  const o = observe();
  bs.forEach((b, i) => busyAnnounce(/** @type {any} */ (b), `t${i}`, `N${i}`));
  await until(() => region().textContent === 'N99: t99', 'the newest start', 1000);
  await wait(GAP_MS * 4);
  o.stop();
  const said = [...new Set(o.seen.filter((t) => t !== ''))];
  assert.ok(said.length <= 3, `at most 3 starts are said: ${JSON.stringify(said)}`);
  assert.ok(said.every((t) => /^N(97|98|99): /.test(t)), `the oldest starts are dropped: ${JSON.stringify(said)}`);
  assert.ok(Date.now() - t0 < 1000, 'the last message is within about 1 s');
  unmount(...bs); // the page takes the 100 down: no end is queued for them (their ends would be 100 messages, a few seconds of reading)
  await wait(GAP_MS * 4);
});

test('ends are never dropped: three controls whose starts were said end in one tick, all three are said', async () => {
  await drain();
  const bs = mount(...Array.from({ length: 3 }, (_, i) => button(`E${i}`, () => {})));
  bs.forEach((b, i) => busyAnnounce(/** @type {any} */ (b), `x${i}`, `E${i}`));
  await until(() => region().textContent === 'E2: x2', 'the three starts are said', 2000);
  const o = observe();
  bs.forEach((b, i) => busyAnnounce(/** @type {any} */ (b), null, `E${i}`));
  for (let i = 0; i < 3; i++) await until(() => o.seen.includes(`E${i} done`), `the end of E${i}`, 2000);
  o.stop();
  unmount(...bs);
});

test('an end whose start was dropped by the cap is not said; a waiting start ends with its state (its end replaces it)', async () => {
  await drain();
  const bs = mount(...Array.from({ length: 5 }, (_, i) => button(`D${i}`, () => {})));
  bs.forEach((b, i) => busyAnnounce(/** @type {any} */ (b), `y${i}`, `D${i}`));
  const o = observe();
  bs.forEach((b, i) => busyAnnounce(/** @type {any} */ (b), null, `D${i}`));
  await wait(GAP_MS * 12);
  o.stop();
  assert.ok(!o.seen.some((t) => /^D[01] /.test(t)), `the two starts the cap dropped have no end: ${JSON.stringify(o.seen)}`);
  assert.ok(o.seen.some((t) => t === 'D4 done'), 'the waiting starts end with their state');
  unmount(...bs);
});

test('a control removed mid-ask: its end, called while it is off the page, is not said, not even once it is back', async () => {
  await drain();
  const [b] = mount(button('Back', () => {}));
  busyAnnounce(b, 'z', 'Back');
  await until(() => region().textContent === 'Back: z', 'the start is said');
  unmount(b);
  busyAnnounce(b, null, 'Back'); // the end, while it is off the page: released, not said
  mount(b);
  const o = observe();
  await wait(GAP_MS * 6);
  o.stop();
  assert.ok(!o.seen.some((t) => t.includes('Back done')), `no end once it is back: ${JSON.stringify(o.seen)}`);
  assert.equal(b.getAttribute('aria-busy'), null, 'it is released');
  unmount(b);
});

test('a removed control does not take a start slot: three live starts are all said even after a removed control started', async () => {
  await drain();
  const live = mount(...Array.from({ length: 3 }, (_, i) => button(`L${i}`, () => {})));
  const gone = mount(button('Gone', () => {}))[0];
  const o = observe();
  live.forEach((b, i) => busyAnnounce(/** @type {any} */ (b), `l${i}`, `L${i}`));
  unmount(gone);
  busyAnnounce(/** @type {any} */ (gone), 'g', 'Gone'); // the newest start, of a control that is no longer on the page
  await until(() => region().textContent === 'L2: l2', 'the last live start');
  await wait(GAP_MS * 3);
  o.stop();
  for (let i = 0; i < 3; i++) assert.ok(o.seen.includes(`L${i}: l${i}`), `L${i} start is said: ${JSON.stringify(o.seen)}`);
  live.forEach((b, i) => busyAnnounce(/** @type {any} */ (b), null, `L${i}`));
  await wait(GAP_MS * 4);
  unmount(...live);
});

test('an end queued while the control was on the page is said even if the page rebuilds the control before the message is written', async () => {
  await drain();
  const [b] = mount(button('Leg', () => {}));
  busyAnnounce(b, 'x', 'Leg');
  await until(() => region().textContent === 'Leg: x', 'the start');
  busyAnnounce(b, null, 'Leg');
  unmount(b); // the page takes the control down (a rebuilt leg button) before the end is written
  await until(() => region().textContent === 'Leg done', 'the end, said though the control is gone');
});

test('a start queued on the page is not written once its control is removed before the message is (the pump skips it)', async () => {
  await drain();
  const [b] = mount(button('Gone2', () => {}));
  const o = observe();
  busyAnnounce(b, 'soon', 'Gone2');
  unmount(b); // removed in the same tick: the start has not been written yet
  await wait(GAP_MS * 4);
  o.stop();
  assert.ok(!o.seen.some((t) => t.includes('Gone2')), `a removed control is not started: ${JSON.stringify(o.seen)}`);
});
