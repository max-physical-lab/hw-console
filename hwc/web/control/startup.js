// The control page's startup, stage by stage (loader.js draws it): what is
// loading, from the signals themselves, never guessed or animated. Stages run
// in order or side by side (the host's line opens while the files download);
// each is pending, active, done or failed, and moves only as its signal does:
// bytes over the files' sizes (bytes(): hwc/web/shared/fetchbytes.js), steps over steps
// (steps(): the host's build, host/base/progress.py), else nothing until it ends.
// note() is progress without a fraction (a page file arrived), wait() a word
// that is none (the host not reachable yet: retrying); reopen() takes a stage
// that was done back to waiting (the host's line dropped before the panels:
// its next hello ends it again), and keeps why until the stage moves. The total is the
// stages' fractions weighted by their durations measured on felix (STAGES),
// and never goes back (a host build that restarts counts its steps again).
// Stalled: active stages and no progress for policy.startup.stall.

import { policy } from './policy.js';
import { num } from '../ui/format.js';

const LOADING = 'Loading', STARTING = 'Starting the machine'; // what the person is told: the page or the machine; which stage is the console's (loader.js finish)
// [id, label, weight: ms]: the durations measured on felix are policy.startup.stage (policy.js holds the measurement)
/** @type {[string, string, number][]} */
const STAGES = [
  ['code', LOADING, policy.startup.stage.code],
  ['download', LOADING, policy.startup.stage.download],
  ['parse', LOADING, policy.startup.stage.parse],
  ['scene', LOADING, policy.startup.stage.scene],
  ['host', STARTING, policy.startup.stage.host],
  ['ui', LOADING, policy.startup.stage.ui],
  ['frame', LOADING, policy.startup.stage.frame],
];

/** @typedef {{ id: string, label: string, weight: number, state: 'pending' | 'active' | 'done' | 'failed', frac: number, detail: string,
 *  why: string | null, t0: number | null, t1: number | null }} Stage */
export function makeStartup({ stages = STAGES, now = () => performance.now(), stallMs = policy.startup.stall } = {}) {
  const all = stages.map(([id, label, weight]) => /** @type {Stage} */ ({ id, label, weight, state: 'pending', frac: 0, detail: '', why: null,
    t0: null, t1: null }));
  const byId = new Map(all.map((s) => [s.id, s]));
  let shown = 0, error = /** @type {{ id: string, label: string, message: string } | null} */ (null), moved = now();
  const get = (/** @type {string} */ id) => {
    const s = byId.get(id);
    if (!s)
      throw new Error(`startup stage ${id}: one of ${[...byId.keys()]}`);
    return s;
  };
  const live = (/** @type {Stage} */ s) => s.state === 'pending' || s.state === 'active';
  /** @param {Stage} s @param {string} [detail] @param {number} [at] */
  function touch(s, detail, at = now()) { // progress on s (begun at `at`, if it was not)
    if (!live(s))
      return false;
    if (s.state === 'pending') {
      s.state = 'active';
      s.t0 = at;
    }
    if (detail !== undefined)
      s.detail = detail;
    s.why = null;
    moved = now();
    return true;
  }
  const frac = (/** @type {number} */ x) => Math.max(0, Math.min(1, x));
  return {
    begin(/** @type {string} */ id, detail = '', at = now()) {
      touch(get(id), detail, at);
    }, // at: when it began (the page's code: 0)
    bytes(/** @type {string} */ id, /** @type {number} */ loaded, /** @type {number | null | undefined} */ total, detail = '') {
      const s = get(id);
      if (touch(s, `${mb(loaded)}${total ? ` / ${mb(total)}` : ''} MB${detail ? ` · ${detail}` : ''}`)) {
        s.frac = Math.max(s.frac, total ? frac(loaded / total) : 0);
      }
    },
    steps(/** @type {string} */ id, /** @type {number} */ done, /** @type {number} */ of, /** @type {string} */ name) {
      const s = get(id);
      if (touch(s, `${name} (${done + 1}/${of})`))
        s.frac = Math.max(s.frac, of ? frac(done / of) : 0);
    },
    note(/** @type {string} */ id, /** @type {string} */ detail) {
      touch(get(id), detail);
    },
    reopen(/** @type {string} */ id, /** @type {string} */ detail) {
      const s = get(id);
      if (s.state === 'done')
        Object.assign(s, { state: 'active', t1: null }); // its fraction stays: the total never goes back
      if (live(s))
        s.detail = s.why = detail;
    },
    wait(/** @type {string} */ id, /** @type {string} */ detail) {
      const s = get(id);
      if (live(s)) {
      if (s.state === 'pending')
      touch(s);
      s.detail = detail;
      s.why = null;
    }
    },
    end(/** @type {string} */ id, /** @type {string | undefined} */ detail) {
      const s = get(id);
      if (!live(s))
        return;
      touch(s, detail);
      Object.assign(s, { state: 'done', frac: 1, t1: now() });
    },
    // the stage that failed, or (id null) the first active one: the startup stops there
    fail(/** @type {string | null} */ id, /** @type {string} */ message) {
      const s = id ? get(id) : all.find((x) => x.state === 'active') ?? all.find(live) ?? /** @type {Stage} */ (all.at(-1));
      Object.assign(s, { state: 'failed', detail: message, t1: now() });
      error ??= { id: s.id, label: s.label, message };
    },
    view() {
      const w = all.reduce((a, s) => a + s.weight, 0);
      shown = Math.max(shown, all.reduce((a, s) => a + s.weight * s.frac, 0) / w);
      const active = all.filter((s) => s.state === 'active');
      const idle = now() - moved;
      return { total: shown, error, done: all.every((s) => s.state === 'done'),
        current: active[0] ?? null, stalled: !error && active.length && idle > stallMs ? idle : 0,
        stages: all.map((s) => ({ ...s, ms: s.t0 === null ? null : (s.t1 ?? now()) - s.t0 })) };
    },
  };
}

export const mb = (/** @type {number} */ bytes) => num(bytes / 1e6, bytes < 1e7 ? 2 : 1);
