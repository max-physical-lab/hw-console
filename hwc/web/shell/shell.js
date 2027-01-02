// The app shell: one bar over one stage for every machine of the lab. Which machine, which hub (SIM | REAL), which view; at the right the
// machine's state, who drives and Stop, always at the same spot. The machine's own page fills the rest in a frame (web/shell/embed.js) and
// is kept once made, so a switch back is instant and its 3D view stays. Each frame talks to its own hub directly; the shell talks to none.
// The machines are the server's /api/hubs (hwc.serve.hubs): what `hwc ops deploy` registered on that host.
import { button, el } from '../ui/index.js';
import { getTheme, initTheme } from '../shared/theme.js';
import { systemView } from './system.js';
import { address, frameUrl, mapped, passed, resolve, VIEWS, whyDown } from './route.js';

const POLL_MS = 2000;
const STOP_MS = 1500; // a Stop not confirmed by then is said to be unconfirmed
const SAID_MS = 5000;
const ROUTE_MS = 10000; // the IPv6 spelling has this long after the plain address has answered; then there is no route to it here
const LOST_POLLS = 3; // this many unanswered lists in a row: the list on screen is old
const WARM_MS = 1500; // the other machines' pages start this long after the one on screen, so it has the line first
const PICTURE = 'hwc.portrait.'; // + machine id: its model's picture, as its own page last drew it (kept: a machine that is off has one)
const COMPACT = '(max-width: 900px), (max-height: 500px)'; // a phone, either way up: the bar is one row (look/shell.css says the same)

/** @param {string} id */
const kept = (id) => { try { return localStorage.getItem(PICTURE + id) ?? ''; } catch { return ''; } };
/** @param {string} id @param {string} picture */
const keep = (id, picture) => { try { localStorage.setItem(PICTURE + id, picture); } catch { /* shown for this visit only */ } };

/** What this address's own pages keep in the browser (not the shell's pictures), for a frame of theirs under another address. */
function carried() {
  try { return `hwc.carry:${JSON.stringify(Object.fromEntries(Object.entries(localStorage).filter(([k]) => !k.startsWith(PICTURE))))}`; } catch { return ''; }
}

/** Whether this browser (and what is between) opens the shell's address by its IPv6 spelling. The same small request goes to both
 * spellings at the same moment, so a slow machine or line slows both alike: no only when the plain one answers and the other is
 * refused or has no route. */
function opens() {
  const other = mapped(location.hostname);
  if (!other) return Promise.resolve(false);
  const cut = new AbortController();
  const ask = (/** @type {string} */ host, /** @type {AbortSignal=} */ signal) =>
    fetch(`${location.protocol}//${host}:${location.port || 80}/api/deploy`, { method: 'HEAD', mode: 'no-cors', cache: 'no-store', signal });
  const plain = ask(location.hostname);
  const spelled = ask(other, cut.signal).then(() => true, () => false);
  return plain.then(() => {
    const t = setTimeout(() => cut.abort(), ROUTE_MS);
    return spelled.finally(() => clearTimeout(t));
  }, () => true); // the plain one does not answer either: not the spelling's fault
}

/** One choice of a few, each a link to a place. @param {string} label @param {string} name */
function choices(label, name) {
  const root = el('nav', { class: `sh-set ${name}`, id: name, 'aria-label': label });
  const made = /** @type {Map<string, HTMLAnchorElement>} */ (new Map());
  /** @param {{ id: string, text: string, href: string | null, on: boolean, tone?: string, title?: string, picture?: string }[]} items @param {(id: string) => void} go */
  return {
    root,
    paint(items, go) {
      for (const [id, node] of made) if (!items.some((i) => i.id === id)) { node.remove(); made.delete(id); }
      for (const [at_, i] of items.entries()) {
        let a = made.get(i.id);
        if (!a) {
          a = el('a', {}, el('i', { 'aria-hidden': 'true' }), el('span', {}));
          a.addEventListener('click', (e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // a new tab
            e.preventDefault();
            if (root.hasAttribute('popover')) root.hidePopover();
            if (a?.hasAttribute('href')) go(i.id);
          });
          made.set(i.id, a);
        }
        if (root.children[at_] !== a) root.insertBefore(a, root.children[at_] ?? null); // the list's order, whenever a link was made
        /** @type {HTMLElement} */ (a.lastChild).textContent = i.text;
        if (i.picture !== undefined) { // its room is kept from the start, so no button moves when a picture comes; once there it stays
          let img = a.querySelector('img');
          if (!img) a.prepend(img = el('img', { class: 'sh-pic', alt: '' }));
          if (i.picture && img.getAttribute('src') !== i.picture) img.setAttribute('src', i.picture);
        }
        if (i.href) a.setAttribute('href', i.href); else a.removeAttribute('href');
        a.setAttribute('aria-current', i.on ? 'page' : 'false');
        a.dataset.tone = i.tone ?? '';
        a.title = i.title ?? '';
        a.dataset.id = i.id;
      }
    },
  };
}

/** @param {{ get: () => Promise<{ machines: import('./route.js').Machine[], computers?: { name: string }[] }>, root?: HTMLElement, poll?: number, post?: (url: string) => Promise<Response> }} o */
export function startShell({ get, root = document.body, poll = POLL_MS, post = (url) => fetch(url, { method: 'POST', signal: AbortSignal.timeout(STOP_MS) }) }) {
  const machinesNav = choices('Machine', 'sh-machines'), hubsNav = choices('Simulated or real', 'sh-hubs'), viewsNav = choices('View', 'sh-views');
  const state = el('span', { class: 'sh-state', role: 'status' }), driver = el('span', { class: 'sh-driver' });
  const stop = button('Stop', () => press(), { variant: 'danger', title: 'stop this machine now' });
  const unsure = el('span', { class: 'sh-unsure', role: 'alert' });
  // one row on a phone: the machine on screen and a page menu stand for the two long lists, which open over the page
  const pickPic = el('img', { class: 'sh-pic', alt: '' }), pickName = el('span', {});
  const pick = el('button', { type: 'button', class: 'sh-pick', popovertarget: 'sh-machines' }, pickPic, pickName);
  const more = el('button', { type: 'button', class: 'sh-more', popovertarget: 'sh-views', 'aria-label': 'Views' }, '⋯');
  const bar = el('header', { class: 'sh-bar' }, pick, machinesNav.root, hubsNav.root, viewsNav.root, more, el('div', { class: 'sh-end' }, unsure, state, driver, stop));
  const compact = window.matchMedia?.(COMPACT);
  const fold = () => { for (const nav of [machinesNav.root, viewsNav.root]) compact?.matches ? nav.setAttribute('popover', 'auto') : nav.removeAttribute('popover'); };
  compact?.addEventListener('change', fold);
  fold();
  const stage = el('main', { class: 'sh-stage' });
  const empty = el('p', { class: 'sh-empty' });
  const system = systemView((m, h) => { at = { m, hub: h, view: 'control' }; history.pushState(null, '', address(m, h, 'control')); paint(); });
  stage.append(empty, system.root);
  root.append(bar, stage);

  let spell = /** @type {boolean | null} */ (null); // frames go by the IPv6 spelling; null until asked, and no frame is made before
  /** @type {Map<string, { node: HTMLIFrameElement, said: Record<string, any>, url: string }>} */
  const frames = new Map();
  let machines = /** @type {import('./route.js').Machine[]} */ ([]);
  let computers = /** @type {{ name: string }[]} */ ([]);
  const pictureOf = (/** @type {string} */ id) => pictures.get(id) ?? kept(id);
  const pictures = /** @type {Map<string, string>} */ (new Map());
  const ask = new URLSearchParams(location.search);
  let at = { m: ask.get('m'), hub: ask.get('hub'), view: ask.get('view') }, key = '';
  let extra = passed(location.search); // for the first page only
  const current = () => frames.get(key);
  /** @param {{ node: HTMLIFrameElement } | undefined} f @param {Record<string, unknown>} message */
  const send = (f, message) => f?.node.contentWindow?.postMessage({ hwc: 'shell', ...message }, '*');

  let hub = /** @type {import('./route.js').Hub | null} */ (null), shownName = '', timer = /** @type {any} */ (0), warmed = false, unread = 0, stopSaid = '';
  // Stop goes two ways at once: straight to the hub (no socket, no page needed) and into the page (one built before /api/stop).
  // Only the hub's own yes counts; anything else is said.
  function press() {
    if (!hub || at.view === 'system') return; // no machine in front: nothing to stop
    send(current(), { type: 'stop' });
    const name = shownName;
    const say = (/** @type {string} */ text) => {
      stopSaid = text;
      paintEnd();
      clearTimeout(timer);
      if (text) timer = setTimeout(() => say(''), SAID_MS);
    };
    say('');
    post(new URL('/api/stop', hub.url).href).then((r) => { if (!r.ok) throw new Error(); },
    ).catch(() => say(`${name}: Stop not confirmed. Use the power switch`));
  }
  // what is wrong, by the Stop button: a Stop nobody confirmed, else a lost server, else why the page on screen has no machine behind it
  const wrong = () => {
    if (stopSaid) return stopSaid;
    if (unread >= LOST_POLLS) return 'The server does not answer';
    return hub?.up === false && current() && at.view !== 'system' ? `${shownName}: ${whyDown(hub)}` : '';
  };
  const paintEnd = () => {
    const alarm = wrong();
    if (unsure.textContent !== alarm) unsure.textContent = alarm; // (a live region: written on a change only)
    const said = current()?.said ?? {};
    const gone = hub?.up === false; // what its page last said is old
    state.textContent = gone ? '' : said.state ?? '';
    state.dataset.tone = said.tone ?? '';
    driver.textContent = !gone && said.driver ? `Driver: ${said.driver}` : '';
    stop.hidden = !hub || at.view === 'system'; // also on a hub that does not answer: the press says so, and the list may be wrong
  };

  /** The frame of a place, made once. @param {NonNullable<ReturnType<typeof resolve>>} place */
  function frameOf({ machine, hub: h, view }) {
    const id = `${machine.id}/${h.name}/${view}`;
    let f = frames.get(id);
    // a hub that does not run gets no frame (a browser's error page is not a view of the app); one that came back is loaded then
    if (f || h.up === false || spell === null) return f;
    const node = el('iframe', { class: 'off', title: `${machine.title} ${h.name} ${view}`, allow: 'clipboard-write; fullscreen' });
    f = { node, said: {}, url: frameUrl(h, view, extra, spell ? location.hostname : '') };
    if (f.url !== frameUrl(h, view, extra) && new URL(h.url).origin === location.origin) node.name = carried();
    extra = [];
    node.addEventListener('load', () => {
      send(f, { type: 'theme', theme: getTheme() });
      send(f, { type: 'show', on: key === id });
      if (key === id) node.focus();
    });
    node.src = f.url;
    frames.set(id, f);
    stage.append(node);
    return f;
  }

  /** The other machines' simulated pages, started out of sight: a switch to one shows its model at once. */
  function warm() {
    const at_ = at.view === 'system' ? null : resolve(machines, at);
    for (const m of machines) {
      if (m.id === at_?.machine.id) continue;
      const place = resolve(machines, { m: m.id, hub: m.hubs.find((h) => h.name === 'sim')?.name, view: 'control' });
      if (place && place.hub.name === 'sim' && place.hub.up !== false) frameOf(place);
    }
  }

  /** @param {NonNullable<ReturnType<typeof resolve>>} place */
  function show(place) {
    const { machine, view } = place;
    const next = `${machine.id}/${place.hub.name}/${view}`;
    const own = view === 'system'; // no page of the machine's
    const f = own ? undefined : frameOf(place);
    hub = place.hub;
    shownName = `${machine.title} ${place.hub.name.toUpperCase()}`;
    const moved = next !== key;
    if (moved) {
      send(current(), { type: 'show', on: false });
      key = next;
      stopSaid = '';
      send(f, { type: 'show', on: true });
    }
    for (const [k, o] of frames) o.node.classList.toggle('off', k !== key);
    if (moved && f) f.node.focus(); // after it shows: a hidden frame takes no focus
    else if (moved && document.activeElement?.tagName === 'IFRAME') /** @type {HTMLElement} */ (document.activeElement).blur(); // keys never stay with a hidden page
    system.root.hidden = !own;
    if (own) system.paint(machines, pictureOf, computers);
    empty.textContent = f || own || spell === null ? '' : `${shownName}: ${whyDown(place.hub) || 'not running'}`;
    empty.hidden = !!f || own || spell === null;
    document.title = shownName;
    document.documentElement.dataset.hub = place.hub.name;
    paintEnd();
    if (!warmed && f) {
      warmed = true;
      f.node.addEventListener('load', () => setTimeout(warm, WARM_MS), { once: true });
    } else if (own) warm(); // the overview shows every model: their pages draw them
  }

  /** BOTH, where the machine's Control page offers it: the same room in every view, so no tab moves; live where it can act. Why the
   * other one cannot be shown (older software, gone) is that page's to say.
   * @param {import('./route.js').Machine} m @param {string} name the hub @param {string} view */
  const compare = (m, name, view) => {
    const on = frames.get(`${m.id}/${name}/control`)?.said.both;
    if (on === undefined || m.hubs.length < 2) return [];
    const ready = view === 'control' && (on || m.hubs.filter((h) => h.up !== false).length > 1);
    return [{ id: 'both', text: 'BOTH', on: ready && on, tone: ready ? '' : 'off', href: ready ? address(m.id, name, view) : null,
      title: ready ? 'the other one beside this, view only' : view === 'control' ? 'only one is running' : 'on Control' }];
  };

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
    // System is the lab's view: no machine is marked in it
    machinesNav.paint(machines.map((m) => {
      const to = resolve(machines, { m: m.id, hub: hub.name, view });
      const up = m.hubs.some((h) => h.up !== false);
      return { id: m.id, text: m.title, on: view !== 'system' && m.id === machine.id, tone: up ? 'up' : 'off', title: up ? '' : `${m.title}: ${whyDown(m.hubs[0])}`, picture: pictureOf(m.id),
        href: to ? address(m.id, to.hub.name, to.view) : null };
    }), (id) => go({ m: id }));
    const src = view === 'system' ? '' : pictureOf(machine.id);
    if (pickPic.getAttribute('src') !== src) src ? pickPic.setAttribute('src', src) : pickPic.removeAttribute('src');
    pickName.textContent = view === 'system' ? 'Machines' : machine.title;
    hubsNav.paint(machine.hubs.slice().sort((a, b) => Number(b.name === 'sim') - Number(a.name === 'sim')).map((h) => ({
      id: h.name, text: h.name.toUpperCase(), on: h.name === hub.name, tone: h.up === false ? 'off' : h.name,
      title: h.up === false ? `${h.name.toUpperCase()}: ${whyDown(h)}`
        : h.power === 'fault' ? `${h.name.toUpperCase()}: motor power fault` : h.name === 'real' ? 'the real machine' : '', href: address(machine.id, h.name, view),
    })).concat(compare(machine, hub.name, view)),
    (id) => {
      if (id === 'both') return send(current(), { type: 'both', on: !current()?.said.both });
      send(current(), { type: 'both', on: false });
      go({ hub: id });
    });
    viewsNav.paint(VIEWS.filter(([v]) => v === 'system' || hub.views[v]).map(([v, text]) => ({ id: v, text, on: v === view, href: address(machine.id, hub.name, v) })),
      (id) => go({ view: id }));
    show(place);
  }

  window.addEventListener('message', (e) => {
    if (e.data?.hwc !== 'shell') return;
    const found = [...frames].find(([, o]) => o.node.contentWindow === e.source);
    if (!found) return;
    const [id, f] = found;
    if (e.data.type !== 'report') return;
    const { hwc: _h, type: _t, picture, ...said } = e.data;
    f.said = said;
    const machine = id.split('/')[0];
    if (typeof picture === 'string' && picture.startsWith('data:image/') && pictures.get(machine) !== picture) {
      pictures.set(machine, picture);
      keep(machine, picture);
      paint();
    }
    if (f !== current() && at.view !== 'system') return;
    paintEnd();
    paint();
  });
  window.addEventListener('popstate', () => {
    const q = new URLSearchParams(location.search);
    at = { m: q.get('m'), hub: q.get('hub'), view: q.get('view') };
    paint();
  });
  window.addEventListener('keydown', (e) => { // a key pressed with the bar focused; the frame's keys are its own
    if (e.key === 'Escape') press();
  });
  initTheme(() => frames.forEach((f) => send(f, { type: 'theme', theme: getTheme() })));

  const read = () => get().then((doc) => { unread = 0; machines = doc.machines; computers = doc.computers ?? []; paint(); },
    () => { unread++; paintEnd(); });
  opens().then((yes) => { spell = yes; paint(); });
  read();
  setInterval(() => { if (document.visibilityState === 'visible') read(); }, poll);
  return { paint, set: (/** @type {import('./route.js').Machine[]} */ list) => { machines = list; paint(); } };
}
