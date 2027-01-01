// A titled time chart in a box of its own: the canvas, its feed and timechart.js's painter in one part.
// plot(spec, { feed, title, height }): spec is timeChart's; feed: the page's (the charts that share its time), or one of its own
// when none is given; push(sample {t, ...}) feeds it.
import { el } from '../../ui/dom.js';
import { setVar } from '../style.js';
import { makeFeed, timeChart } from './timechart.js';

/** @param {import('./timechart.js').Spec} spec @param {{ feed?: import('./timechart.js').Feed, title?: string, height?: number }} [opts] */
export function plot(spec, { feed = makeFeed(), title = '', height = 100 } = {}) {
  const canvas = el('canvas');
  const box = setVar(el('div', { class: 'chart' }, canvas), '--chart-h', `${height}px`);
  timeChart(canvas, feed, spec);
  return { root: el('div', { class: 'plot' }, title ? el('h4', {}, title) : null, box), feed, push: feed.push };
}
