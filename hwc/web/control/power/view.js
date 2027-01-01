// The Machine window's word for a machine that no mode drives, {text, tone}. Pure. The words are the machine's board table
// (makeView's rowOf: the frame's board state -> {word, tone, alarm, out} or null), given by the page.
import { FAULT, STOPPED_STATE, stateOf } from '../gate/powerstate.js';

const MOTORS_ON = Object.freeze([STOPPED_STATE, FAULT]);
const UNKNOWN_VIEW = Object.freeze({ text: 'unknown', tone: 'alarm' });
/** Stopped, by a press or by a guard, with the motors still holding the machine: not off, and nothing to turn on. */
export const stillOn = (/** @type {{ state: string, drives: string[], motor?: string } | null | undefined} */ p) => !!p && p.motor !== 'off' && MOTORS_ON.includes(p.state) && p.drives.includes('on');

/**
 * The machine's view of its power and board states.
 * @param {(name: string) => ({ word: string | null, tone: string | null } | null)} rowOf the machine's board-state row lookup
 * @param {readonly string[]} noMachine the board states that mean there is no machine to speak of (the connection's word shows)
 */
export function makeView(rowOf, noMachine = []) {
  /**
   * @param {{ state: string, drives: string[], motor?: string }} p host.power
   * @param {{ word: string | null, tone: string | null } | null} [row] the state to word, the power state's own when not given
   */
  function powerView(p, row = rowOf(p.state)) {
    if (p.motor === 'off' && !p.drives.includes('on'))
      return { text: 'motor off', tone: 'cool' }; // the supply's switch: whatever the drives' last state says
    if (!row?.word)
      return UNKNOWN_VIEW;
    return { text: stillOn(p) ? `${row.word}, motors on` : row.word, tone: row.tone };
  }

  /** The frame's word: the connection's while there is no machine to speak of, else what the motors do. */
  /** @param {{ board?: { state: string }, host: { power?: object } }} f */
  function machineView(f) {
    const state = /** @type {string} */ (f.board?.state), row = rowOf(state);
    if (noMachine.includes(state))
      return { text: /** @type {{ word: string | null, tone: string | null }} */ (row).word, tone: /** @type {{ word: string | null, tone: string | null }} */ (row).tone };
    const p = { drives: [], ...f.host.power, state: stateOf(f) };
    return powerView(p, state === 'tripped' ? row : rowOf(p.state));
  }
  /** Whether the frame's machine is one the host cannot reach: what its power says is the last word heard. */
  const outOfReach = (/** @type {{ board?: { state: string } }} */ f) => noMachine.includes(/** @type {string} */ (f.board?.state));
  return { powerView, machineView, outOfReach };
}
