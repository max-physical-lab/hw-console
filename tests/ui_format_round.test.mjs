// round(v, d) and sig(v, n) (hwc/web/ui/format.js). round: a NUMBER, Number(v.toFixed(d)); a non-finite v returns v unchanged.
// sig: a STRING with the kit's rules: the true minus, UNKNOWN for a non-finite value only, the exponent form from 1e21 up (toExponential)
// and below 1e-6 (toPrecision); from 1e-6 up to 1e21 no exponent (a larger magnitude rounds to n significant digits, written in full).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { round, sig, UNKNOWN } from '../hwc/web/ui/index.js';

test('round returns a number rounded as Number(v.toFixed(d))', () => {
  assert.equal(round(2.671, 2), 2.67);
  assert.equal(round(1.005, 2), 1, 'the binary value of 1.005 is under the half');
  assert.equal(round(-1.5, 0), -2, 'an exact half rounds away from zero');
  assert.equal(typeof round(3.14159, 3), 'number');
  assert.equal(round(0.1 + 0.2, 10), 0.3);
});

test('round passes a non-finite value through unchanged (NaN stays NaN, Infinity stays Infinity)', () => {
  assert.ok(Number.isNaN(round(NaN, 2)));
  assert.equal(round(Infinity, 3), Infinity);
  assert.equal(round(-Infinity, 0), -Infinity);
});

test('round refuses a non-number and a digits count out of 0..20, naming the function', () => {
  assert.throws(() => round(/** @type {any} */ ('1.5'), 1), /round\(\): v must be a number, got "1\.5"; fix: /);
  assert.throws(() => round(1.5, 21), /round\(\): d must be an integer from 0 to 20, got 21; fix: /);
  assert.throws(() => round(1.5, /** @type {any} */ (1.5)), /round\(\): d must be an integer from 0 to 20/);
});

test('sig: n significant digits as a string, the true minus, fixed notation in range', () => {
  assert.equal(sig(0.012345, 3), '0.0123');
  assert.equal(sig(-0.5, 2), '−0.50');
  assert.equal(sig(12345, 3), '12300', 'a large value is written in full, not with an exponent');
  assert.equal(sig(-12345, 3), '−12300');
  assert.equal(sig(0, 2), '0.0');
});

test('sig: a non-finite value is UNKNOWN; from 1e21 up and below 1e-6 it keeps the exponent form', () => {
  assert.equal(sig(NaN, 2), UNKNOWN);
  assert.equal(sig(Infinity, 2), UNKNOWN);
  assert.equal(sig(null, 2), UNKNOWN);
  assert.equal(sig(1e21, 2), '1.0e+21');
  assert.equal(sig(1.5e-7, 2), '1.5e-7');
});

test('sig refuses a non-number value or a precision out of 1..100, naming the function', () => {
  assert.throws(() => sig(/** @type {any} */ ('5'), 2), /sig\(\): v must be a number or null, got "5"; fix: /);
  assert.throws(() => sig(5, 0), /sig\(\): n must be an integer from 1 to 100, got 0; fix: /);
});

// round 13 (item 2): sig takes the exponent form from 1e21 up; a value that rounds up to 1e21 takes it too. round: a value that rounds to
// zero is +0, never -0 (Object.is tells them apart; assert.equal does too, but the check is explicit).
test('sig: a value that rounds up to 1e21 takes the exponent form (9.9e20 to one digit is 1e+21)', () => {
  assert.equal(sig(9.9e20, 1), '1e+21');
  assert.equal(sig(-9.9e20, 1), '−1e+21');
  assert.equal(sig(9.9e20, 22), '990000000000000000000.0', 'below 1e21 at 22 digits it is written in full, to 22 digits');
  assert.equal(sig(9.9e20, 2), '990000000000000000000', 'two digits: 9.9e20 is below 1e21, written in full');
});

test('round: a value that rounds to zero is +0 (no -0), from either sign', () => {
  assert.ok(Object.is(round(-0.0001, 2), 0), 'round(-0.0001, 2) is +0');
  assert.ok(Object.is(round(-0.4, 0), 0));
  assert.ok(Object.is(round(0.0001, 2), 0));
  assert.ok(Object.is(round(-0, 3), 0), 'a -0 input is +0 too');
  assert.equal(round(-0.0149, 2), -0.01, 'a value that keeps a digit keeps its sign');
});
