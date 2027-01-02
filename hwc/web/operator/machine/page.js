// The page of a machine with nothing special, drawn from its hello alone: Stop and Park (the bar has Power), a dial per driven
// joint, what each motor carries, and dragging a part in the view to turn the joint that moves it. A machine with more to show
// writes its own control.html and calls startMachinePage({ windows, panels }) with only its own windows.
import { embed } from '../../shell/embed.js';
import { startDeskPage } from '../deskpage.js';
import { axesPanel } from '../../control/panels/axes.js';
import { button, el, meter } from '../../ui/index.js';
import { jointDrag } from './jointdrag.js';

const DEG = 180 / Math.PI;
const WINDOWS = {
  run: { column: 'left', group: 'Control' },
  joints: { column: 'right', group: 'Control', squeeze: 260 },
  load: { column: 'left', group: 'Monitor', squeeze: 180 },
};
const HIGH = 0.5; // of stall: a bus servo held here heats up

/** one driven joint of hello.driven as the dials show it (a slide is in mm already) */
function axis(d, slides) {
  const k = slides ? 1 : DEG;
  const endless = (d.max - d.min) * k > 720;
  return { k, dial: endless ? { name: d.label, endless: true } : { name: d.label, min: Math.round(d.min * k), max: Math.round(d.max * k), unit: slides ? 'mm' : '°' } };
}

/** @param {{ windows?: object, panels?: (desk: any, send: (m: object) => boolean, page: any) => any, view?: any[] | null }} [own] */
export async function startMachinePage({ windows = {}, panels: mine = () => ({}), view = null } = {}) {
  const facts = await (await fetch('/assets/sim/machine.json')).json();
  document.title = facts.title;
  let send = (_m) => false, hello = null, last = null, dials = () => {}, loads = [], index = [], axes = [];
  const shell = embed({ stop: () => send({ type: 'power', action: 'stop' }) });

  function panels(desk, post, page) {
    const add = (id, kind, title, width) => desk.add({ id, kind, title, sizes: ['m'], widths: { m: width } }).body;
    const run = add('run', 'card', 'Run', 240);
    const joints = add('joints', 'card', 'Joints', 300);
    const load = add('load', 'panel', 'Motor load', 240);
    const extra = mine(desk, post, page) ?? {};
    const own = {
      onHello(h) {
        hello = h;
        run.replaceChildren(el('div', { class: 'buttons' },
          button('Stop', () => post({ type: 'power', action: 'stop' }), { variant: 'primary' }),
          button('Park', () => post({ type: 'park' }), { title: 'go to the rest pose, then let go' })),
        ...(h.note ? [el('p', { class: 'note warn' }, h.note)] : []));
        index = h.driven.map((d) => h.joints.indexOf(d.name));
        axes = h.driven.map((d) => axis(d, facts.joints.some((j) => j.name === d.name && j.slides)));
        joints.replaceChildren();
        axesPanel(joints, {
          axes: axes.map((a) => a.dial), data: { subscribe: (f) => { dials = f; } },
          onTarget: (i, v) => {
            const target = [...last.host.qTarget];
            target[i] = v / axes[i].k;
            post({ type: 'stream', target });
          },
        });
        loads = h.driven.map((d) => meter({ label: d.label }));
        load.replaceChildren(...loads.map((m) => m.root));
        extra.onHello?.(h);
      },
      onFrame(m) {
        if (!hello) return;
        last = m;
        const off = m.host.power.state === 'off';
        dials({ q: index.map((j, i) => m.q[j] * axes[i].k), target: m.host.qTarget.map((v, i) => v * axes[i].k), lock: off ? 'Motors are off' : null });
        loads.forEach((bar, i) => {
          const v = m.load?.[i] ?? 0;
          bar.set(v, `${Math.round(v * 100)} %`, v > HIGH ? 'bad' : 'ok');
        });
        extra.onFrame?.(m);
      },
      onLink: (up) => extra.onLink?.(up),
    };
    return own;
  }

  return startDeskPage({
    title: facts.title, windows: { ...WINDOWS, ...windows }, panels, view: view ?? facts.view,
    onFrame: (m) => shell?.report({ state: m.host.activity, tone: m.host.power.state === 'stopped' ? 'alarm' : 'fine', driver: m.driver ?? '' }),
    ready(page) {
      send = (m) => page.link.send(m);
      jointDrag(page.ctx, { controls: page.cam.controls, state: () => (hello && last && last.host.power.state !== 'off' ? { hello, frame: last } : null), send });
    },
  });
}
