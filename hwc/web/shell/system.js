// The System view, the shell's own: the lab at a glance. One tile per machine (its model, SIM and REAL as the buttons that open it,
// what is going on), then the computers that run them. Drawn from the server's list alone: nothing here asks a machine anything.
import { card, dial, el, meter } from '../ui/index.js';

const LIT = ['on', 'clearing']; // a hub's power words: the motors are powered
const BROKEN = ['fault', 'tripped'];

/** @param {number | null | undefined} s seconds */
export const age = (s) => (s == null ? '' : s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : s < 129600 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} d`);

/** What a machine's tile says. @param {import('./route.js').Machine} m */
export function facts(m) {
  const hubs = m.hubs.slice().sort((a, b) => Number(b.name === 'sim') - Number(a.name === 'sim'));
  const up = hubs.filter((h) => h.up !== false);
  const name = (/** @type {import('./route.js').Hub} */ h) => h.name.toUpperCase();
  return {
    hubs: hubs.map((h) => ({ id: h.name, text: name(h), state: h.up === false ? 'off' : BROKEN.includes(h.power ?? '') ? 'fault' : 'running' })),
    speed: up.find((h) => h.speed != null)?.speed ?? null,
    power: up.filter((h) => h.power != null).map((h) => ({ text: name(h), on: LIT.includes(h.power ?? '') })),
    driver: up.filter((h) => h.driver).map((h) => `${name(h)}: ${h.driver}`).join(', '),
    wrong: up.filter((h) => BROKEN.includes(h.power ?? '')).map((h) => `${name(h)}: motor power fault.`).join(' '),
    info: up.map((h) => `${name(h)} ${String(h.sha ?? '').slice(0, 7)}, up ${age(h.uptime_s)}`).join(' · '),
  };
}

/** @param {string} title @param {(hub: string) => void} open */
function tile(title, open) {
  const pic = el('button', { type: 'button', class: 'sys-pic', 'aria-label': `${title}: version and uptime` });
  const hubs = el('div', { class: 'sys-hubs' }), power = el('div', { class: 'sys-power' }), driver = el('p', { class: 'sys-driver' });
  const wrong = el('p', { class: 'sys-wrong' }), info = el('p', { class: 'sys-info', hidden: '' });
  const speed = dial({ label: 'Speed', unit: 'x', max: 1, digits: 1 });
  const root = card(title, pic, hubs, el('div', { class: 'sys-live' }, speed.root, power), driver, wrong, info);
  root.classList.add('sys-tile');
  pic.addEventListener('click', () => { info.hidden = !info.hidden; });
  let last = '';
  return {
    root,
    /** @param {ReturnType<typeof facts>} f @param {string} picture */
    paint(f, picture) {
      speed.root.hidden = f.speed === null;
      speed.set(f.speed);
      if (picture) {
        let img = pic.querySelector('img');
        if (!img) pic.append(img = el('img', { alt: '' }));
        if (img.getAttribute('src') !== picture) img.setAttribute('src', picture);
      }
      const text = JSON.stringify(f);
      if (text === last) return;
      last = text;
      hubs.replaceChildren(...f.hubs.map((h) => {
        const b = el('button', { type: 'button', class: 'btn', 'data-state': h.state, title: h.state === 'off' ? `${h.text} is not running` : `open ${h.text}` }, el('i', { 'aria-hidden': 'true' }), h.text);
        b.addEventListener('click', () => open(h.id));
        return b;
      }));
      power.replaceChildren(...(f.power.length ? [el('span', {}, 'Motor power'), ...f.power.map((p) => el('span', { class: 'sys-lamp', 'data-on': p.on ? '1' : '0', title: p.on ? 'powered' : 'not powered' }, el('i', { 'aria-hidden': 'true' }), p.text))] : []));
      driver.textContent = f.driver ? `Driven by ${f.driver}` : '';
      wrong.textContent = f.wrong;
      info.textContent = f.info;
      pic.title = f.info;
    },
  };
}

/** @param {string} name */
function computer(name) {
  const bars = /** @type {const} */ ([['cpu', 'CPU', 0.9], ['memory', 'Memory', 0.9], ['disk', 'Disk', 0.92]]).map(([key, label, warn]) => ({ key, warn, bar: meter({ label }) }));
  const root = card(name, ...bars.map((b) => b.bar.root));
  return {
    root,
    /** @param {Record<string, any>} c */
    paint: (c) => { for (const b of bars) b.bar.set(c[b.key], `${Math.round(c[b.key] * 100)} %`, c[b.key] >= b.warn ? 'bad' : ''); },
  };
}

/** Keeps one node per key in the list's order. @template {{ root: HTMLElement }} T @param {HTMLElement} into @param {Map<string, T>} made @param {string[]} keys @param {(key: string) => T} make */
function keep(into, made, keys, make) {
  for (const [k, n] of made) if (!keys.includes(k)) { n.root.remove(); made.delete(k); }
  return keys.map((k, i) => {
    let n = made.get(k);
    if (!n) made.set(k, n = make(k));
    if (into.children[i] !== n.root) into.insertBefore(n.root, into.children[i] ?? null);
    return n;
  });
}

/** @param {(id: string, hub: string) => void} open a machine's Control view */
export function systemView(open) {
  const tiles = el('div', { class: 'sys-tiles' }), hosts = el('div', { class: 'sys-computers' });
  const root = el('div', { class: 'sh-system', hidden: '' }, tiles, hosts);
  const made = /** @type {Map<string, ReturnType<typeof tile>>} */ (new Map());
  const ran = /** @type {Map<string, ReturnType<typeof computer>>} */ (new Map());
  return {
    root,
    /** @param {import('./route.js').Machine[]} machines @param {(id: string) => string} picture @param {{ name: string }[]} computers */
    paint(machines, picture, computers) {
      keep(tiles, made, machines.map((m) => m.id), (id) => tile(machines.find((m) => m.id === id)?.title ?? id, (hub) => open(id, hub)))
        .forEach((t, i) => t.paint(facts(machines[i]), picture(machines[i].id)));
      keep(hosts, ran, computers.map((c) => c.name), computer).forEach((c, i) => c.paint(computers[i]));
    },
  };
}
