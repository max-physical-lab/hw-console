// The Machine window on its own, as its tests build it: the toy machine's card, the messages it sent, the live frame it reads,
// and the toy board words. Importing this installs the DOM stand-in and the toy machine's verb rows.
import { install } from '../hwc/web/test-dom.mjs';
import { useVerbRows, POWER_RIG } from './toy.mjs';
useVerbRows();

install();
export const { powerCard } = await import('../hwc/web/control/power.js');
const { setWords } = await import('../hwc/web/control/hostwords.js');
const { stopCues } = await import('../hwc/web/control/stopcue.js');
const { makeView } = await import('../hwc/web/control/power/view.js');
const row = (word, tone) => Object.freeze({ word, tone });
const BOARD = { on: row('on', 'fine'), off: row('off', 'cool'), stopped: row('stopped', 'hot'), fault: row('safety stop', 'alarm') };
export const { powerView } = makeView((name) => BOARD[name] ?? null);
export const desk = { add: (o) => { const root = document.createElement('section'); root.append(...(o.head ?? []), ...(o.body ?? [])); return { root }; } };
// the wire's ask sequence is not part of what these assert: the messages are compared without it
export const withoutAsk = ({ ask: _ask, ...m }) => m;
export const byLabel = (root, label) => root.querySelectorAll('button').find((b) => b.textContent === label);
// a lock is aria-disabled (the kit's button stays focusable); the reason sits outside the button, so textContent is the label
export const locked = (b) => b.getAttribute('aria-disabled') === 'true';
export const P = (state) => ({ state, drives: ['on', 'on'], fault: null });
export const liveFrame = (p, can = ON, host = {}) => ({ host: { power: p, ...host }, power_can: can });
export const ON = { enable: 'already_on', release: null, stop: null, clear: 'not_clearable', reboot: 'not_a_machine' };
export const HELLO = { powerWords: { already_on: 'the drives are on', moving: 'the camera is moving (stop, let it come to rest)' } };

export function card() {
  stopCues.reset(); // each test starts with no unanswered Stop (the store is the page's one)
  let t = 0;
  const sent = [], asks = [];
  const c = powerCard(desk, (m) => { sent.push(withoutAsk(m)); asks.push(m.ask); }, { ...POWER_RIG, clock: () => t, later: () => 0 });
  setWords(HELLO);
  c.hello(HELLO);
  return { c, sent, asks, tick: (ms) => { t += ms; } };
}
