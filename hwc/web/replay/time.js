// The time of a replay run (page.js): the time slider's step, and a run's span. nextUp is the next double above x: at |t| near
// 1e17 the spacing of doubles is 16, so a step of TIME_STEP does not move the time and a span would be empty without it.

export const TIME_STEP = 0.005;

/** @param {number} x the next double above x (the smallest positive double above 0) @returns {number} */
export function nextUp(x) {
  if (x === 0) return Number.MIN_VALUE;
  if (!Number.isFinite(x)) return x;
  const f = new Float64Array([x]);
  const bits = new BigInt64Array(f.buffer);
  bits[0] += x > 0 ? 1n : -1n; // a negative double's bits grow toward zero when its magnitude shrinks
  return f[0];
}

// a run's time span: from min(0, its first sample) to its last sample, and past its first sample by a step (or by the next double,
// where a step does not move the time). A run with one sample spans that much.
/** @param {{ t: number[] }} r @returns {[number, number]} */
export const spanOf = (r) => {
  const t0 = r.t[0];
  return [Math.min(0, t0), Math.max(r.t[r.t.length - 1], t0 + TIME_STEP, nextUp(t0))];
};
