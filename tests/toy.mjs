// The toy machine of the control tests: a two-axis gimbal (pan, tilt, degrees), a second machine beside the first one the shared
// modules were written for. Importing it gives the modules this machine's tables, as a page does before its first command, and makes
// each test a fresh page (the in-flight store is cleared). Rows: fixtures/toy_verbs.json; a command a test needs and lacks is a RangeError.
import { readFileSync } from 'node:fs';
import { beforeEach } from 'node:test';
import { setAxes } from '../hwc/web/control/axes.js';
import { setVerbs } from '../hwc/web/control/verbmsg.js';
import { plainRefusal, setPlainWords } from '../hwc/web/control/plain.js';
import { setEndedWords } from '../hwc/web/control/routinefacts.js';
import { BUILT_IN_CONFIRM, keyOf, setConfirmTable } from '../hwc/web/control/proto/confirm.js';
import { inflight } from '../hwc/web/control/proto/inflight.js';
import { makeRegistry } from '../hwc/web/control/window/registry.js';
import { makeBinder } from '../hwc/web/control/window/defineWindow.js';
import { makeRefusals } from '../hwc/web/control/refusals.js';
import { OFF, stateOf } from '../hwc/web/control/gate/powerstate.js';
import { reasonSlot } from '../hwc/web/control/notice/index.js';
import { num } from '../hwc/web/control/ui.js';

setAxes([['pan', '°'], ['tilt', '°']], { actuator: 'motor', limb: 'axis' });
/** where the gimbal rests, [pan, tilt]: not the zero pose */
export const HOME = [0, 12];

// ---- verb rows ----
export const VERB_ROWS = JSON.parse(readFileSync(new URL('./fixtures/toy_verbs.json', import.meta.url), 'utf8'));
export function useVerbRows() { setVerbs(VERB_ROWS); }

// ---- the confirmation table (proto/confirm.js) ----
export const CONFIRM_TABLE = Object.freeze({
  ...BUILT_IN_CONFIRM,
  mode: { by: 'frame', timeout: 'planning', shown: (f, v) => f.host.mode === v.mode },
  'sim.pause': { by: 'frame', timeout: 'ask', shown: (f, v) => !!f.paused === v.on },
  'sim.timescale': { by: 'frame', timeout: 'ask', shown: (f, v) => Math.abs(f.k - v.k) < 1e-9 },
  script: { by: 'frame', timeout: 'planning', shown: (f, v, e, now) => {
    const s = f.host.script;
    if (s?.name === v.name) {
      if (e.pre?.name === v.name && s.elapsed > (now - e.t0) / 1000)
        return false;
      e.ran = true;
      return s.elapsed < s.T;
    }
    return e.ran === true && !s;
  } },
  'calrun.recalibrate': { by: 'reply', timeout: 'ask' },
  'calrun.job.stop': { by: 'frame', timeout: 'ask', rearm: true, stop: true, shown: (f) => (f.host?.recalibrate ? !f.host.recalibrate.running : undefined) },
  'claim.take': { by: 'frame', timeout: 'ask', shown: (f, v) => f.lease?.holder != null && f.lease.holder === v.you },
  'routines.compile': { by: 'reply', timeout: 'compile', rearm: true },
  'routines.get': { by: 'reply', timeout: 'ask' },
  'routines.save': { by: 'reply', timeout: 'ask' },
  'routines.delete': { by: 'reply', timeout: 'ask' },
  'fan.set': { by: 'reply', timeout: 'ask', rearm: true },
  'fan.get': { by: 'reply', timeout: 'ask', rearm: true },
  'light.set': { by: 'reply', timeout: 'ask', rearm: true },
  'light.get': { by: 'reply', timeout: 'ask', rearm: true },
  move: { by: 'reply', timeout: 'planning' },
  job: { by: 'reply', timeout: 'ask', rearm: true },
  park: { by: 'frame', timeout: 'planning', shown: (f) => f.host?.mode === 'move' || stateOf(f) === OFF },
  claim: { by: 'none', timeout: 'ask', rearm: true },
  stream: { by: 'none', timeout: 'ask', rearm: true },
  ranges: { by: 'none', timeout: 'ask', rearm: true },
  'sim.preview': { by: 'none', timeout: 'ask', rearm: true },
});
setConfirmTable(CONFIRM_TABLE);

// ---- plain words ----
export const PLAIN_WORDS = {
  byCommand: {
    mode: 'Couldn\'t change mode', stream: 'Couldn\'t follow the target', move: 'Couldn\'t move', park: 'Couldn\'t park', script: 'Couldn\'t run it',
    ranges: 'Couldn\'t check the reach', claim: 'Couldn\'t take control', 'sim.pause': 'Couldn\'t pause', 'sim.timescale': 'Couldn\'t change the speed',
    'sim.disturb': 'Couldn\'t push there', power: 'Not possible now', 'power.enable': 'Motors didn\'t turn on', 'power.release': 'Couldn\'t release',
    'power.clear': 'Couldn\'t clear', 'power.motor': 'Couldn\'t switch the motors', 'calrun.dismiss': 'Calibrate instead', calrun: 'Couldn\'t calibrate',
  },
  needs: { power: 'Enable first', zeros: 'Calibrate first', pose: 'Calibrate first', busy: 'Still moving', camera: 'Camera offline' },
};
setPlainWords(PLAIN_WORDS);
setEndedWords({ words: { 'target lost': 'Finished, target lost' }, broke: /^(because the machine left `on`|guard trip|the controller holds)/ });

// ---- the Machine window's arguments (power.js powerCard): two actuators, no calibration panel ----
export const POWER_RIG = Object.freeze({
  checking: 'Checking the axes: the camera moves a little',
  titles: { enable: 'Hold here with the motors on', release: 'Let go of the camera', motorOn: "Cut the motors' power: the camera drops" },
  actuators: ['P', 'T'],
  offTarget: (s) => ((s.deg ?? 0) >= 0.1 ? `${num(s.deg, 1)}° off target` : ''),
});

// ---- the windows ----
const desk = (column, rank, group = 'Control', extra = {}) => ({ library: { group, rank, default: rank === 0 }, layout: { column, size: 'm', ...extra } });
export const registry = makeRegistry({
  power: { owns: ['power', 'power.', 'park', 'cal', 'cal-', 'calrun', 'recalibrate'], ...desk('left', 0, 'Control', { safety: true }) },
  target: { owns: ['stream', 'ranges', 'move', 'move.', 'script', 'stopScript', 'target.'], ...desk('left', 1) },
  poke: { owns: ['sim.disturb', 'disturb.'], ...desk('left', 2) },
  time: { owns: [], ...desk('bottom', 0, 'Monitor') },
  camera: { owns: [], ...desk('right', 1, 'Monitor') },
  recorder: { owns: ['rec', 'rec.', 'runs', 'runs.'], ...desk('right', 2, 'Monitor') },
  console: { owns: ['mode', 'claim', 'lease.', 'bar.', 'sim.timescale', 'sim.pause', 'pause.'] }, // the top bar
});
export const { WINDOWS } = registry;

// ---- fresh page per test ----
beforeEach(() => inflight.clear());
/** a frame as the bus hands it: the in-flight commands it shows are confirmed first, then the window reads it */
export function confirmed(frame) { inflight.frame(frame); return frame; }
export const laneFor = (rank = 0) => reasonSlot().lane(rank, { visible: () => true });

// ---- the host's refusals, routed by the page's own router ----
/** what the router put on the windows: {id, text, action, type} */
export const placed = [];
let router = null;
function page() {
  const handlers = Object.fromEntries(Object.keys(WINDOWS).map((id) => [id, {
    gate: () => {},
    refused: (text, action, type) => { placed.push({ id, text, action, type }); },
    status: { set: (text, kind) => { placed.push({ id, text, action: null, type: kind }); }, clear: () => {} },
  }]));
  return (router ??= makeRefusals({ windows: makeBinder(WINDOWS).bindAll(handlers), registry: WINDOWS,
    fallback: (text) => placed.push({ id: 'now', text }), mode: () => 'idle' }));
}
/** The host's refusal of a command, by its type, action and leg: the routing keys are its verb row's. */
export function hostRefusal({ type, action = null, leg }) {
  const row = VERB_ROWS.find((r) => r.type === type && r.action === action);
  if (row === undefined)
    throw new Error(`no toy verb row for ${keyOf(type, action)}`);
  return { type: 'refused', to: 'page-1', ask: 1, re: type, ...(action != null ? { action } : {}), ...(leg != null ? { leg } : {}),
    ...(row.widget ? { widget: row.widget } : {}), message: `${keyOf(type, action)}: refused by the host` };
}
/** The host refuses the command and the page routes the refusal. The host echoes the ask the page sent; `over` replaces fields (a stale or missing `ask`). */
export function refuseByHost(msg, over = {}) {
  const asked = inflight.get(keyOf(msg.type, msg.action ?? null))?.ask;
  const r = { ...hostRefusal(msg), ...(asked === undefined ? {} : { ask: asked }), ...over };
  page().refused(plainRefusal(r));
  return r;
}
/** the wire's ask (proto/cmd.js) is stamped on each message cmd.run sends: a test that compares what was sent strips it */
export const noAsk = ({ ask: _ask, ...m }) => m;

// ---- test doubles: a clock moved by hand, a WebSocket stand-in, the two desks ----
export function fakeClock() {
  let t = 0;
  const timers = [];
  return {
    now: () => t,
    after: (ms, fn) => { const x = { at: t + ms, fn, live: true }; timers.push(x); return () => { x.live = false; }; },
    advance(ms) { t += ms; for (const x of timers) if (x.live && x.at <= t) { x.live = false; x.fn(); } },
  };
}
export const sockets = []; // every socket a test opens, in order
export class FakeSocket {
  constructor(url) { this.url = url; this.readyState = 0; this.closed = false; this.sent = []; sockets.push(this); }
  open() { this.readyState = 1; this.onopen?.(); }
  say(m) { this.onmessage?.({ data: JSON.stringify(m) }); }
  close() { this.closed = true; this.readyState = 2; }
  send(m) { this.sent.push(parsed(m)); }
}
const parsed = (m) => { try { return JSON.parse(m); } catch { return m; } }; // a send that is not JSON is kept as given
/** the card-skeleton desk: each add is recorded; its root holds the head, body and end nodes */
export function fakeDesk() {
  const adds = [];
  return { adds, add(o) {
    adds.push(o);
    const root = document.createElement('section');
    root.append(...(o.head ?? []), ...(o.body ?? []), ...(o.end ?? []));
    return { root, show() {}, add() {} };
  } };
}
/** the workspace desk: shown maps each window id to whether it is on */
export function shownDesk() {
  const shown = new Map();
  const desk = { add: (o) => { shown.set(o.id, true); return { root: {}, body: o.body, show: (on) => { shown.set(o.id, on); } }; }, reset() {}, ready() {} };
  return { desk, shown };
}
