// Both machines on one screen (hwc/look/juxtapose.css). The page's own machine stays as the page draws it and is the only one its
// controls move; the other hub's is a second body beside it, read over a line that cannot send (line.js). One control: how far apart,
// in machine widths (0: in one place). Off it costs nothing: no line, no geometry, no timer. A page wires:
//   const both = juxtapose(app);   both.toggle (a View line), both.hello(h) and both.frame(f) for its own machine's messages.
import { policy } from '../policy.js';
import { hubTarget } from '../hubtarget.js';
import { arrivedAt } from '../link.js';
import { stateOf } from '../gate/powerstate.js';
import { getJson } from '../../shared/fetch.js';
import { setVar } from '../style.js';
import { slider } from '../../ui/index.js';
import { el, put, toggle } from '../ui.js';
import { secondBody } from './body.js';
import { offsets, moment, stream } from './clock.js';
import { readLine } from './line.js';

const KEY = 'hwc.juxtapose';
const DEFAULT = 1.2, MAX = 1.5; // machine widths
const OLD_MS = 1000; // no frame this long (and not paused): what is drawn is old

const stored = () => {
  try { return JSON.parse(globalThis.localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { return {}; }
};

/** @param {any} app the page's app: {v, parts, drawn} (shared/boot.js)
 * @param {{ here?: Pick<typeof hubTarget, 'port' | 'origin'>, hubs?: () => Promise<any>, open?: (url: string) => WebSocket, now?: () => number, came?: (f: object) => number | undefined, changed?: () => void }} [o] */
export function juxtapose(app, { here = hubTarget, hubs = () => getJson(`${here.origin()}/api/hubs`, { signal: AbortSignal.timeout(policy.hub.settle) }),
  open, now = () => performance.now(), came = arrivedAt, changed = () => {} } = {}) {
  const { v } = app;
  const saved = stored();
  let myName = '', on = false, restore = !!saved.on, distance = Number.isFinite(saved.d) ? Math.min(MAX, Math.max(0, saved.d)) : DEFAULT;
  const keep = () => {
    try { globalThis.localStorage.setItem(KEY, JSON.stringify({ on, d: distance })); } catch { /* private window: this page only */ }
  };
  const ownOffset = offsets(), theirs = stream();
  let mine = /** @type {any} */ (null), ownFrame = /** @type {any} */ (null), ownAt = /** @type {{ w: number, at: number } | null} */ (null);
  let line = /** @type {ReturnType<typeof readLine> | null} */ (null), there = /** @type {any} */ (null), port = /** @type {number | null} */ (null);
  let body = /** @type {ReturnType<typeof secondBody> | null} */ (null), state = 'asking', why = '', name = '', drawn = '', gapNow = /** @type {any} */ (null);
  let timer = /** @type {any} */ (0), asking = false, asked = 0, epoch = 0, there2 = false; // there2: the second machine is on screen
  let side = /** @type {any} */ (null), under = /** @type {any[]} */ ([]), width = 1, held = 0, back = 1, across = 0; // where it stands, what the camera was moved by

  // ---- what is on screen ----
  const note = el('div', { class: 'jux-note' }), status = el('div', { class: 'jux-status' });
  const range = slider({ label: 'Distance', min: 0, max: MAX, step: 0.01, value: distance, readout: 'output', unit: '×',
    format: (x) => x.toFixed(2), onInput: (x) => { distance = x; stand(); }, onChange: keep });
  const strip = el('section', { class: 'sys jux', 'aria-label': 'two machines', hidden: '' }, note, range.root, status);
  const tags = [el('div', { class: 'jux-tag', hidden: '' }), el('div', { class: 'jux-tag other', hidden: '' })];
  const button = toggle({ label: 'Both machines', shape: 'pill', title: 'show the other machine beside this one (view only)', onChange: (x) => set(x) });
  document.body.append(strip, ...tags);

  // the model's true width that way (a box around a round model seen cornerwise is much wider than it); every 7th vertex is enough
  function extent(/** @type {any} */ root, /** @type {any} */ axis) {
    let lo = Infinity, hi = -Infinity;
    root.traverse((/** @type {any} */ m) => {
      const p = m.geometry?.attributes.position;
      for (let i = 0; p && i < p.count; i += 7) {
        const s = point.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld).dot(axis);
        lo = Math.min(lo, s);
        hi = Math.max(hi, s);
      }
    });
    return hi - lo;
  }

  // ---- the camera widens to hold both, and returns ----
  // how much a width fills what the view has of the screen (v.free: operator/camera.js frameIn)
  const screen = () => v.camera.projectionMatrix.elements[0] / (v.free ?? 1);
  function frameCamera(/** @type {number} */ d) {
    // how much farther back than for one machine: enough for both across this screen (a phone's is narrow), at least a little
    across = screen();
    const reach = d ? Math.max(1 + 0.3 * d, (1 + d) * width * 0.6 * across / v.homeView[2]) : 1;
    const move = side.clone().multiplyScalar((d - held) * width / 2), arm = v.camera.position.clone().sub(v.target);
    v.target.add(move);
    v.camera.position.copy(v.target).addScaledVector(arm, reach / back);
    v.camera.lookAt(v.target);
    held = d;
    back = reach;
  }
  function stand() {
    if (!on) return;
    frameCamera(there2 ? distance : 0);
    body?.stand(side.clone().multiplyScalar(distance * width), distance);
    v.render();
  }

  // ---- which is which, and how old ----
  function words() {
    const me = myName || (mine?.kind ?? 'this machine').toUpperCase(), it = name || 'the other machine';
    const power = stateOf(theirs.newest());
    const apart = gapNow ? (body?.marked() ? `apart by up to ${gapNow.mm.toFixed(1)} mm, ${gapNow.deg.toFixed(2)}°` : 'same pose') : '';
    const live = [theirs.newest()?.paused ? 'paused' : 'live', power === 'fault' ? 'FAULT' : power === 'off' ? 'power off' : '', apart].filter(Boolean).join(' · ');
    const text = { asking: 'looking for it…', none: 'not running', connecting: 'connecting…', refused: why, live,
      old: `old picture, no position for ${Math.round((now() - theirs.heard()) / 1000)} s`, lost: 'connection lost, picture is old' }[state] ?? '';
    put(note, `Controls move ${me} only. ${it} is view only.`);
    put(status, `${it}: ${text}`);
    strip.dataset.state = power === 'fault' && state === 'live' ? 'fault' : state;
    put(tags[0], `${me} · you control`);
    put(tags[1], `${it} · ${state === 'live' ? 'view only' : 'OLD'}`);
  }

  // ---- drawing: both at one moment ----
  function draw() {
    if (!body) return;
    const offset = theirs.offset(), f = offset === null ? null : theirs.at(moment(ownAt, ownOffset.min(), offset, now()));
    const show = !!f && state !== 'refused' && !document.body.dataset.replaying; // a recording playing: only it is on the page
    if (show !== there2) { there2 = show; stand(); }
    const key = show ? JSON.stringify([f.q, f.base, ownFrame?.q, ownFrame?.base, state], (_k, x) => (typeof x === 'number' ? Math.round(x * 1e3) / 1e3 : x)) : '';
    if (key !== drawn) { // nothing moved: no render is spent
      drawn = key;
      body.show(show);
      if (show) {
        body.stale(state !== 'live');
        gapNow = body.place(f, ownFrame);
        if (state !== 'live') gapNow = null;
      }
      v.render();
    }
    words();
  }

  // ---- the other hub ----
  function drop() {
    line?.close();
    line = null;
    there = gapNow = null;
    port = null;
    theirs.clear();
    state = 'asking';
    epoch++;
    draw();
  }
  function connect(/** @type {number} */ at) {
    port = at;
    state = 'connecting';
    line = readLine(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.hostname}:${at}/ws`, {
      open,
      onHello: (h) => {
        theirs.clear();
        there = h;
        why = h.proto !== mine.proto ? 'another protocol version, not shown'
          : h.robot !== mine.robot || h.robot_hash !== mine.robot_hash ? 'another geometry build, not shown' : '';
        state = why ? 'refused' : 'connecting';
        draw();
      },
      onFrame: (f) => {
        if (!there || state === 'refused') return;
        if (typeof f.w !== 'number' || f.q?.length !== mine.joints.length || !f.q.every(Number.isFinite)) // no position: what is drawn is old
          state = theirs.newest() ? 'old' : 'connecting';
        else {
          theirs.push(f, now());
          state = 'live';
        }
        draw();
      },
      onDown: () => { there = null; state = 'lost'; draw(); },
    });
    draw();
  }
  async function find() {
    if (!on || line || !mine || asking) return;
    const mineEpoch = epoch;
    asking = true;
    asked = now();
    const rows = await hubs().then((d) => d?.hubs ?? [], () => []);
    asking = false;
    if (mineEpoch !== epoch || !on) return;
    const other = rows.find((/** @type {any} */ h) => h.port !== here.port());
    name = other?.name.toUpperCase() ?? '';
    myName = rows.find((/** @type {any} */ h) => h.port === here.port())?.name.toUpperCase() ?? '';
    if (other?.up) connect(other.port);
    else { state = 'none'; words(); }
  }
  function tick() {
    if (state === 'live' && now() - theirs.heard() > OLD_MS && !theirs.newest()?.paused) state = 'old';
    if (!line && now() - asked >= policy.hub.poll) find(); // nobody answered, or the page moved while it asked
    if (there2 && across !== screen()) stand(); // the screen changed (turned, refitted)
    draw();
  }

  // ---- on / off ----
  function set(/** @type {boolean} */ want) {
    if (want === on) return;
    on = want;
    button.set(on);
    keep();
    strip.hidden = !on;
    changed(); // the strip covers a part of the view, or no more
    // Home (operator/camera.js) goes to the view that holds what is on screen
    v.framed = on ? (/** @type {any} */ at, /** @type {number} */ dist) => [at.clone().addScaledVector(side, held * width / 2), dist * back] : null;
    if (!on) {
      policy.clear(timer);
      drop();
      body?.remove();
      body = null;
      drawn = '';
      there2 = false;
      frameCamera(0);
      for (const t of tags) t.hidden = true;
      v.render();
      return;
    }
    const box = new v.THREE.Box3().setFromObject(app.parts.root), size = box.getSize(new v.THREE.Vector3());
    const az = v.homeView[0] * Math.PI / 180; // to the right of the view as first seen, fixed in the world
    side = new v.THREE.Vector3(-Math.sin(az), Math.cos(az), 0);
    width = Math.abs(size.x * side.x) + Math.abs(size.y * side.y);
    under = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new v.THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z));
    body = secondBody(app);
    stand();
    find();
    timer = policy.every(tick, policy.juxtapose.tick);
  }
  v.stage.watchTheme(() => { body?.repaint(); v.render(); });

  // ---- the names stay with their machines, under them on screen ----
  const point = new v.THREE.Vector3();
  v.addPass(() => {
    if (!on || !body) return;
    v.camera.updateMatrixWorld();
    const at = [0, 1].map((i) => {
      const xy = under.map((c) => {
        point.copy(c).addScaledVector(side, i * distance * width).project(v.camera);
        return [(point.x + 1) / 2 * window.innerWidth, (1 - point.y) / 2 * window.innerHeight];
      });
      return [xy.reduce((s, p) => s + p[0], 0) / 8, Math.max(...xy.map((p) => p[1]))];
    });
    const within = (/** @type {number} */ x, /** @type {number} */ most) => Math.min(Math.max(x, 0), most);
    const apart = Math.max(0, 170 - Math.abs(at[1][0] - at[0][0])) / 2; // close together: the names part, not the machines
    tags.forEach((t, i) => {
      t.hidden = i === 1 && !drawn;
      setVar(t, '--x', `${within(at[i][0] + (i ? apart : -apart) - 85, window.innerWidth - 170) + 85}px`);
      setVar(t, '--y', `${within(at[i][1], window.innerHeight - 40)}px`);
    });
  });

  return {
    toggle: el('div', { class: 'vline' }, el('b', {}, 'Compare'), button.root),
    strip, // lies over the view: a page gives it to its desk's band()
    set,
    /** the page's own machine: its hello (the line may have moved to another hub, or the session be new) */
    hello(/** @type {any} */ h) {
      mine = h;
      ownOffset.clear();
      ownAt = ownFrame = null;
      if (port !== null && (port === here.port() || (there && there.robot_hash !== h.robot_hash))) drop();
      if (restore) { restore = false; set(true); } else find();
      if (on) words();
    },
    /** a frame of the page's own machine, as it is handed on to be drawn */
    frame(/** @type {any} */ f) {
      if (!on) return;
      const at = now(), when = came(f);
      if (when !== undefined) ownOffset.add(f.w, when);
      ownAt = { w: f.w, at };
      ownFrame = f;
      draw();
    },
    /** what it holds (tests) */
    peek: () => ({ on, distance, state, line: !!line, offset: body?.group.position.toArray() }),
  };
}
