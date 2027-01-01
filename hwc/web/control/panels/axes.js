// The axes of a machine, any number of them, as one window (a page's table line: axes: panel('Motors', axesPanel)). The page gives
// axes: [{ name, endless: true } | { name, min, max, unit }], data whose readings are { q, target?, fault?, lock? } (one entry per
// axis; fault: the words for an axis that is wrong; lock: why no target may be set now), and, to steer, onTarget(i, value).
// An endless axis is a dial that turns on (degrees, unwrapped); an axis with ends is a travel bar with a slider under it.
import { el, put } from '../../ui/dom.js';
import { meter } from '../../ui/meter.js';
import { slider } from '../../ui/slider.js';
import { badge } from '../../ui/readout.js';
import { turnDial } from '../../ui/turndial.js';

/** @typedef {{ name: string, endless?: boolean, min?: number, max?: number, unit?: string }} Axis */

/** @param {Axis} axis @param {((value: number) => void) | null} onTarget */
function endless({ name }, onTarget) {
  const dial = turnDial({ label: name, onTurn: onTarget });
  return { parts: [dial.root], set: dial.set, lock: dial.lock };
}

/** @param {Axis} axis @param {((value: number) => void) | null} onTarget */
function ranged({ name, min = 0, max = 1, unit = '°' }, onTarget) {
  const travel = meter({ label: name, tone: 'ok' });
  const input = onTarget && slider({ label: { text: `${name} target`, hidden: true }, min, max, step: 0.1, precision: 1, unit, value: min, onInput: onTarget });
  const part = (/** @type {number} */ v) => (v - min) / (max - min);
  return {
    parts: input ? [travel.root, input.root] : [travel.root],
    set(/** @type {number} */ at, /** @type {number | null} */ target = null) {
      const known = Number.isFinite(at);
      travel.set(known ? part(at) : NaN, known ? `${at.toFixed(1)} ${unit}` : '—');
      travel.setTick(target === null ? null : part(target));
      const aim = target ?? at;
      if (input && Number.isFinite(aim) && !input.root.contains(document.activeElement)) input.set(aim);
    },
    lock: (/** @type {string | null} */ why) => input?.lock(why),
  };
}

/** @param {HTMLElement} body
 *  @param {{ data: { subscribe: (f: (s: any) => void) => unknown }, axes: Axis[], onTarget?: (i: number, value: number) => void }} context */
export function axesPanel(body, { data, axes, onTarget }) {
  const grid = el('div', { class: 'axisbank' });
  body.append(grid);
  const cells = axes.map((axis, i) => {
    const made = (axis.endless ? endless : ranged)(axis, onTarget ? (v) => onTarget(i, v) : null), wrong = badge();
    grid.append(el('div', { class: axis.endless ? 'axiscell endless' : 'axiscell' }, ...made.parts, wrong.root));
    return { ...made, wrong };
  });
  const why = el('p', { class: 'note warn', hidden: '' });
  grid.append(why);
  data.subscribe((s) => {
    cells.forEach((cell, i) => {
      cell.set(s.q?.[i], s.target?.[i]);
      cell.lock(s.lock ?? null);
      cell.wrong.set(s.fault?.[i] ?? '', 'bad');
    });
    why.hidden = !s.lock;
    put(why, s.lock ?? '');
  });
}
