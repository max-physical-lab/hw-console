// The readout formats (hwc/web/ui/format.js) and the status helpers (status.js): fixed width, the minus of each format
// (num ASCII, signed/int/length true minus), one rounding rule, never a cut digit, the length thresholds, two-press arming.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { UNKNOWN, num, signed, int, length, show } = await import('../hwc/web/ui/format.js');
const { note, arming, ARM_MS } = await import('../hwc/web/ui/status.js');

const MINUS = '−';

test('num: fixed decimals, -0 and a value that rounds to zero print without a sign, unknown is a padded dash', () => {
  assert.equal(num(-0, 2), '0.00');
  assert.equal(num(-0.001, 2), '0.00');
  assert.equal(num(1.5, 2, 8), '    1.50');
  assert.equal(num(null, 2, 6), `     ${UNKNOWN}`);
  assert.equal(num(undefined), UNKNOWN);
  assert.equal(num(NaN, 1, 4), `   ${UNKNOWN}`);
  assert.equal(num(Infinity, 0, 3), `  ${UNKNOWN}`);
  assert.equal(UNKNOWN, '–');
});

test('num: keeps the ASCII hyphen-minus (fixed-width readouts rely on it); a value longer than the width is never cut', () => {
  assert.equal(num(-98.765, 2, 4), '-98.77');
  assert.equal(num(-3, 0), '-3');
  assert.equal(num(12345.6, 1, 3), '12345.6');
});

test('signed: + for positive, the true minus for negative, a value that rounds to zero is unsigned, unknown is a dash', () => {
  assert.equal(signed(1.234, 2), '+1.23');
  assert.equal(signed(-1.234, 2), `${MINUS}1.23`);
  assert.equal(signed(0.001, 2), '0.00');
  assert.equal(signed(-0.001, 2), '0.00');
  assert.equal(signed(0), '0');
  assert.equal(signed(null, 2), UNKNOWN);
  assert.equal(signed(-2.5, 0), `${MINUS}3`, 'a half rounds away from zero, as toFixed does');
  assert.equal(signed(2.5, 0), '+3');
});

test('int: rounded as signed rounds, the true minus, unknown is a dash', () => {
  assert.equal(int(-3.4), `${MINUS}3`);
  assert.equal(int(2.5), '3');
  assert.equal(int(-0.4), '0');
  assert.equal(int(NaN), UNKNOWN);
  assert.equal(int(undefined), UNKNOWN);
  assert.equal(int(-2.5), signed(-2.5, 0), 'int and signed agree on a half');
  assert.equal(int(-2.5), `${MINUS}3`);
});

test('length: rounded to the mm first; mm below 1000; metres from 1000 (two decimals, one from 10000); the sign separate; unknown is a dash', () => {
  assert.equal(length(12), '12 mm');
  assert.equal(length(999.4), '999 mm');
  assert.equal(length(999.6), '1.00 m', 'rounds to 1000 mm, which is a metre');
  assert.equal(length(1000), '1.00 m');
  assert.equal(length(1250), '1.25 m');
  assert.equal(length(-1250), `${MINUS}1.25 m`);
  assert.equal(length(-999.6), `${MINUS}1.00 m`);
  assert.equal(length(9999), '10.0 m', 'rounded to the metre first: 9.999 m is 10.0 m');
  assert.equal(length(10000), '10.0 m');
  assert.equal(length(12340), '12.3 m');
  assert.equal(length(-0.4), '0 mm', 'rounds to zero: no sign');
  assert.equal(length(NaN), UNKNOWN);
  assert.equal(length(null), UNKNOWN);
});

test('show: null and undefined are a dash, digits fix the decimals, else the value as it is', () => {
  assert.equal(show(null, 2), UNKNOWN);
  assert.equal(show(undefined), UNKNOWN);
  assert.equal(show(3), '3');
  assert.equal(show(1.2345, 2), '1.23');
  assert.equal(show('ok'), 'ok');
});

test('note: every tone keeps the lines class, the error too (the card does not change height on a refusal)', () => {
  const n = note(2);
  assert.equal(n.root.className, 'note keep2');
  n.set('steady', 'ok');
  assert.equal(n.root.className, 'note keep2 ok');
  assert.equal(n.root.title, 'steady');
  n.set('a refusal, clipped to its lines', 'bad');
  assert.equal(n.root.className, 'note keep2 bad');
  assert.equal(n.root.textContent, 'a refusal, clipped to its lines');
  assert.equal(note().root.className, 'note');
});

test('arming: the first press arms, a second of the same what within ARM_MS completes and disarms', () => {
  let t = 0;
  const a = arming(() => t);
  assert.equal(ARM_MS, 3000);
  assert.equal(a.press('release'), false, 'first press arms');
  assert.equal(a.live('release'), true);
  assert.equal(a.live('other'), false);
  t = 2999;
  assert.equal(a.press('release'), true, 'within the window: completes');
  assert.equal(a.live('release'), false);
});

test('arming: a second press after ARM_MS re-arms; a different what re-arms; disarm clears', () => {
  let t = 0;
  const a = arming(() => t);
  a.press('release');
  t = ARM_MS;
  assert.equal(a.live('release'), false, 'expired');
  assert.equal(a.press('release'), false, 'expired: arms again');
  assert.equal(a.press('take'), false, 'another what arms that one');
  assert.equal(a.live('release'), false);
  a.disarm();
  assert.equal(a.live('take'), false);
});

test('num: a value that is not a number or null throws, naming num(), the value and a fix; undefined is the dash', () => {
  assert.throws(() => num(/** @type {any} */ ('3'), 2), /^Error: num\(\): v must be a number or null, got "3"; fix: num\(Number\(s\), 2\)$/);
  assert.throws(() => num(/** @type {any} */ (true)), /num\(\): v must be a number or null, got true; fix: /);
  assert.equal(num(undefined, 2), UNKNOWN);
});

test('d (decimals): an integer from 0 to 20 in num, signed and show; anything else throws, naming the function and d', () => {
  assert.throws(() => num(1, 21), /^Error: num\(\): d must be an integer from 0 to 20, got 21; fix: num\(v, 2\)$/);
  assert.throws(() => num(1, -1), /num\(\): d must be an integer from 0 to 20, got -1/);
  assert.throws(() => num(1, 1.5), /num\(\): d must be an integer from 0 to 20, got 1\.5/);
  assert.throws(() => signed(1, /** @type {any} */ ('2')), /signed\(\): d must be an integer from 0 to 20, got "2"/);
  assert.throws(() => show(1, 1.5), /show\(\): digits must be an integer from 0 to 20, got 1\.5/);
  assert.equal(num(1, 20), `1.${'0'.repeat(20)}`, 'the upper bound is allowed');
});

test('signed, int and length: a non-number throws naming the function; show with digits needs a number', () => {
  assert.throws(() => signed(/** @type {any} */ ('1')), /signed\(\): v must be a number or null, got "1"; fix: signed\(Number\(s\), 2\)/);
  assert.throws(() => int(/** @type {any} */ ('1')), /int\(\): v must be a number or null, got "1"/);
  assert.throws(() => length(/** @type {any} */ ('12')), /length\(\): mm must be a number or null, got "12"/);
  assert.throws(() => show(/** @type {any} */ ('1.5'), 2), /^Error: show\(\): x must be a number when digits are given, got "1\.5"; fix: show\(Number\(s\), 2\)$/);
  assert.equal(show(null, 2), UNKNOWN, 'null is the dash before the digits are looked at');
});

test('show: a non-finite number is the dash with or without digits (never NaN or Infinity in a sentence)', () => {
  assert.equal(show(NaN), UNKNOWN);
  assert.equal(show(Infinity), UNKNOWN);
  assert.equal(show(-Infinity, 2), UNKNOWN);
  assert.equal(show(NaN, 0), UNKNOWN);
});
