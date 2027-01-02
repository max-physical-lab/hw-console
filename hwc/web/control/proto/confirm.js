// The confirmation table: what confirms each command (a frame's shown test, or a reply, or none), the wait each one has, and the keys a command
// is asked and confirmed under (keyOf). Pure: no store, no clock. Every command a shared module sends is built in, so no page has to remember a
// table; a machine adds only commands of its own (setConfirmTable, as setVerbs/setPlainWords, before the page's first command). A key nothing
// names confirms by none: its busy ends at the ask wait without a word (only a command something can confirm may say it was not answered).
// The store that asks, confirms and lapses them is proto/inflight.js (it reads this table).

import { ENABLING, OFF, ON, stateOf } from '../gate/powerstate.js';

/** The cue text a Stop's lapsed wait gets (stopcue.js: the Machine window's cue line). */
export const STOP_UNANSWERED = 'no answer';

/** @typedef {{ by: 'frame' | 'reply' | 'none', timeout: 'ask' | 'planning' | 'compile' | 'stopRepeat', stop?: boolean, rearm?: boolean, shown?: (f: any, values: any, entry: any, now: number) => boolean | undefined }} Confirm */
const NONE = /** @type {Confirm} */ (Object.freeze({ by: 'none', timeout: 'ask' }));

/** The shared commands' confirmations. frame(f): the host's frame (hwc/1 and the host's `host` part). */
export const BUILT_IN_CONFIRM = /** @type {Readonly<Record<string, Confirm>>} */ (Object.freeze({
  // a Stop is shown when nothing runs and nothing is being certified: a certification the Stop cancels stays on the frame (`certifying`)
  // until its worker call returns, so the frame shows the cancel's end (frame() waits for it, up to policy.inflight.planning)
  // a frame without host says nothing about the script (undefined: no info, neither shown nor a change of the ask)
  stopScript: { by: 'frame', timeout: 'ask', rearm: true, stop: true, shown: (f) => (f.host ? !f.host.script && !f.host.certifying : undefined) }, // a repeat is sent (stopRepeat)
  'power.enable': { by: 'frame', timeout: 'ask', shown: (f) => [ENABLING, ON].includes(stateOf(f)) }, // the drives enabling (or on)
  'power.release': { by: 'frame', timeout: 'ask', shown: (f) => stateOf(f) === OFF }, // the drives released
  'power.motor': { by: 'frame', timeout: 'ask', shown: (f, v) => f.host?.power?.motor === v.state }, // the supply switch the board reports
  // E-stop: the board's reply identifies this press; an already stopped frame cannot confirm a new Stop.
  'power.stop': { by: 'reply', timeout: 'ask', rearm: true, stop: true },
  // a mode is shown when the host's mode is it; a certification of its way in is pending, not the answer: the planning wait, and a refusal ends it
  mode: { by: 'frame', timeout: 'planning', shown: (f, v) => f.host?.mode === v.mode },
  'sim.pause': { by: 'frame', timeout: 'ask', shown: (f, v) => !!f.paused === v.on },
  'sim.timescale': { by: 'frame', timeout: 'ask', shown: (f, v) => Math.abs(f.k - v.k) < 1e-9 },
  // a run shows as its script (name, elapsed under T); a run that ran and is gone from the next frame finished between two frames: shown.
  // A run of this name already live at the press (e.pre) is not it: only one that began after the press, its elapsed no more than the time since
  script: { by: 'frame', timeout: 'planning', shown: (f, v, e, now) => {
    const s = f.host?.script;
    if (s?.name === v.name) {
      if (e.pre?.name === v.name && s.elapsed > (now - e.t0) / 1000)
        return false;
      e.ran = true;
      return s.elapsed < s.T;
    }
    return e.ran === true && !s;
  } },
  // Calibrate: the host answers at once with its job's view. Its Stop is shown when the job has ended, however long the reply takes
  'calrun.recalibrate': { by: 'reply', timeout: 'ask' },
  'calrun.job.stop': { by: 'frame', timeout: 'ask', rearm: true, stop: true, shown: (f) => (f.host?.recalibrate ? !f.host.recalibrate.running : undefined) },
  'claim.take': { by: 'frame', timeout: 'ask', shown: (f, v) => f.lease?.holder != null && f.lease.holder === v.you }, // this page (its id, hello.you) holds the lease
  park: { by: 'frame', timeout: 'planning', shown: (f) => f.host?.mode === 'move' || stateOf(f) === OFF }, // its move begun, or already released
  move: { by: 'reply', timeout: 'planning' }, // the host's planned reply (move.js), or its refusal
  job: { by: 'reply', timeout: 'ask', rearm: true }, // a job's record, to this page (move.js)
  // the routines page's verbs: each is answered to this page ({type: routines, action}). A compile is asked again at each edit (rearm: the newer
  // replaces the older) and takes the planning wait (a long routine's walk)
  'routines.compile': { by: 'reply', timeout: 'compile', rearm: true },
  'routines.get': { by: 'reply', timeout: 'ask' },
  'routines.save': { by: 'reply', timeout: 'ask' },
  'routines.delete': { by: 'reply', timeout: 'ask' },
  // the fan and the lamp: the board's answer, to this page ({type: fan|light, action}); a slider sends its next level when this one is answered
  'fan.set': { by: 'reply', timeout: 'ask', rearm: true },
  'fan.get': { by: 'reply', timeout: 'ask', rearm: true },
  'light.set': { by: 'reply', timeout: 'ask', rearm: true },
  'light.get': { by: 'reply', timeout: 'ask', rearm: true },
  // sent again and again, with no answer of their own: the lease renewal (the lease frame is its view), a drag's target, the walls of a pose
  claim: { by: 'none', timeout: 'ask', rearm: true },
  stream: { by: 'none', timeout: 'ask', rearm: true },
  ranges: { by: 'none', timeout: 'ask', rearm: true },
}));
let table = BUILT_IN_CONFIRM;

/** The machine's own commands, beside the built-in ones: {key: {by, timeout, shown?, stop?, rearm?}} (set once, by the page). */
export function setConfirmTable(/** @type {Record<string, Confirm>} */ t) {
  const blind = Object.entries(t).filter(([, c]) => c.by === 'frame' && typeof c.shown !== 'function').map(([key]) => key);
  if (blind.length)
    throw new TypeError(`setConfirmTable: ${blind.join(', ')}: by 'frame' needs shown(frame, values), the test that says a frame shows the command done`);
  table = { ...BUILT_IN_CONFIRM, ...t };
}

/** What confirms the command: its entry in the table, or NONE for one the table does not name. */
export function confirmOf(/** @type {string} */ key, t = table) {
  return t[key] ?? NONE;
}
/** The key a command is asked and confirmed under: its type, and its action when it has one. */
export function keyOf(/** @type {string} */ type, /** @type {string | null} */ action = null) {
  return action == null ? type : `${type}.${action}`;
}
