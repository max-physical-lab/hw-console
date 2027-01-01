// Which machine this page commands: the console's head (console.js): a filled badge in the machine's color (REAL red, EMU amber, SIM blue),
// its name and what it is, and on the right its state now (the sim's clock; a real machine's connection); the tab's title; and a 3 px edge along the top of
// the page: a person never mistakes the real machine's playground for the sim's.
import { el, num, put } from './ui.js';

const TONE = Object.freeze({ real: 'alarm', emu: 'hot', sim: 'cool' });
const WHAT = Object.freeze({ real: 'real machine', emu: 'emulated machine', sim: 'simulated machine' });
const LINK = Object.freeze({
  connected: { text: 'connected', tone: 'fine' }, link_down: { text: 'disconnected', tone: 'alarm' }, no_device: { text: 'not plugged in', tone: 'hot' },
});

// hello, frame -> {text, tone}: pure
/** @typedef {{ kind?: string }} Hello */
/** @typedef {{ sim?: unknown, t?: number, machine?: { link?: string } }} Frame */
/** @param {Hello | null | undefined} hello @param {Frame | null | undefined} frame */
export function pill(hello, frame) {
  const kind = hello?.kind ?? 'sim', link = LINK[/** @type {keyof typeof LINK} */ (frame?.machine?.link)];
  return { text: `${kind.toUpperCase()}${kind !== 'sim' && link ? ` · ${link.text}` : ''}`, tone: TONE[/** @type {keyof typeof TONE} */ (kind)] ?? 'alarm' };
}

/** @param {{ name?: string, short?: string }} [o] */
export function machinePill({ name = 'Machine', short = name } = {}) {
  const badge = el('span', { class: 'mbadge', title: 'the machine this page commands' }, '–');
  const sub = el('span', { class: 'msub' }, '');
  const state = el('span', { class: 'mstate' }, '');
  const head = el('div', { class: 'row head' }, badge, el('div', { class: 'mtitle' }, el('b', {}, name), sub), state);
  const edge = el('div', { class: 'machine-edge' });
  document.body.append(edge);
  let h = /** @type {Hello | null} */ (null);
  return {
    head,
    kind: () => h?.kind ?? 'sim',
    hello(/** @type {Hello} */ m) {
      h = m;
      const kind = String(m.kind ?? 'sim');
      document.title = `[${kind.toUpperCase()}] ${short}`;
      put(badge, kind.toUpperCase());
      edge.dataset.kind = kind;
      put(sub, WHAT[/** @type {keyof typeof WHAT} */ (kind)] ?? '');
    },
    frame(/** @type {Frame} */ f) {
      if (f.sim) {
        put(state, `t ${num(f.t, 1)} s`);
        state.className = 'mstate';
        return;
      }
      const v = LINK[/** @type {keyof typeof LINK} */ (f.machine?.link)] ?? { text: '–', tone: 'cool' };
      put(state, `● ${v.text}`);
      state.className = `mstate ${v.tone}`;
    },
  };
}
