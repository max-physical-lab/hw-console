// Status lines and job rows: a note whose tone can change, a progress row for a host job, and the two-press arming a
// destructive command waits for. The note keeps its lines (.keep1..3) so a card does not change height as its text changes.
import { el, put } from './dom.js';
import { describe, fail } from './errors.js';

const TONES = ['', 'ok', 'warn', 'bad'];

// A status line whose tone (ok / bad / warn / '') can change. lines (0 | 1 | 2 | 3): a live note that keeps that many
// lines, empty or not, so the card does not change height (longer text is clipped; its title has it all) — except an
// error (tone bad), which is never clipped: it shows whole, however many lines it takes. The root is role=status: a live line.
// set() writes the text through put and the class only when it changes: the same text and tone write nothing.
/** @param {0 | 1 | 2 | 3} [lines] */
export function note(lines = 0) {
  if (!Number.isInteger(lines) || lines < 0 || lines > 3) throw fail('note()', `lines must be 0, 1, 2 or 3, got ${describe(lines)}`, 'e.g. note(2)');
  const base = lines ? `note keep${lines}` : 'note';
  const p = el('p', { class: base, role: 'status' });
  return {
    root: p,
    /** @param {string} text @param {'' | 'ok' | 'bad' | 'warn'} [tone] */
    set(text, tone = '') {
      if (typeof text !== 'string') throw fail('note().set()', `text must be a string, got ${describe(text)}`, "e.g. set('saved', 'ok')");
      if (!TONES.includes(tone)) throw fail('note().set()', `tone must be '', 'ok', 'warn' or 'bad', got ${describe(tone)}`, "e.g. set('saved', 'ok')");
      put(p, text);
      const cls = [tone === 'bad' ? 'note' : base, tone].filter(Boolean).join(' ');
      if (p.className !== cls) p.className = cls;
      if (lines) { // the full text is the title, written only while there is text (a clipped line's words)
        if (text === '') p.removeAttribute('title');
        else if (p.title !== text) p.title = text;
      }
    },
  };
}

// A host job's live progress (a planning run, a calibration's stills): a bar and its words, hidden while none runs.
// show({value, max, text}): value null = the bar runs with no measure; max (default 1) must be above 0, and value must be
// from 0 to max; the bar shows value / max. text is a string, or null for no words. show(null): hidden. A bad value, max or
// text throws, naming the field, the value and a fix.
export function progressRow() {
  const bar = el('progress', { max: 1 }), words = el('span', { class: 'note' }, '');
  const root = el('div', { class: 'progress-row', role: 'status', hidden: '' }, bar, words);
  return {
    root,
    /** @param {{ value: number | null, max?: number, text: string | null } | null} p */
    show(p) {
      if (!p) { root.hidden = true; return; }
      const who = 'progressRow.show()';
      const e = "e.g. { value: 1, max: 4, text: 'frame 1 of 4' }";
      if (p.max != null && !(Number.isFinite(p.max) && p.max > 0)) throw fail(who, `max must be a number above 0, got ${describe(p.max)}`, e);
      if (p.value != null && !Number.isFinite(p.value)) {
        throw fail(who, `value must be a finite number or null (null: the bar runs with no measure), got ${describe(p.value)}`, e);
      }
      if (p.value != null && p.value < 0) throw fail(who, `value must be at least 0, got ${p.value} (max ${p.max ?? 1})`, e);
      if (p.value != null && p.value > (p.max ?? 1)) throw fail(who, `value must be at most max, got ${p.value} (max ${p.max ?? 1})`, e);
      if (typeof p.text !== 'string' && p.text !== null) throw fail(who, `text must be a string or null, got ${describe(p.text)}`, e);
      root.hidden = false;
      bar.max = p.max ?? 1;
      if (p.value == null) bar.removeAttribute('value'); else bar.value = p.value;
      put(words, p.text ?? '');
    },
  };
}

// Two presses within ARM_MS: the first arms (the page says so), a second of the same `what` within it completes. clock(): ms.
export const ARM_MS = 3000;
/** @param {() => number} [clock] */
export function arming(clock = () => performance.now()) {
  let at = -Infinity, what = null;
  return {
    /** true: this press completes the two (and disarms); false: it arms `what` @param {string} w */
    press(w) {
      if (what === w && clock() - at < ARM_MS) { at = -Infinity; what = null; return true; }
      at = clock(); what = w;
      return false;
    },
    /** armed for `w` and still within ARM_MS @param {string} w */
    live: (w) => what === w && clock() - at < ARM_MS,
    /** nothing armed (a press that sent something else) */
    disarm() { at = -Infinity; what = null; },
  };
}
