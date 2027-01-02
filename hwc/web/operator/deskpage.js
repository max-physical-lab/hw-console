// An operator page on the shared desk: the shell (link, bar, drawn robot, camera) with the machine's own windows on control/win/desk.js,
// the Components menu and the phone sheet. A machine says its windows and builds their panels; nothing here knows what a window holds.
//   startDeskPage({ title, windows: {id: {column, group, squeeze?}}, shown?, panels, follow?, view?, floor?, onGround?,
//     ready?(page), ...operator options })
//   panels(desk, send, page) (adds its windows with desk.add) -> { onHello?(h), onFrame?(m), onLink?(up), clock? }   `page` is filled once the scene is up (page.ctx, page.cam)
import { viewCube } from './viewcube.js';
import { startOperator } from './shell.js';
import { frameIn } from './camera.js';
import { makeRegistry } from '../control/window/registry.js';
import { makePlan, phoneGroups } from '../control/plan.js';
import { makeDesk } from '../control/win/desk.js';
import { library, libraryMenu } from '../control/library.js';
import { PHONE, phoneShell } from '../control/win/phone.js';
import { uncovered } from '../control/win/uncovered.js';

export async function startDeskPage({ title, windows, shown = Object.keys(windows), panels, follow = false, view = null, floor = null,
  onHello = (..._a) => {}, onFrame = (..._a) => {}, onLink = (..._a) => {}, ready = (..._a) => {}, ...options }) {
  // a phone's bar from the first paint, not only once the scene is up and the sheet exists
  document.body.classList.toggle('phone', window.matchMedia(PHONE).matches);
  const status = document.getElementById('status');
  const error = (/** @type {unknown} */ e) => { if (status) { status.hidden = false; status.textContent = String(e); } };
  window.addEventListener('error', (e) => error(e.message));
  window.addEventListener('unhandledrejection', (e) => error(e.reason));
  const registry = makeRegistry(Object.fromEntries(Object.entries(windows).map(([id, { column, group, squeeze }], rank) =>
    [id, { library: { group, rank, default: shown.includes(id) }, layout: { column, size: 'm', squeeze } }])));
  const plan = makePlan(registry, null);
  let bar = null, lib;
  const key = `hwc.${title}`;
  const desk = library(makeDesk({ plan, registry, key: `${key}.layout`,
    obstacles: () => [bar?.root, document.querySelector('.viewcube')].filter(Boolean),
    band: () => [bar?.root, lib?.fab] }), { registry, key: `${key}.library` });
  const page = /** @type {any} */ ({});
  let link = null;
  const own = panels(desk, (/** @type {object} */ m) => link?.send(m) ?? false, page);
  lib = libraryMenu(desk, registry);
  const boot = /** @type {Record<string, any>} */ ({
    extend(/** @type {any} */ ctx) { if (floor) ctx.parts.style(floor, { color: '#292c33' }); if (view) ctx.v.setHome(view); return options.extend?.(ctx); }, // the page's own runs too
  });
  Object.assign(page, await startOperator({
    title, follow, status, view, ...options,
    onHello: (h, ctx) => { own.onHello?.(h); onHello(h, ctx); },
    onFrame: (m, ctx) => { own.onFrame?.(m); onFrame(m, ctx); },
    onLink: (up, ctx) => { own.onLink?.(up); onLink(up, ctx); },
    ...boot,
    async setup(ctx, b, channel, { cam, viewSection, followButton }) {
      link = channel;
      bar = b;
      if (own.clock) b.root.querySelector('h1').append(own.clock);
      b.section('', 'libsec').append(lib.phone); // a phone's way to Components (the corner button is hidden there)
      if (ctx.robot.kin.base.kind === 'fixed') followButton.hidden = true;
      b.opt(viewSection, 'Home', () => cam.home());
      b.opt(viewSection, 'Top', () => cam.look(-90, 89));
      b.opt(viewSection, 'Front', () => cam.look(-90, 0));
      b.opt(viewSection, 'Side', () => cam.look(0, 0));
    },
  }));
  if (status) {
    status.hidden = true;
    new MutationObserver(() => { status.hidden = status.textContent === 'connected'; }).observe(status, { childList: true });
  }
  viewCube(page.ctx.v, page.cam);
  desk.ready();
  let refit = (/** @type {boolean} */ _smooth = false) => {};
  const root = /** @type {HTMLElement} */ (document.querySelector('.desk'));
  const phone = phoneShell({ desk: root, bar: page.bar.root, onCover: () => refit(), groups: phoneGroups(plan), key: `${key}.phone` });
  const free = uncovered({ desk: root, band: () => [page.bar.root, lib.fab], onChange: () => refit(true) });
  refit = frameIn(page.ctx.v, () => phone.cover() ?? free.cover());
  ready(page);
  return page;
}
