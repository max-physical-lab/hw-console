// The two-machine strip (look/juxtapose.css): which one the controls move, how far apart, how the other one is. On a phone it is one line,
// the other machine's state, inside the top bar (win/phone.js moves it there); a tap opens the rest.
import { el } from '../ui.js';

/** range: the spacing control */
export function makeStrip(/** @type {Node} */ range) {
  const note = el('div', { class: 'jux-note' });
  const status = el('button', { type: 'button', class: 'jux-status', 'aria-expanded': 'false',
    onclick: () => status.setAttribute('aria-expanded', String(root.classList.toggle('open'))) });
  const root = el('section', { class: 'sys jux', 'aria-label': 'two machines', hidden: '' }, note, range, status);
  return { root, note, status };
}
