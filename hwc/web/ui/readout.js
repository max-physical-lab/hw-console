// The small pieces a panel is made of, beside the meter and the dial: a named reading, a word of state for a title, a legend
// key, a row of equal parts, and the part of a window that only its enlarged size shows. Looks: look/desk.css.
import { el, put } from './dom.js';
import { setVar } from '../control/style.js';

/** @typedef {'' | 'ok' | 'warn' | 'bad' | 'idle'} Level */

/** One reading on a line of its own: its name and its value. set(value, level). */
export function fact(/** @type {string} */ name, value = '—', /** @type {Level} */ level = '') {
  const shown = el('span', { class: 'v' }, value);
  const root = el('div', { class: 'fact' }, el('span', { class: 'muted' }, name), shown);
  const set = (/** @type {string} */ text, /** @type {Level} */ next = '') => {
    put(shown, text);
    root.dataset.level = next;
  };
  set(value, level);
  return { root, set };
}

/** A word of state (a window's title): empty it takes no room. set(text, level). */
export function badge() {
  const root = el('span', { class: 'verdict' });
  return { root, set(/** @type {string} */ text, /** @type {Level} */ level = '') {
    put(root, text);
    root.dataset.level = level;
  } };
}

/** A chart's legend entry: a stroke of the series' colour (a token's name) and its words; dash: a dashed series. */
export const key = (/** @type {string} */ color, /** @type {string} */ text, { dash = false } = {}) =>
  setVar(el('span', { class: 'key' }, el('i', dash ? { class: 'dash' } : {}), text), '--key-ink', `var(${color})`);

/** Parts side by side in equal columns. */
export const row = (/** @type {Node[]} */ ...parts) => el('div', { class: 'cells across' }, ...parts);

/** What only the enlarged window shows. */
export const large = (/** @type {Node[]} */ ...parts) => el('div', { 'data-min': 'm' }, ...parts);

/** A part of the enlarged window folded behind its title. */
export const more = (/** @type {string} */ title, /** @type {Node[]} */ ...parts) =>
  el('details', { class: 'extra', 'data-min': 'm' }, el('summary', {}, title), ...parts);
