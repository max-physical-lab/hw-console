// The operator page's top bar (look/topbar.css): the page's name, SIM (pause, reset, time scale), MODE (the host's, from hello.modes),
// SCENE (hello.scenes, or the page's), POWER; more sections the page adds (bar.section). It sends {type: pause|reset|timescale|mode|power|scene}
// and shows what the host's frames say (paused, k, mode, power): every page connected shows the same, whichever one clicked.
// A refusal ({type: refused, re, message}) shows as a chip under the bar for a few seconds.
const el = (tag, cls, text, attrs = {}) => Object.assign(document.createElement(tag), { className: cls ?? '', textContent: text ?? '', ...attrs });
const RATES = [0.25, 0.5, 1, 2, 4];

export function makeBar(parent, { title, send, scenes = [] }) {
  const root = el('div', 'topbar sys');
  const chip = el('div', 'chip-row');
  chip.hidden = true;
  root.append(el('h1', '', title));
  const section = (name, cls = '') => { const s = el('div', `sec ${cls}`); if (name) s.append(el('b', '', name)); root.append(s); return s; };
  const opt = (parentEl, label, onclick, cls = '') => { const b = el('button', `opt ${cls}`, label, { type: 'button' }); b.onclick = onclick; parentEl.append(b); return b; };

  const sim = section('SIM', 'simsec');
  const pause = opt(sim, 'Pause', () => send({ type: 'pause', on: !pause.classList.contains('on') }), 'pause');
  opt(sim, 'Reset', () => send({ type: 'reset' }));
  const rates = RATES.map((k) => opt(sim, `${k}×`, () => send({ type: 'timescale', k })));
  const modeSec = section('MODE'), sceneSec = section('SCENE'), powerSec = section('POWER', 'powersec');
  const power = opt(powerSec, 'On', () => send({ type: 'power', action: power.classList.contains('on') ? 'release' : 'enable' }));
  let modeBtns = new Map(), sceneBtns = new Map(), scene = null, timer = /** @type {any} */ (0);

  function fill(map, sec, items, type, key) {
    map.forEach((b) => b.remove());
    map.clear();
    for (const it of items) map.set(it.name, opt(sec, it.label ?? it.name, () => send({ type, [key]: it.name })));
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
    document.body.classList.toggle('sim-paused', !!m.paused);
    rates.forEach((b, i) => b.classList.toggle('on', RATES[i] === m.k));
    modeBtns.forEach((b, n) => b.classList.toggle('on', n === m.mode));
    sceneBtns.forEach((b, n) => b.classList.toggle('on', n === (m.scene ?? scene)));
    if (m.power !== undefined) { power.classList.toggle('on', m.power === 'on'); power.textContent = m.power === 'on' ? 'Power on' : 'Power off'; }
  }
  function say(text, ms = 4000) {
    chip.textContent = text;
    chip.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => { chip.hidden = true; }, ms);
  }
  parent.append(root, chip);
  return { root, section, opt, hello, state, say, refused: (m) => say(`${m.re}: ${m.message}`) };
}
