// The System view, the shell's own: every hub of the lab as the list says it is (no frame, nothing asked of a machine).
import { el } from '../ui/index.js';

/** @param {number | null | undefined} s seconds */
export const age = (s) => (s == null ? '' : s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : s < 129600 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} d`);

/** One row per hub. @param {import('./route.js').Machine[]} machines */
export const rows = (machines) => machines.flatMap((m) => m.hubs.map((h) => ({
  id: m.id, hub: h.name, machine: m.title, name: h.name.toUpperCase(), up: h.up !== false,
  power: h.power ?? '', build: String(h.sha ?? '').slice(0, 7), age: h.up === false ? '' : age(h.uptime_s),
})));

/** @param {(id: string, hub: string) => void} open a row's machine, its Control view */
export function systemView(open) {
  const body = el('tbody', {});
  const root = el('div', { class: 'sh-system', hidden: '' },
    el('table', {}, el('thead', {}, el('tr', {}, ...['Machine', '', 'Server', 'Motor power', 'Version', 'Up for'].map((t) => el('th', {}, t)))), body));
  let last = '';
  return {
    root,
    /** @param {import('./route.js').Machine[]} machines */
    paint(machines) {
      const now = rows(machines), text = JSON.stringify(now);
      if (text === last) return;
      last = text;
      body.replaceChildren(...now.map((r) => {
        const link = el('a', { href: `?${new URLSearchParams({ m: r.id, hub: r.hub, view: 'control' })}` }, r.machine);
        link.addEventListener('click', (e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
          e.preventDefault();
          open(r.id, r.hub);
        });
        return el('tr', { 'data-up': r.up ? '1' : '0', 'data-hub': r.hub }, el('td', {}, link), el('td', {}, r.name), el('td', {}, r.up ? 'running' : 'off'),
          el('td', { 'data-tone': r.power === 'fault' ? 'alarm' : '' }, r.power), el('td', {}, r.build), el('td', {}, r.age));
      }));
    },
  };
}
