// Every shared component in its states, on a toy two-axis machine, with nothing behind it. Serve the repository root
// (uv run python -m http.server 8799) and open /gallery/. ?view=kit (default) | desk | operator | cookbook (how to make a panel); the look follows the system's;
// ?text=24: a large browser text size; ?state=on|off|fault|none|down (desk, operator); ?long=1: long words and numbers everywhere a page can carry them.
import * as ui from 'hwc/ui/index.js';
import { makeBar } from 'hwc/operator/bar.js';
import { makeConsole } from 'hwc/control/console.js';
import { machinePill } from 'hwc/control/machinepill.js';
import { pauseControl } from 'hwc/control/pause.js';
import { playbar } from 'hwc/control/playback/bar.js';
import { powerCard } from 'hwc/control/power.js';
import { library, libraryMenu } from 'hwc/control/library.js';
import { makeRegistry } from 'hwc/control/window/registry.js';
import { makePlan, phoneGroups } from 'hwc/control/plan.js';
import { makeDesk } from 'hwc/control/win/desk.js';
import { phoneShell } from 'hwc/control/win/phone.js';
import { cookbook } from './cookbook.js';

const q = new URLSearchParams(location.search);
const view = q.get('view') ?? 'kit', state = q.get('state') ?? 'on';
if (q.has('text')) document.documentElement.style.fontSize = `${q.get('text')}px`; // the browser's text size setting
const LONG = 'Extraordinarily-long unbroken_name_of_an_axis_1234567890 with a translated sentence that keeps going';
const word = (s) => (q.has('long') ? `${s} ${LONG}` : s);
const { el } = await import('hwc/ui/dom.js');

function kit() {
  document.documentElement.classList.add('kit');
  const section = (title, ...c) => ui.card(word(title), ...c);
  const locked = ui.button(word('Locked'), () => {});
  ui.lockNode(locked, word('Power is off'));
  const busy = ui.button('Saving', () => {});
  busy.setAttribute('aria-busy', 'true');
  const rows = q.has('long') ? Array.from({ length: 20 }, (_, i) => `axis ${i} ${LONG}`) : ['pan', 'tilt'];
  const table = ui.table({ columns: [{ key: 't', label: word('Target'), num: true }, { key: 'a', label: 'Actual', num: true }], rows, label: 'drives' });
  const opts = [{ id: 'a', label: word('One') }, { id: 'b', label: 'Two' }, { id: 'c', label: 'Three' }];
  table.set(rows[0], 't', '-123.456');
  table.set(rows[0], 'a', '-123.398'); // the other rows show "no value yet"
  const meter = ui.meter({ label: 'load', tick: 0.6 });
  const dials = [42, 74, null].map((v) => {
    const d = ui.dial({ label: 'Temperature', unit: '°C', max: 90, warn: 70, bad: 80 });
    d.set(v);
    return d.root;
  });
  const main = el('main', { style: 'display:grid;gap:10px;grid-template-columns:repeat(auto-fill,minmax(min(300px,100%),1fr));padding:12px' },
    section('Buttons', el('div', { class: 'buttons' }, ui.button(word('Run'), () => {}, { variant: 'primary' }), ui.button('Plain', () => {}),
      ui.button('Quiet', () => {}, { variant: 'quiet' }), ui.button('Stop', () => {}, { variant: 'danger' }), locked, busy,
      ui.toggle({ label: 'Held', pressed: true }).root, ui.button('Small', () => {}, { size: 'sm' }))),
    section('Choices', ui.seg({ options: opts, value: 'a', label: 'light' }).root, ui.seg({ options: opts, value: 'b', look: 'tabs', label: 'tabs' }).root,
      ui.select(word('Mode'), [['a', word('First')], ['b', 'Second']], 'a', () => {}).root, ui.checkbox(word('Show limits'), true, () => {}).root),
    section('Values', ui.slider({ label: word('pan'), min: -180, max: 180, step: 0.001, value: -123.456, unit: '°' }).root,
      ui.slider({ label: 'speed', min: 0, max: 10, value: 3, readout: 'output', unit: 'rev/min' }).root,
      ui.slider({ label: { text: 'time', hidden: true }, min: 0, max: 1, step: 0.01, value: 0.3, readout: 'none' }).root,
      ui.numberField({ label: word('gain'), value: 1234567.5 }).root, ui.textField({ label: word('name'), value: '' }).root),
    section('Tables', table.root),
    section('Status', meter.root, el('div', { class: 'cells three panel' }, ...dials), ui.note(2).root, ui.progressRow().root, el('p', { class: 'note warn' }, word('Not possible now: power is off')),
      el('p', { class: 'note bad' }, word('No answer. Press again.'))));
  document.body.append(main);
}

const FRAMES = {
  on: { power: { state: 'on', drives: ['on', 'on'] }, can: { enable: 'state_not_allowed', release: null, clear: 'state_not_allowed', stop: null }, text: 'On' },
  off: { power: { state: 'off', drives: ['off', 'off'] }, can: { enable: null, release: 'state_not_allowed', clear: 'state_not_allowed' }, text: 'Off' },
  fault: { power: { state: 'stopped', drives: ['tripped', 'on'] }, can: { enable: 'tripped', release: null, clear: null }, text: 'Safety stop' },
};

function desk() {
  const WINDOWS = { power: ['left', 'Control'], targets: ['left', 'Control'], now: ['right', 'Monitor'], choices: ['left', 'Control'], long: ['right', 'Monitor'], readings: ['right', 'Monitor'] };
  const registry = makeRegistry(Object.fromEntries(Object.entries(WINDOWS).map(([id, [column, group]], rank) =>
    [id, { library: { group, rank, default: true }, layout: { column, size: 'm', safety: id === 'power' } }])));
  const plan = makePlan(registry, null);
  let lib = null, con = null;
  const d = library(makeDesk({ plan, registry, key: 'gallery.layout', band: () => [con?.root, lib?.fab] }), { registry, key: 'gallery.library' });
  lib = libraryMenu(d, registry);
  const power = powerCard(d, () => true, { actuators: ['pan', 'tilt'] });
  const add = (id, kind, title) => d.add({ id, kind, title: word(title), sizes: ['s', 'm'], widths: { s: 250, m: 300 } }).body;
  const targets = add('targets', 'card', 'Target');
  targets.append(...['pan', 'tilt'].map((n) => ui.slider({ label: word(n), min: -90, max: 90, value: 12, unit: '°' }).root));
  add('now', 'panel', 'Now').append(el('div', { class: 'big sky' }, q.has('long') ? '-123456.789012 rad/s' : '12.4°'));
  add('choices', 'panel', 'Choices').append(ui.button('Run', () => {}), ui.seg({ options: [{ id: 'a', label: 'One' }, { id: 'b', label: 'Two' }], value: 'a', label: 'rate' }).root, ui.select('Mode', [['a', 'First']], 'a', () => {}).root);
  const readings = ui.table({ columns: [{ key: 'a', label: 'Actual', num: true }], rows: ['pan', 'tilt'], label: 'readings' });
  readings.set('pan', 'a', '12.4°');
  add('readings', 'panel', 'Readings').append(readings.root);
  if (q.has('long')) add('long', 'panel', 'Long').append(ui.button('Save curve', () => {}, { variant: 'primary' }), ...Array.from({ length: 60 }, (_, i) => el('div', {}, `line ${i}`))); // taller than any view
  document.body.append(el('div', { class: 'view-note' }, word('3D model, not the live pose')));
  const pause = pauseControl(() => {});
  const machine = machinePill({ name: word('Toy gimbal'), short: 'Toy' });
  con = makeConsole({ onRate: () => {}, feed: { span: () => 30, setSpan() {}, onSpan() {} }, onReset: () => d.reset(), show: [], pause: pause.button,
    machine, tabs: lib.phone });
  con.configure(state === 'sim' ? { kMax: 4 } : null, 'real');
  pause.hello({});
  machine.hello({ kind: 'real' });
  d.ready();
  phoneShell({ desk: document.querySelector('.desk'), bar: con.root, onCover: () => {}, groups: phoneGroups(plan), key: 'gallery.phone' });
  power.hello();
  const f = FRAMES[state];
  if (f) {
    power.frame({ host: { power: f.power }, power_can: f.can });
    power.update({ status: { text: f.text, tone: state === 'fault' ? 'alarm' : 'fine' }, progress: null, dist: null, deg: null });
    machine.frame({ machine: { link: 'connected' } });
    con.lock(null);
  } else if (state === 'down') {
    con.lock('No connection');
  }
}

function operator() {
  const bar = makeBar(document.body, { title: word('Toy gimbal'), send: () => {} });
  bar.section('VIEW');
  if (state !== 'none') bar.hello({ modes: [{ name: 'hold' }, { name: 'move' }], mode: 'hold', power: state === 'off' ? 'off' : 'on', k: 1 });
  if (state === 'down') bar.link(false);
}

if (view === 'kit') kit();
else if (view === 'desk') desk();
else if (view === 'operator') operator();
else if (view === 'cookbook') await cookbook(document.body);
else if (view === 'play') {
  const p = playbar({ play() {}, pause() {}, seek() {}, jump() {}, speed() {}, exit() {} });
  document.body.append(p.root);
  p.open(word('2027-01-02 balance run'), 'real', 754);
}
