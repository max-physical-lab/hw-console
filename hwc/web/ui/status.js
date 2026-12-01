// Status lines and job rows: a note whose tone can change, a progress row for a host job, and the two-press arming a
// destructive command waits for. The note keeps its lines (.keep1..3) so a card does not change height as its text changes.
import { el, put } from './dom.js';

// A status line whose tone (ok / bad / warn / '') can change. lines (0 | 1 | 2 | 3): a live note that keeps that many
// lines, empty or not, so the card does not change height (longer text is clipped; its title has it all) — except an
// error (tone bad), which is never clipped: it shows whole, however many lines it takes.
/** @param {0 | 1 | 2 | 3} [lines] */
export function note(lines = 0) {
  const base = lines ? `note keep${lines}` : 'note';
  const p = el('p', { class: base });
  return {
    root: p,
    /** @param {string} text @param {'' | 'ok' | 'bad' | 'warn'} [tone] */
    set(text, tone = '') {
      p.textContent = text;
      p.className = `${tone === 'bad' ? 'note' : base} ${tone}`;
      if (lines) p.title = text;
    },
  };
}

// A host job's live progress (a planning run, a calibration's stills): a bar and its words, hidden while none runs.
// show({value, max, text}): value null = the bar runs with no measure; show(null): hidden.
export function progressRow() {
  const bar = el('progress', { max: 1 }), words = el('span', { class: 'note' }, '');
  const root = el('div', { class: 'progress-row', role: 'status', hidden: '' }, bar, words);
  return {
    root,
    /** @param {{ value: number | null, max?: number, text: string } | null} p */
    show(p) {
      root.hidden = !p;
      if (!p) return;
      bar.max = Math.max(1, p.max ?? 1);
      if (p.value == null) bar.removeAttribute('value'); else bar.value = p.value;
      put(words, p.text);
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
