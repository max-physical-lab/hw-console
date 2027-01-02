// The page's words for why something did not happen: a few plain words per code, else per command. The host's own text is written for the
// CLI and the logs (a joint's degrees, a revision, a file): the page never prints it, `log` keeps it in the browser's console.
// The per-command words and the readiness-need words are the machine's table, given by the page through setPlainWords (like
// setWords/setVerbs); the defaults here are the generic code words only, so an unset table falls back to "Couldn't do that".
import { FAULT, STOPPED_STATE } from './gate/powerstate.js';
import { words } from './hostwords.js';

const BY_CODE = /** @type {Readonly<Record<string, string>>} */ (Object.freeze({
  not_connected: 'Not connected', bad_value: 'Value out of range', under_calibration: 'Calibrating',
  no_device: 'Machine not plugged in', no_link: 'Machine disconnected', not_on_kind: 'Not available', outside_scope: 'Someone else has control',
}));
// the words of the shared verbs' refusals (a machine's table overrides them)
const SHARED = /** @type {Readonly<Record<string, string>>} */ (Object.freeze({
  'routines.compile': 'Couldn\'t plan that', 'routines.save': 'Couldn\'t save: try another name', 'routines.delete': 'Couldn\'t delete it',
}));
// the machine's tables (byCommand: type[.action] -> words; needs: a readiness code -> words), set by the page before it starts
let byCommand = SHARED, needsTable = /** @type {Readonly<Record<string, string>>} */ (Object.freeze({}));
/** @param {{ byCommand?: Record<string, string>, needs?: Record<string, string> }} [tables] */
export function setPlainWords({ byCommand: commands = {}, needs = {} } = {}) {
  byCommand = Object.freeze({ ...SHARED, ...commands });
  needsTable = Object.freeze({ ...needs });
}
const OTHER = 'Couldn\'t do that';

/** @typedef {{ re: string, action?: string | null, widget?: string, code?: string | null, ask?: number | null, message?: any }} Refusal */
/** The words of a refusal {re, action, code} (the host's, or one this page shaped: proto/cmd.js refusalOf). */
function refusalWords(/** @type {Refusal} */ { re, action = null, code = null }) {
  return (code && (BY_CODE[code] ?? words.power[code])) || byCommand[`${re}.${action}`] || byCommand[re] || OTHER;
}
/** The words of the first thing a mode misses; `state` is the machine's power state (gate/powerstate.js): a stopped one is resumed, not enabled. */
/** @param {{ code?: string }[]} [missing] @param {string} [state] */
export function needWords(missing, state) {
  const code = missing?.[0]?.code;
  if (code === 'power' && [STOPPED_STATE, FAULT].includes(/** @type {string} */ (state)))
    return 'Resume first';
  return needsTable[/** @type {string} */ (code)] ?? 'Not possible now';
}

/** A refusal as the page shows it: its `message` in plain words. The original goes to the console: every reader of a refusal gets this one. */
export function plainRefusal(/** @type {Refusal} */ r) {
  log(['refused', r.re, r.action].filter(Boolean).join(' '), r.message);
  return { ...r, message: refusalWords(r) };
}

/** The words of an error of the session's ({record?, fatal?, hold?}): what the operator loses by it. `hold`: the motion ended; whether the motors hold. */
/** @param {{ record?: unknown, fatal?: boolean, hold?: unknown }} e */
export function errorWords({ record, fatal = false, hold }) {
  if (fatal)
    return 'Controller stopped';
  if (hold !== undefined)
    return hold ? 'Stopped, motors on' : 'Stopped';
  return record ? 'Recording wasn\'t saved' : 'Something went wrong';
}

/** The host's own text, for whoever debugs the page. */
export function log(/** @type {string} */ where, /** @type {unknown} */ text) {
  if (text)
    console.warn(`${where}: ${text}`);
}
