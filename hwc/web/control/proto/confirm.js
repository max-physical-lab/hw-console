// The confirmation table (the machine's): what confirms each command (a frame's shown test, or a reply, or none), the wait each one
// has, and the keys a command is asked and confirmed under (keyOf). Pure: no store,
// no clock. The stops and the power card's commands are built in, so a page that sets no table still sends a second E-stop; a machine's
// table adds its own (setConfirmTable, as setVerbs/setPlainWords, before the page's first command) or overrides one. A key neither
// names confirms by none. The store that asks, confirms and lapses them is proto/inflight.js (it reads this table).

import { ENABLING, OFF, ON, stateOf } from '../gate/powerstate.js';

/** The cue text a Stop's lapsed wait gets (stopcue.js: the Machine window's cue line). */
export const STOP_UNANSWERED = 'no answer';

const NONE = Object.freeze({ by: 'none', timeout: 'ask' });

/** What every machine's stop and power card confirm by. frame(f): the host's frame. */
export const BUILT_IN_CONFIRM = Object.freeze({
  // a Stop is shown when nothing runs and nothing is being certified: a certification the Stop cancels stays on the frame (`certifying`)
  // until its worker call returns, so the frame shows the cancel's end (frame() waits for it, up to policy.inflight.planning)
  // a frame without host says nothing about the script (undefined: no info, neither shown nor a change of the ask)
  stopScript: { by: 'frame', timeout: 'ask', rearm: true, stop: true, shown: (f) => (f.host ? !f.host.script && !f.host.certifying : undefined) }, // a repeat is sent (stopRepeat)
  'power.enable': { by: 'frame', timeout: 'ask', shown: (f) => [ENABLING, ON].includes(stateOf(f)) }, // the drives enabling (or on)
  'power.release': { by: 'frame', timeout: 'ask', shown: (f) => stateOf(f) === OFF }, // the drives released
  'power.motor': { by: 'frame', timeout: 'ask', shown: (f, v) => f.host?.power?.motor === v.state }, // the supply switch the board reports
  // E-stop: the board's reply identifies this press; an already stopped frame cannot confirm a new Stop.
  'power.stop': { by: 'reply', timeout: 'ask', rearm: true, stop: true },
});
let table = BUILT_IN_CONFIRM;

/** The machine's own entries over the built-in ones: {key: {by, timeout, shown?, stop?, rearm?}} (set once, by the page). */
export function setConfirmTable(t) {
  table = { ...BUILT_IN_CONFIRM, ...t };
}

/** What confirms the command: its entry in the machine's table, or NONE for one the table does not name. */
export function confirmOf(key, t = table) {
  return t[key] ?? NONE;
}
/** The key a command is asked and confirmed under: its type, and its action when it has one. */
export function keyOf(type, action = null) {
  return action == null ? type : `${type}.${action}`;
}
