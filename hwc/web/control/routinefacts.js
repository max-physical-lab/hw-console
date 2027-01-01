// How a routine and a recorded run are told in one line, for every window that lists them (the routines page's shelf and data
// view, the Recorder, the Script card). The catalogue is the host's (`runs` messages: {runs, routines}, host/served/routinebook.py), a run's
// `title` and `auto` with it (host/served/runbundle.py titled); nothing is computed here but words. File names stay in the CLI.
import { el, num, put } from './ui.js';

/** The catalogue's rows (host/served/routinebook.py).
 * @typedef {{ name: string, title?: string, label?: string, auto?: boolean, at?: number | null, duration_s?: number | null, ended?: string | null }} RunRow
 * @typedef {{ name: string, duration_us: number, created: number, error?: string, recipe?: { gen: string, params: Record<string, any> } }} Routine */
/** @param {number} n */
const two = (n) => String(n).padStart(2, '0');
/** a time of day a person reads @param {number} s s since 1970 */
export const when = (s) => {
  const d = new Date(s * 1000);
  return `${d.getMonth() + 1}/${d.getDate()} ${two(d.getHours())}:${two(d.getMinutes())}`;
};

/** what a routine is: its length (or that it cannot be read) @param {Routine} r */
export const routineSub = (r) => (r.error ? 'Can\'t be read' : `${num(r.duration_us / 1e6, 1)} s`);

/** what a run is called @param {RunRow} r */
export const runTitle = (r) => r.title ?? r.label ?? r.name;

const ENDED = { done: 'Finished', stopped: 'Stopped', fault: 'Fault' };
const PLAIN = Object.freeze(['ended', 'off', 'yielded', 'limit', 'still']); // a recording that simply ended (limit: its full length): nothing to say
// the host's sentences for a motion cut short: the machine stopped by a person, or a fault
const CUT = /^because the machine left `on`: (stopped|off)$/;
/** @type {{ words: Record<string, string>, broke: RegExp }} */
const machine = { words: {}, broke: /^because the machine left `on`/ };

/** The machine's own endings: words {ended: what is said}, broke: a RegExp over its host's sentences for a fault.
 * @param {{ words?: Record<string, string>, broke?: RegExp }} [o] */
export function setEndedWords({ words = {}, broke = machine.broke } = {}) {
  Object.assign(machine, { words, broke });
}

/** how a run ended, in a word or two; null when there is nothing to say @param {string | null | undefined} ended the host's */
export function endedWord(ended) {
  if (!ended || PLAIN.includes(ended))
    return null;
  const off = /^off its path by [\d.]+ mm/.exec(ended);
  if (off)
    return off[0].replace('off', 'Off');
  return /** @type {Record<string, string>} */ (ENDED)[ended] ?? machine.words[ended] ?? (CUT.test(ended) ? 'Stopped' : machine.broke.test(ended) ? 'Fault' : 'Stopped early');
}

/** a run in one line: when, how long, how it ended @param {RunRow} r */
export const runFacts = (r) => [r.at == null ? null : when(r.at), r.duration_s == null ? null : `${num(r.duration_s, 1)} s`, endedWord(r.ended)].filter(Boolean).join(' · ');

/** the list of the recordings nobody asked for (a stretch each time the machine moved), closed until opened, for the end of a list of runs:
 * its node is kept, so a redraw leaves it as the person left it @param {string} cls the list's class */
export function autoGroup(cls) {
  const label = el('summary', {}), list = el('ul', { class: cls });
  const root = el('details', { class: 'auto-runs', hidden: '' }, label, list);
  return {
    root,
    /** @param {HTMLElement[]} rows */
    show(rows) {
      root.hidden = !rows.length;
      put(label, `Automatic (${rows.length})`);
      list.replaceChildren(...rows);
    },
  };
}
