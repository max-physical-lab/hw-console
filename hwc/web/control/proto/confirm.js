// The confirmation table (the machine's): what confirms each command (a frame's shown test, or a reply, or none), the wait each one
// has, and the keys a command is asked and confirmed under (keyOf). Pure: no store,
// no clock. The machine gives its table (setConfirmTable, as setVerbs/setPlainWords; the page sets it before its first command); a key
// the table does not name confirms by none. The store that asks, confirms and lapses them is proto/inflight.js (it reads this table).

/** The cue text a Stop's lapsed wait gets (stopcue.js: the Machine window's cue line). */
export const STOP_UNANSWERED = 'no answer';

const NONE = Object.freeze({ by: 'none', timeout: 'ask' });
let table = {};

/** The machine's confirmation table: {key: {by, timeout, shown?, stop?, rearm?}} (set once, by the page). */
export function setConfirmTable(t) {
  table = t ?? {};
}

/** What confirms the command: its entry in the machine's table, or NONE for one the table does not name. */
export function confirmOf(key, t = table) {
  return t[key] ?? NONE;
}
/** The key a command is asked and confirmed under: its type, and its action when it has one. */
export function keyOf(type, action = null) {
  return action == null ? type : `${type}.${action}`;
}
