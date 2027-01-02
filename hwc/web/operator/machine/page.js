// The page of a machine with nothing special, drawn from its hello alone: Stop and Park (the bar has Power), a dial per driven
// joint, what each motor carries, and dragging a part in the view to turn the joint that moves it. A machine with more to show
// writes its own control.html and calls startMachinePage({ windows, panels }) with only its own windows.
import { embed } from '../../shell/embed.js';
import { startDeskPage } from '../deskpage.js';
import { axesPanel } from '../../control/panels/axes.js';
import { button, el, meter } from '../../ui/index.js';
import { aim, goalOf, jointDrag } from './jointdrag.js';

const DEG = 180 / Math.PI;
const WINDOWS = {
  run: { column: 'left', group: 'Control' },
  joints: { column: 'left', group: 'Control', squeeze: 260 }, // a phone's Control half is the left column
  load: { column: 'right', group: 'Monitor', squeeze: 180 },
};
const HIGH = 0.5; // of stall: a bus servo held here heats up

/** Driven joints as a person reads them: a pair ("Hip l", "Hip r") is "Left hip" beside "Right hip", after the rest. [{ d, name,
 * group }] in the order shown; no group where there is no pair. */
function reading(driven) {
  const labels = new Set(driven.map((d) => d.label));
  const body = [], pairs = new Map();
  for (const d of driven) {
    const m = /^(.*) ([lr])$/.exec(d.label);
    if (!m || !labels.has(`${m[1]} ${m[2] === 'l' ? 'r' : 'l'}`)) { body.push({ d, name: d.label, group: 'Body' }); continue; }
    const sides = pairs.get(m[1]) ?? pairs.set(m[1], []).get(m[1]);
    const name = `${m[2] === 'l' ? 'Left' : 'Right'} ${m[1][0].toLowerCase()}${m[1].slice(1)}`;
    sides[m[2] === 'l' ? 0 : 1] = { d, name, group: 'Left and right' };
  }
  if (!pairs.size) return body.map((a) => ({ ...a, group: undefined }));
  return [...body, ...[...pairs.values()].flat()];
}

/** one driven joint of hello.driven as the dials show it (a slide is in mm already) */
function axis(d, slides, name, group) {
  const k = slides ? 1 : DEG;
  const endless = (d.max - d.min) * k > 720;
  const ends = endless ? { endless: true } : { min: Math.round(d.min * k), max: Math.round(d.max * k), unit: slides ? 'mm' : '°' };
  return { k, dial: { name, group, ...ends } };
}

/** `driven(hello, frame)`: the names of the joints with a dial (all without it); `drag: false`: the machine drags its own
 * way; other options go to the desk page.
 * @param {{ windows?: object, panels?: (desk: any, send: (m: object) => boolean, page: any) => any, view?: any[] | null,
 *   driven?: ((hello: any, frame: any) => string[]) | null, drag?: boolean, ready?: (page: any) => void, [option: string]: any }} [own] */
export async function startMachinePage({ windows = {}, panels: mine = () => ({}), view = null, driven = null, drag = true, ready = () => {}, ...options } = {}) {
  const facts = await (await fetch('/assets/sim/machine.json')).json();
  document.title = facts.title;
  let send = (_m) => false, hello = null, last = null, dials = (/** @type {object} */ _s) => {}, loads = [], index = [], axes = [], slot = [], shown = '';
  const goal = aim();
  const halt = (/** @type {(m: object) => any} */ post, /** @type {object} */ m) => { goal.drop(); post(m); };
  const shell = embed({ stop: () => halt(send, { type: 'power', action: 'stop' }) });

  function panels(desk, post, page) {
    let joints, load;
    /** the dials and load bars of these driven joints */
    function build(names) {
      const read = reading(names.map((n) => hello.driven.find((d) => d.name === n)));
      slot = read.map(({ d }) => hello.driven.indexOf(d)); // what is shown i-th is the host's slot[i]-th
      index = read.map(({ d }) => hello.joints.indexOf(d.name));
      axes = read.map(({ d, name, group }) => axis(d, facts.joints.some((j) => j.name === d.name && j.slides), name, group));
      joints.classList.toggle('dense', axes.length > 6);
      joints.replaceChildren();
      axesPanel(joints, {
        axes: axes.map((a) => a.dial), data: { subscribe: (f) => { dials = f; } },
        onTarget: (i, v) => {
          const target = goal.from(last);
          target[slot[i]] = v / axes[i].k;
          goal.to(target);
          post({ type: 'stream', target });
        },
      });
      loads = read.map((a) => meter({ label: a.name }));
      load.replaceChildren(...loads.flatMap((bar, i) => (read[i].group && read[i].group !== read[i - 1]?.group ? [el('h4', { class: 'axisgroup' }, read[i].group), bar.root] : [bar.root])));
    }
    const add = (id, kind, title, width) => desk.add({ id, kind, title, sizes: ['m'], widths: { m: width } }).body;
    const run = add('run', 'card', 'Run', 240);
    joints = add('joints', 'card', 'Joints', 340);
    load = add('load', 'panel', 'Motor load', 240);
    const extra = mine(desk, post, page) ?? {};
    const own = {
      onHello(h) {
        hello = h;
        run.replaceChildren(el('div', { class: 'buttons' },
          button('Stop', () => halt(post, { type: 'power', action: 'stop' }), { variant: 'danger', attrs: { 'data-stop': '' } }), // the one Stop: in a shell its bar has it
          button('Park', () => halt(post, { type: 'park' }), { title: 'go to the rest pose, then let go' })),
        ...(h.note ? [el('p', { class: 'note warn' }, h.note)] : []));
        shown = '';
        build(driven ? [] : h.driven.map((d) => d.name));
        extra.onHello?.(h);
      },
      onFrame(m) {
        if (!hello) return;
        last = m;
        const names = driven?.(hello, m);
        if (names && names.join() !== shown) { shown = names.join(); build(names); }
        const off = m.host.power.state === 'off';
        dials({ q: index.map((j, i) => m.q[j] * axes[i].k), target: slot.map((k, i) => goalOf(m)[k] * axes[i].k), lock: off ? 'Motors are off' : null });
        loads.forEach((bar, i) => {
          const v = m.load?.[slot[i]] ?? 0;
          bar.set(v, `${Math.round(v * 100)} %`, v > HIGH ? 'bad' : 'ok');
        });
        extra.onFrame?.(m);
      },
      onLink: (up) => extra.onLink?.(up),
    };
    return own;
  }

  return startDeskPage({
    title: facts.title, windows: { ...windows, ...WINDOWS, ...windows }, panels, view: view ?? facts.view, ground: 'endless', display: true, ...options,
    onFrame: (m) => shell?.report({ state: m.phase ?? m.host.activity, tone: m.host.power.state === 'stopped' ? 'alarm' : 'fine', driver: m.driver ?? '' }),
    ready(page) {
      send = (m) => page.link.send(m);
      page.ctx.parts.style('world/floor', { visible: false }); // the model's own slab: the stage's ground is the floor
      if (drag) jointDrag(page.ctx, { controls: page.cam.controls, state: () => (hello && last && last.host.power.state !== 'off' ? { hello, frame: last } : null), send, goal });
      ready(page);
    },
  });
}
