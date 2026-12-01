// meter's tick (hwc/web/ui/meter.js): an optional thin marker on the track at a fraction (a limit, a target). meter({ tick }) takes
// the first fraction, setTick(frac | null) moves or hides it. null hides it; a finite frac is clamped to [0, 1] and shown at
// left: <pct>% (hundredths of a percent, as the fill's width); a non-finite number hides it; a non-number throws. The tick is
// decorative (aria-hidden): the consumer's text is the only accessible value. Writes are put-style: the same tick writes nothing.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { meter } = await import('../hwc/web/ui/meter.js');

const tickOf = (/** @type {{ root: HTMLElement }} */ m) => /** @type {HTMLElement} */ (m.root.querySelector('.track > .tick'));

test("no tick by default: the tick element is in the track, hidden", () => {
  const m = meter({ label: "Plain" });
  assert.equal(tickOf(m).hasAttribute("hidden"), true);
});

test('meter({ tick }) shows the tick at the first fraction, after the fill in the track', () => {
  const m = meter({ label: 'Torque', tick: 0.6 });
  const tick = tickOf(m);
  assert.ok(tick, 'the tick is in the track');
  assert.equal(tick.className, 'tick');
  assert.equal(tick.style.left, '60%');
  assert.equal(tick.hasAttribute('hidden'), false);
  assert.equal(tick.nextElementSibling, null, 'the tick is the last child of the track');
  assert.equal(tick.previousElementSibling?.className, 'fill');
});

test('setTick(frac) moves the tick, clamps to [0, 1] and rounds to hundredths of a percent', () => {
  const m = meter({ label: 'Limit' });
  m.setTick(0.25);
  assert.equal(tickOf(m).style.left, '25%');
  assert.equal(tickOf(m).hasAttribute('hidden'), false);
  m.setTick(1.7);
  assert.equal(tickOf(m).style.left, '100%');
  m.setTick(-0.4);
  assert.equal(tickOf(m).style.left, '0%');
  m.setTick(0.123456);
  assert.equal(tickOf(m).style.left, '12.35%');
  m.setTick(0.07);
  assert.equal(tickOf(m).style.left, '7%', 'no float noise');
});

test('setTick(null) hides the tick; a later finite fraction shows it again', () => {
  const m = meter({ label: 'Target', tick: 0.5 });
  m.setTick(null);
  assert.equal(tickOf(m).hasAttribute('hidden'), true);
  m.setTick(0.5);
  assert.equal(tickOf(m).hasAttribute('hidden'), false);
  assert.equal(tickOf(m).style.left, '50%');
});

test('a non-finite fraction (NaN, Infinity, -Infinity) hides the tick', () => {
  const m = meter({ label: 'Bad', tick: 0.3 });
  m.setTick(NaN);
  assert.equal(tickOf(m).hasAttribute('hidden'), true);
  m.setTick(0.3);
  m.setTick(Infinity);
  assert.equal(tickOf(m).hasAttribute('hidden'), true);
  m.setTick(0.3);
  m.setTick(-Infinity);
  assert.equal(tickOf(m).hasAttribute('hidden'), true);
});

test('meter({ tick: null }) and a non-finite constructor tick start hidden', () => {
  assert.equal(tickOf(meter({ label: 'N', tick: null })).hasAttribute('hidden'), true);
  assert.equal(tickOf(meter({ label: 'I', tick: NaN })).hasAttribute('hidden'), true);
});

test('a non-number tick throws with the fix, naming the call; setTick does not change the tick on a throw', () => {
  const m = meter({ label: 'Strict', tick: 0.4 });
  assert.throws(() => m.setTick(/** @type {any} */ ('half')), /meter\("Strict"\)\.setTick\(\): frac must be a number or null, got "half"; fix: /);
  assert.equal(tickOf(m).style.left, '40%', 'the tick is unchanged after a refused value');
  assert.throws(() => meter({ label: 'Strict', tick: /** @type {any} */ ('x') }), /meter\("Strict"\): tick must be a number or null, got "x"; fix: /);
});

test('the tick is decorative: aria-hidden, and the role, valuenow and valuetext are not touched', () => {
  const m = meter({ label: 'Dec', tick: 0.5 });
  m.set(0.2, '20 %');
  assert.equal(tickOf(m).getAttribute('aria-hidden'), 'true');
  assert.equal(m.root.getAttribute('aria-valuenow'), '0.2');
  assert.equal(m.root.getAttribute('aria-valuetext'), '20 %');
  m.setTick(0.9);
  assert.equal(m.root.getAttribute('aria-valuenow'), '0.2', 'the tick does not move the fill value');
});

test("no churn: the same tick writes nothing; hiding writes the hidden attribute once", () => {
  const m = meter({ label: "Still", tick: 0.5 });
  document.body.append(m.root);
  const mo = new win.MutationObserver(() => {});
  mo.observe(/** @type {any} */ (m.root), { attributes: true, subtree: true, characterData: true, childList: true });
  m.setTick(0.5);
  m.setTick(0.5000001); // rounds to 50%: the same hundredths, nothing written
  const same = mo.takeRecords();
  assert.equal(same.length, 0, `the same tick writes no record; got ${same.length}: ${same.map((r) => r.attributeName).join(",")}`);
  m.setTick(null);
  m.setTick(null);
  const recs = mo.takeRecords();
  const names = recs.map((r) => r.attributeName);
  assert.equal(names.length, 1, `hiding writes the hidden attribute once; got ${names.length} records: ${names.join(",")}`);
  assert.equal(names[0], "hidden", `the one record is the hidden attribute; got ${names[0]}`);
  m.root.remove();
});

test('the tick does not change the tone behaviour: the fill class follows the tone as before', () => {
  const m = meter({ label: 'Tone', tick: 0.5 });
  const fill = /** @type {HTMLElement} */ (m.root.querySelector('.fill'));
  m.set(0.5, 'x', 'bad');
  assert.equal(fill.className, 'fill alarm');
  m.setTick(null);
  assert.equal(fill.className, 'fill alarm');
  m.set(0.5, 'x', 'ok');
  assert.equal(fill.className, 'fill cool');
});

test("components.css: the tick is one rule beside .meter, the global [hidden] rule hides it (no per-tick rule)", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../hwc/web/look/components.css", import.meta.url), "utf8");
  assert.match(css, /\.meter \.tick \{[^}]*position: absolute;[^}]*width: 1px;[^}]*\}/);
  assert.doesNotMatch(css, /\.meter \.tick\[hidden\]/, "the dead rule is gone: the global [hidden] (components.css) hides the tick");
  assert.match(css, /\[hidden\] \{ display: none !important; \}/, "the global [hidden] rule that covers the tick is in the same file");
});
