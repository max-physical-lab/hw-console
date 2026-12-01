// sig's exponent form from 1e21 up (hwc/web/ui/format.js): the one place a large value takes an exponent. The rounding error of sig(v, n)
// never grows as n grows (checked for 9.9e20 and 1.5e21, the values that round across 1e21 at one digit), and the fixed-width kin (num,
// signed, int, length) still show the dash at 1e21 and up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { int, length, num, sig, signed, UNKNOWN } from '../hwc/web/ui/index.js';

test('sig from 1e21 up: the exponent form, the true minus on the sign, a non-finite value still the dash', () => {
  assert.equal(sig(1.5e21, 2), '1.5e+21');
  assert.equal(sig(-1.5e21, 2), '−1.5e+21');
  assert.equal(sig(1e300, 3), '1.00e+300');
  assert.equal(sig(Infinity, 3), UNKNOWN);
  assert.equal(sig(-Infinity, 3), UNKNOWN);
});

test('sig: the rounding error of a value never grows with n (9.9e20 and 1.5e21, n from 1 to 25)', () => {
  for (const v of [9.9e20, 1.5e21]) {
    let prev = Infinity;
    for (let n = 1; n <= 25; n++) {
      const err = Math.abs(Number(sig(v, n).replace('−', '-')) - v);
      assert.ok(err <= prev, `sig(${v}, ${n}) = ${sig(v, n)} is no farther from ${v} than n=${n - 1}`);
      prev = err;
    }
    assert.equal(prev, 0, `at 25 digits ${v} is exact`);
  }
});

test('sig: 9.9e20 is written in full up to 2 digits and takes the exponent at 1 digit, where it rounds to 1e21', () => {
  assert.equal(sig(9.9e20, 1), '1e+21');
  assert.equal(sig(9.9e20, 2), '990000000000000000000');
  assert.equal(sig(1.5e21, 1), '2e+21', 'one digit rounds 1.5e21 up');
  assert.equal(sig(1.5e21, 2), '1.5e+21');
});

test('the fixed-width kin keep the dash at 1e21 and up: an exponent appears only in sig', () => {
  assert.equal(num(1.5e21, 2, 9), `${UNKNOWN}`.padStart(9));
  assert.equal(signed(1.5e21, 1), UNKNOWN);
  assert.equal(int(-1.5e21), UNKNOWN);
  assert.equal(length(1.5e21), UNKNOWN);
});
