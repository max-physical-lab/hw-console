// The app shell: one bar over one stage for every machine of the lab. Which machine, which hub (SIM | REAL), which view; at the right the
// machine's state, who drives and Stop, always at the same spot. The machine's own page fills the rest in a frame (web/shell/embed.js) and
// is kept once made, so a switch back is instant and its 3D view stays. Each frame talks to its own hub directly; the shell talks to none.
// The machines are the server's /api/hubs (hwc.serve.hubs): what `hwc ops deploy` registered on that host.
import { button, el } from '../ui/index.js';
import { getTheme, initTheme } from '../shared/theme.js';
import { address, frameUrl, resolve, VIEWS } from './route.js';

const POLL_MS = 2000;

/** One choice of a few, each a link to a place. @param {string} label */
function choices(label) {
  const root = el('nav', { class: 'sh-set', 'aria-label': label });
  const made = /** @type {Map<string, HTMLAnchorElement>} */ (new Map());
  /** @param {{ id: string, text: string, href: string | null, on: boolean, tone?: string, title?: string }[]} items @param {(id: string) => void} go */
  return {
    root,
    paint(items, go) {
      for (const [id, node] of made) if (!items.some((i) => i.id === id)) { node.remove(); made.delete(id); }
      for (const i of items) {
        let a = made.get(i.id);
        if (!a) {
          a = el('a', {}, el('i', { 'aria-hidden': 'true' }), el('span', {}));
          a.addEventListener('click', (e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // a new tab
            e.preventDefault();
            if (a?.hasAttribute('href')) go(i.id);
          });
          made.set(i.id, a);
          root.append(a);
        }
        /** @type {HTMLElement} */ (a.lastChild).textContent = i.text;
        if (i.href) a.setAttribute('href', i.href); else a.removeAttribute('href');
        a.setAttribute('aria-current', i.on ? 'page' : 'false');
        a.dataset.tone = i.tone ?? '';
        a.title = i.title ?? '';
      }
    },
  };
}

/** @param {{ get: () => Promise<{ machines: import('./route.js').Machine[] }>, root?: HTMLElement, poll?: number }} o */
export function startShell({ get, root = document.body, poll = POLL_MS }) {
  const machinesNav = choices('Machine'), hubsNav = choices('Simulated or real'), viewsNav = choices('View');
  const state = el('span', { class: 'sh-state', role: 'status' }), driver = el('span', { class: 'sh-driver' });
  const stop = button('Stop', () => send(current(), { type: 'stop' }), { variant: 'danger', title: 'stop this machine now' });
  const bar = el('header', { class: 'sh-bar' }, machinesNav.root, hubsNav.root, viewsNav.root, el('div', { class: 'sh-end' }, state, driver, stop));
  const stage = el('main', { class: 'sh-stage' });
  const empty = el('p', { class: 'sh-empty' });
  stage.append(empty);
  root.append(bar, stage);

  /** @type {Map<string, { node: HTMLIFrameElement, said: Record<string, any>, url: string }>} */
  const frames = new Map();
  let machines = /** @type {import('./route.js').Machine[]} */ ([]);
  const ask = new URLSearchParams(location.search);
  let at = { m: ask.get('m'), hub: ask.get('hub'), view: ask.get('view') }, key = '';
  const current = () => frames.get(key);
  /** @param {{ node: HTMLIFrameElement } | undefined} f @param {Record<string, unknown>} message */
  const send = (f, message) => f?.node.contentWindow?.postMessage({ hwc: 'shell', ...message }, '*');

  const paintEnd = () => {
    const said = current()?.said ?? {};
    state.textContent = said.state ?? '';
    state.dataset.tone = said.tone ?? '';
    driver.textContent = said.driver ? `Driver: ${said.driver}` : '';
    stop.hidden = !said.stop;
  };

  /** @param {NonNullable<ReturnType<typeof resolve>>} place */
  function show({ machine, hub, view }) {
    const next = `${machine.id}/${hub.name}/${view}`;
    let f = frames.get(next);
    // a hub that does not run gets no frame (a browser's error page is not a view of the app); one that came back is loaded then
    if (!f && hub.up !== false) {
      const node = el('iframe', { title: `${machine.title} ${hub.name} ${view}`, allow: 'clipboard-write; fullscreen' });
      f = { node, said: {}, url: frameUrl(hub, view) };
      node.addEventListener('load', () => {
        send(f, { type: 'theme', theme: getTheme() });
        send(f, { type: 'show', on: key === next });
      });
      node.src = f.url;
      frames.set(next, f);
      stage.append(node);
    }
    if (next !== key) {
      send(current(), { type: 'show', on: false });
      key = next;
      send(f, { type: 'show', on: true });
    }
    for (const [k, o] of frames) o.node.classList.toggle('off', k !== key);
    empty.textContent = f ? '' : `${machine.title} ${hub.name.toUpperCase()} is not running`;
    empty.hidden = !!f;
    document.title = `${machine.title} ${hub.name.toUpperCase()}`;
    document.documentElement.dataset.hub = hub.name;
    paintEnd();
  }

  function paint() {
    const place = resolve(machines, at);
    if (!place) return;
    const { machine, hub, view } = place;
    const go = (/** @type {Partial<typeof at>} */ part) => {
      at = { m: machine.id, hub: hub.name, view, ...part };
      const next = resolve(machines, at);
      if (next) history.pushState(null, '', address(next.machine.id, next.hub.name, next.view));
      paint();
    };
    machinesNav.paint(machines.map((m) => {
      const to = resolve(machines, { m: m.id, hub: hub.name, view });
      const up = m.hubs.some((h) => h.up !== false);
      return { id: m.id, text: m.title, on: m.id === machine.id, tone: up ? '' : 'off', title: up ? '' : `${m.title} is not running`,
        href: to ? address(m.id, to.hub.name, to.view) : null };
    }), (id) => go({ m: id }));
    hubsNav.paint(machine.hubs.slice().sort((a, b) => Number(b.name === 'sim') - Number(a.name === 'sim')).map((h) => ({
      id: h.name, text: h.name.toUpperCase(), on: h.name === hub.name, tone: h.up === false ? 'off' : h.name,
      title: h.up === false ? `${h.name.toUpperCase()} is not running` : '', href: address(machine.id, h.name, view),
    })), (id) => go({ hub: id }));
    viewsNav.paint(VIEWS.filter(([v]) => hub.views[v]).map(([v, text]) => ({ id: v, text, on: v === view, href: address(machine.id, hub.name, v) })),
      (id) => go({ view: id }));
    viewsNav.root.hidden = Object.keys(hub.views).length < 2;
    show(place);
  }

  window.addEventListener('message', (e) => {
    if (e.data?.hwc !== 'shell' || e.data.type !== 'report') return;
    const f = [...frames.values()].find((o) => o.node.contentWindow === e.source);
    if (!f) return;
    const { hwc: _h, type: _t, ...said } = e.data;
    f.said = said;
    if (f === current()) paintEnd();
  });
  window.addEventListener('popstate', () => {
    const q = new URLSearchParams(location.search);
    at = { m: q.get('m'), hub: q.get('hub'), view: q.get('view') };
    paint();
  });
  window.addEventListener('keydown', (e) => { // a key pressed with the bar focused; the frame's keys are its own
    if (e.key === 'Escape') send(current(), { type: 'stop' });
  });
  initTheme(() => frames.forEach((f) => send(f, { type: 'theme', theme: getTheme() })));

  const read = () => get().then((doc) => { machines = doc.machines; paint(); }, () => {});
  read();
  setInterval(() => { if (document.visibilityState === 'visible') read(); }, poll);
  return { paint, set: (/** @type {import('./route.js').Machine[]} */ list) => { machines = list; paint(); } };
}
