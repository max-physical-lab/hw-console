// The operator page's top bar (look/topbar.css): the page's name, SIM (pause, reset, time scale), MODE (the host's, from hello.modes),
// SCENE (hello.scenes, or the page's), POWER; more sections the page adds (bar.section). It sends {type: pause|reset|timescale|mode|power|scene}
// and shows what the host's frames say (paused, k, mode, power): every page connected shows the same, whichever one clicked.
// A refusal ({type: refused, re, message}) shows as a chip under the bar for a few seconds.
import { clickGuard, lockNode } from '../ui/lock.js';

const NO_LINE = 'No connection: nothing can be sent';
const OLD = 'Connection lost. Values are old.';
const el = (tag, cls, text, attrs = {}) => Object.assign(document.createElement(tag), { className: cls ?? '', textContent: text ?? '', ...attrs });
const RATES = [0.25, 0.5, 1, 2, 4];

export function makeBar(parent, { title, send, scenes = [] }) {
  const root = el('div', 'topbar sys');
  const chip = el('div', 'chip-row');
  chip.hidden = true;
  root.append(el('h1', '', title));
  const section = (name, cls = '') => { const s = el('div', `sec ${cls}`); if (name) s.append(el('b', '', name)); root.append(s); return s; };
  const opt = (parentEl, label, onclick, cls = '') => { const b = el('button', `opt ${cls}`, label, { type: 'button' }); b.onclick = clickGuard(b, onclick); parentEl.append(b); return b; };
  // the buttons that command the host: locked while the line is down (the page's own, view and library, are not)
  const commands = new Set();
  let down = false;
  const command = (parentEl, label, onclick, cls = '') => {
    const b = opt(parentEl, label, onclick, cls);
    commands.add(b);
    lockNode(b, down ? NO_LINE : null);
    return b;
  };

  const sim = section('SIM', 'simsec');
  const pause = command(sim, 'Pause', () => send({ type: 'pause', on: !pause.classList.contains('on') }), 'pause');
  command(sim, 'Reset', () => send({ type: 'reset' }));
  const rates = RATES.map((k) => command(sim, `${k}×`, () => send({ type: 'timescale', k })));
  const modeSec = section('MODE'), sceneSec = section('SCENE'), powerSec = section('POWER', 'powersec');
  // a command says what a press does; the caption says what the host last said
  let powerOn = false;
  const power = command(powerSec, 'Power on', () => send({ type: 'power', action: powerOn ? 'release' : 'enable' }));
  const powerWord = powerSec.querySelector('b');
  let modeBtns = new Map(), sceneBtns = new Map(), scene = null, timer = /** @type {any} */ (0);

  function fill(map, sec, items, type, key) {
    map.forEach((b) => { commands.delete(b); b.remove(); });
    map.clear();
    for (const it of items) map.set(it.name, command(sec, it.label ?? it.name, () => send({ type, [key]: it.name })));
    sec.hidden = items.length < 2;
  }
  function hello(h) {
    fill(modeBtns, modeSec, h.modes ?? [], 'mode', 'mode');
    fill(sceneBtns, sceneSec, (h.scenes ?? scenes).map((s) => (typeof s === 'string' ? { name: s } : s)), 'scene', 'scene');
    scene = h.scene ?? null; // frames do not carry the scene: the hello's stands
    state(h);
  }
  function state(m) {
    pause.classList.toggle('on', !!m.paused);
    pause.textContent = m.paused ? 'Resume' : 'Pause';
    document.body.classList.toggle('sim-paused', !!m.paused);
    rates.forEach((b, i) => b.classList.toggle('on', RATES[i] === m.k));
    modeBtns.forEach((b, n) => b.classList.toggle('on', n === m.mode));
    sceneBtns.forEach((b, n) => b.classList.toggle('on', n === (m.scene ?? scene)));
    if (m.power !== undefined) { powerOn = m.power === 'on'; power.textContent = powerOn ? 'Power off' : 'Power on'; powerWord.textContent = powerOn ? 'POWER ON' : 'POWER OFF'; }
  }
  const show = (text) => { chip.textContent = text; chip.hidden = !text; };
  function say(text, ms = 4000) {
    show(text);
    clearTimeout(timer);
    timer = setTimeout(() => show(down ? OLD : ''), ms);
    timer.unref?.();
  }
  // up: the line to the host; ever: it has been up (before that nothing on screen is old, it is only not there yet)
  function link(up, ever = true) {
    down = !up;
    for (const b of commands) lockNode(b, up ? null : NO_LINE);
    document.body.dataset.link = up || !ever ? 'up' : 'down';
    clearTimeout(timer);
    show(up || !ever ? '' : OLD);
  }
  chip.setAttribute('role', 'status');
  parent.append(root, chip);
  return { root, section, opt, hello, state, say, link, refused: (m) => say(`${m.re}: ${m.message}`) };
}
