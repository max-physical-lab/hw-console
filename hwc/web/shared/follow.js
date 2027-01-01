// A smoothed point for a camera that follows a walker. The robot's own point sways with every step (the body bobs and leans, a turn swings
// anything off its axis), and a camera that copies each of those looks shaky. The smoother is a first-order lag: xy with time constant
// TAU_XY (about a gait cycle: the camera keeps up with where the robot is going, not with each step), z slower still (the body height
// is not news). Time comes from the caller (ms), so the lag is the same at 20 Hz and 60 Hz and a test needs no clock.
const TAU_XY = 350, TAU_Z = 1500; // ms

export function makeSmoother({ tauXY = TAU_XY, tauZ = TAU_Z } = {}) {
  let /** @type {number[] | null} */ p = null, t = 0;
  const gain = (/** @type {number} */ dt, /** @type {number} */ tau) => 1 - Math.exp(-Math.max(0, dt) / tau);
  return {
    /** the smoothed point for the raw point `raw` ([x, y, z]) at time `now` ms; the first call returns the point itself */
    /** @param {number[]} raw @param {number} now */
    step(raw, now) {
      if (!p) { p = [...raw]; t = now; return [...p]; }
      const dt = now - t;
      t = now;
      p = [p[0] + (raw[0] - p[0]) * gain(dt, tauXY), p[1] + (raw[1] - p[1]) * gain(dt, tauXY), p[2] + (raw[2] - p[2]) * gain(dt, tauZ)];
      return [...p];
    },
    reset() { p = null; },
  };
}
