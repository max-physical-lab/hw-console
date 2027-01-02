// The axes of a machine, any number of them, as one window (a page's table line: axes: panel('Motors', axesPanel)). The page gives
// axes: [{ name, endless: true } | { name, min, max, unit }], data whose readings are { q, target?, fault?, lock? } (one entry per
// axis; fault: the words for an axis that is wrong; lock: why no target may be set now), and, to steer, onTarget(i, value).
// Each axis is a dial (ui/turndial.js): a full turning one for an endless axis, an arc from min to max for one with ends. Axes with a
// `group` stand under its heading (list a group's axes together).
import { el, put } from '../../ui/dom.js';
import { badge } from '../../ui/readout.js';
import { turnDial } from '../../ui/turndial.js';

/** @typedef {{ name: string, group?: string, endless?: boolean, min?: number, max?: number }} Axis angles in degrees */

/** @param {HTMLElement} body
 *  @param {{ data: { subscribe: (f: (s: any) => void) => unknown }, axes: Axis[], onTarget?: (i: number, value: number) => void }} context */
export function axesPanel(body, { data, axes, onTarget }) {
  const grid = el('div', { class: 'axisbank' });
  body.append(grid);
  const cells = axes.map((axis, i) => {
    const ends = axis.endless ? {} : { min: axis.min ?? -180, max: axis.max ?? 180 };
    const dial = turnDial({ label: axis.name, ...ends, onTurn: onTarget ? (v) => onTarget(i, v) : null }), wrong = badge();
    if (axis.group && axis.group !== axes[i - 1]?.group) grid.append(el('h4', { class: 'axisgroup' }, axis.group));
    grid.append(el('div', { class: 'axiscell' }, dial.root, wrong.root));
    return { ...dial, wrong };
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
