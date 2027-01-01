// The Camera panel (dark, the desk's), titled with the camera's model. On a real machine it is what the camera really sees (the
// hub's stream, livecam.js); on the sim and the emulator, which have no camera, what the camera under the cover would see (the
// model's view, eyeview.js). The host Balance detection is not drawn: no frame carries it (#188), so the panel has no per-frame
// update.
import { eyeView } from '../eyeview.js';
import { liveCam } from './livecam.js';
import { el } from '../ui.js';

// model: the camera's name; size: [w, h] of its frames. kind: hello.kind (sim | emu | real); hello(kind): a line moved to another machine (hubswitch.js) shows that machine's picture. Each
// picture is made once, on the first machine of its kind (a model view adds a render pass; the stream a slot only while shown)
/** @param {ReturnType<typeof import('../win/desk.js').makeDesk>} desk @param {Parameters<typeof eyeView>[0]} app @param {string} kind
 *  @param {{ model: string, size: [number, number] }} camera */
export function cameraPanel(desk, app, kind, { model, size }) {
  /** @typedef {{ show: (on: boolean) => void, overlay?: (est: import('./livecam.js').Estimate | null | undefined) => void }} View */
  const made = /** @type {Map<boolean, { view: View, node: HTMLElement }>} */ (new Map()); // real? -> {view, node}
  const pictureOf = (/** @type {string} */ k) => {
    const real = k === 'real';
    if (!made.has(real)) {
      const view = real ? liveCam({ size }) : eyeView(app);
      made.set(real, { view, node: real ? /** @type {ReturnType<typeof liveCam>} */ (view).node : /** @type {ReturnType<typeof eyeView>} */ (view).canvas });
    }
    return /** @type {{ view: View, node: HTMLElement }} */ (made.get(real));
  };
  let cur = pictureOf(kind);
  // drawn (or the stream held) only while it can be seen: open, and on screen (a phone's sheet scrolled past it, another
  // tab of it, hidden: a second render of the scene saved on every frame the model moves; a stream slot freed)
  // `seen` starts false: desk.add() sizes the panel at once, before the observer has said it is on screen
  let open = true, seen = false;
  const draw = () => cur.view.show(open && seen && !document.hidden); // a hidden browser tab holds no stream slot
  desk.add({ id: 'camera', kind: 'panel', title: 'Camera', sizes: ['s', 'm', 'l'], widths: { s: 220, m: 300, l: 440 },
    end: [el('span', { class: 'muted', 'data-min': 'm' }, `${model} `)],
    body: [cur.node], sized: (/** @type {string} */ s) => {
      open = s !== 'c';
      draw();
    } }).root.classList.add('cam');
  const watch = new IntersectionObserver(([e]) => {
    seen = e.isIntersecting;
    draw();
  });
  watch.observe(cur.node);
  document.addEventListener('visibilitychange', draw);
  return {
    hello(/** @type {string} */ k) {
      const next = pictureOf(k);
      if (next === cur)
        return;
      cur.view.show(false); // the old picture's stream slot is freed now
      watch.unobserve(cur.node);
      cur.node.replaceWith(next.node);
      cur = next;
      seen = false; // until the observer says the new picture is on screen
      watch.observe(cur.node);
    },
    overlay(/** @type {import('./livecam.js').Estimate | null | undefined} */ est) {
      cur.view.overlay?.(est);
    },
  };
}
