// Why a press did nothing. A locked button's reason is its title and its description, which a finger never sees: the press says it,
// in one line at the foot of the screen (look/components.css .why), for WHY_MS. One node for the page; role=status announces it.
import { el } from './dom.js';

const WHY_MS = 3000;
let node = /** @type {HTMLElement | null} */ (null), timer = /** @type {any} */ (0);

/** @param {string} text */
export function sayWhy(text) {
  if (!node?.isConnected) {
    node = el('div', { class: 'why', role: 'status' });
    document.body.append(node);
  }
  node.textContent = text;
  node.classList.add('on');
  clearTimeout(timer);
  timer = setTimeout(() => node?.classList.remove('on'), WHY_MS);
  timer.unref?.(); // node: a test does not wait for the line to go
}
