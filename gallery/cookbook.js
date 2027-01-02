// The cookbook (?view=cookbook): every part of a panel beside the code that makes it (the function's own text, so it cannot
// drift), then the two complete example panels (examples/) running on a desk, with their sources.
import * as ui from 'hwc/ui/index.js';
import { plot } from 'hwc/control/chart/plot.js';
import { makeRegistry } from 'hwc/control/window/registry.js';
import { makePlan } from 'hwc/control/plan.js';
import { makeDesk } from 'hwc/control/win/desk.js';
import { library, libraryMenu } from 'hwc/control/library.js';
import { makeConsole } from 'hwc/control/console.js';
import { machinePill } from 'hwc/control/machinepill.js';
import { phoneShell } from 'hwc/control/win/phone.js';
import { phoneGroups } from 'hwc/control/plan.js';
import { mountPanels, panel } from 'hwc/control/win/panels.js';
import { motorsPanel } from './examples/motors.js';
import { climatePanel } from './examples/climate.js';
import { axesPanel } from 'hwc/control/panels/axes.js';

const PARTS = {
  'dial: one reading on a scale': () => {
    const d = ui.dial({ label: 'Pi', unit: '°C', max: 90, warn: 70, bad: 80 });
    d.set(62);
    return d.root;
  },
  'meter: a share of a limit': () => {
    const m = ui.meter({ label: 'load', tick: 0.6 });
    m.set(0.4, '40 %');
    return m.root;
  },
  'fact: a named reading': () => ui.fact('Supply', '11.2 V', 'warn').root,
  'badge: a word of state, for a title': () => {
    const state = ui.badge();
    state.set('low supply', 'warn');
    return state.root;
  },
  'turnDial: an endless axis, and a tilt seen from the side': () => {
    const pan = ui.turnDial({ label: 'pan', onTurn: (v) => pan.set(v) }), tilt = ui.turnDial({ label: 'tilt', min: -35, max: 80, zero: 90, ccw: true, onTurn: (v) => tilt.set(12, v) });
    pan.set(20);
    tilt.set(12, 40);
    return ui.row(pan.root, tilt.root);
  },
  'row and key: equal parts, a legend': () => ui.row(ui.key('--sky', 'actual'), ui.key('--amber', 'target', { dash: true })),
  'plot: a titled time chart': () => {
    const chart = plot({ unit: 'V', range: [0, 15], series: [{ get: (s) => s.v, color: '--sky' }] }, { title: 'Supply', height: 60 });
    for (let t = 0; t <= 30; t += 1) chart.push({ t, v: 12 + Math.sin(t / 3) });
    return chart.root;
  },
  'large and more: only enlarged, and folded': () => ui.more('Rarely wanted', ui.fact('Firmware', '1.4').root),
};

// made-up axes: two that turn without ends, six with ends
const TURNING = [{ name: 'pan', endless: true }, { name: 'tilt', endless: true }];
const RANGED = Array.from({ length: 6 }, (_, i) => ({ name: `axis ${i}`, min: -90, max: 90 }));

/** Toy axes that go to their target a step each tick. @param {number[]} start @param {string[]} [fault] */
function toyAxes(start, fault = []) {
  const q = [...start], target = [...start], heard = new Set();
  const reading = () => ({ q: [...q], target: [...target], fault });
  setInterval(() => { q.forEach((v, i) => { q[i] = v + Math.max(-9, Math.min(9, target[i] - v)); }); heard.forEach((f) => f(reading())); }, 100);
  return { data: { subscribe(f) { heard.add(f); f(reading()); } }, onTarget: (i, v) => { target[i] = v; } };
}

/** A made-up machine: a reading every half second. */
function source() {
  const heard = new Set();
  const reading = (t) => ({ t, temperature: [48 + 4 * Math.sin(t / 9), 72], load: 0.45 + 0.2 * Math.sin(t / 5), volts: 11.6 + Math.sin(t / 20),
    current: [0.8 + 0.3 * Math.sin(t / 3), 0.5], air: 24 + 2 * Math.sin(t / 15), humidity: 55 });
  let t = 0;
  setInterval(() => { t += 0.5; heard.forEach((f) => f(reading(t))); }, 500);
  return { subscribe(f) { heard.add(f); for (let i = -60; i <= 0; i += 1) f(reading(i / 2)); } };
}

export async function cookbook(root) {
  const { el } = ui;
  const registry = makeRegistry({
    motors: panel('Motors', motorsPanel, { library: { group: 'Monitor', rank: 0, default: true } }),
    climate: panel('Climate', climatePanel, { kind: 'card', library: { group: 'Monitor', rank: 1, default: true } }),
    turning: panel('Two endless axes', (body, context) => axesPanel(body, { ...context, ...toyAxes([32, 745]), axes: TURNING }), { library: { group: 'Monitor', rank: 2, default: true }, layout: { column: 'left', size: 'm' } }),
    ranged: panel('Six axes', (body, context) => axesPanel(body, { ...context, ...toyAxes([0, 15, -30, 45, -60, 75], ['', '', 'not responding']), axes: RANGED }), { library: { group: 'Monitor', rank: 3, default: true }, layout: { column: 'right', size: 'm' } }),
  });
  const code = (text) => el('pre', {}, el('code', {}, text));
  const sources = await Promise.all(['motors', 'climate'].map(async (name) => (await fetch(`examples/${name}.js`)).text()));
  root.append(el('main', { class: 'cookbook' },
    ...Object.entries(PARTS).map(([title, make]) => ui.card(title, make(), code(String(make)))),
    ...sources.map((text, i) => ui.card(`example panel ${i + 1}`, code(text)))));
  const plan = makePlan(registry, null);
  let bar = null, menu = null;
  const desk = library(makeDesk({ plan, registry, key: 'gallery.cookbook', band: () => [bar?.root, menu?.fab] }), { registry, key: 'gallery.cookbook.library' });
  menu = libraryMenu(desk, registry);
  const machine = machinePill({ name: 'Made-up machine', short: 'Demo' });
  bar = makeConsole({ onRate: () => {}, feed: { span: () => 30, setSpan() {}, onSpan() {} }, onReset: () => desk.reset(), show: [], machine, tabs: menu.phone });
  bar.configure(null, 'real');
  machine.hello({ kind: 'real' });
  machine.frame({ machine: { link: 'connected' } });
  mountPanels(desk, registry, { data: source() });
  desk.ready();
  phoneShell({ desk: document.querySelector('.desk'), bar: bar.root, onCover: () => {}, groups: phoneGroups(plan), key: 'gallery.cookbook.phone' });
}
