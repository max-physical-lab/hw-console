// The real policy.every is periodic: each page caller that starts a repeating wait (the lease renewal, the hub poll, the loader's
// redraw, the calibration poll) fires once per its period under node's fake clock, with no injected `every`. The other
// tests inject their own `every` fake, so they never ran the real one; this file does. A one-shot every (setTimeout) goes red here.
import assert from 'node:assert/strict';
import test from 'node:test';
import { install } from '../hwc/web/test-dom.mjs';
import './toy.mjs';

install();
globalThis.requestAnimationFrame ??= () => 0;
globalThis.cancelAnimationFrame ??= () => {};
globalThis.document.addEventListener ??= () => {};
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
globalThis.PerformanceObserver ??= class { observe() {} disconnect() {} };
const { policy } = await import('../hwc/web/control/policy.js');
const { makeLease } = await import('../hwc/web/control/lease.js');
const { hubSwitch } = await import('../hwc/web/control/hubswitch.js');

// the fake clock: node's mock timers, with each fire of a repeating (setInterval) or one-shot (setTimeout) wait logged by its period, so a
// caller's count is what the real policy.every and policy.after scheduled, not what a test injected
function clock(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const fires = { every: [], after: [] };
  const mi = globalThis.setInterval, mt = globalThis.setTimeout;
  globalThis.setInterval = (fn, ms, ...rest) => mi((...a) => { fires.every.push(ms); return fn(...a); }, ms, ...rest);
  globalThis.setTimeout = (fn, ms, ...rest) => mt((...a) => { fires.after.push(ms); return fn(...a); }, ms, ...rest);
  return { fires, tick: (ms) => t.mock.timers.tick(ms), count: (ms) => fires.every.filter((m) => m === ms).length };
}

test('policy.every repeats at its period and policy.clear stops it (the real every, under the fake clock)', (t) => {
  const c = clock(t);
  let n = 0;
  const h = policy.every(() => { n += 1; }, 100);
  c.tick(1000);
  assert.equal(n, 10, 'one fire per 100 ms over 1000 ms');
  policy.clear(h);
  c.tick(1000);
  assert.equal(n, 10, 'cleared: no more fires');
});

test('policy.after runs once (a one-shot wait is not a period)', (t) => {
  const c = clock(t);
  let n = 0;
  policy.after(() => { n += 1; }, 100);
  c.tick(1000);
  assert.equal(n, 1);
});

test('the hub poll: one poll at once, then one per policy.hub.poll (3000 ms)', (t) => {
  const c = clock(t);
  let gets = 0;
  hubSwitch({ get: () => { gets += 1; return new Promise(() => {}); } });
  assert.equal(gets, 1, 'the poll at once');
  c.tick(9000);
  assert.equal(gets, 4, 'three more: at 3000, 6000, 9000 ms');
  assert.equal(c.count(policy.hub.poll), 3);
});

test('the loader redraw: one per policy.loader.poll (500 ms), started when the module loads', async (t) => {
  const c = clock(t);
  // the loader's line and bar: as control_loader.test.mjs builds them (the module reads them at setup)
  const fill = document.createElement('i'), line = document.createElement('span');
  const bar = document.createElement('div');
  bar.querySelector = (sel) => ({ '.ld-bar i': fill, '.ld-now': line })[sel] ?? null;
  document.getElementById = () => bar;
  const { startup, finish } = await import('../hwc/web/control/loader.js');
  t.after(() => finish());
  let views = 0;
  const view = startup.view;
  startup.view = (...a) => { views += 1; return view.apply(startup, a); };
  t.after(() => { startup.view = view; });
  c.tick(2000);
  assert.equal(views, 4, 'four redraws over 2000 ms');
});

test('the lease renewal tick: one per quarter of the renewal interval (2 s / 4 = 500 ms)', (t) => {
  const c = clock(t);
  const l = makeLease({ who: 'playground', send: () => {}, clock: () => 0, visible: () => true, up: () => true });
  l.hello({ you: 3, leaseRenewS: 2 });
  c.tick(2000);
  assert.equal(c.count(2000 / policy.lease.ticksPerRenewal), 4, 'four ticks over 2000 ms');
});
