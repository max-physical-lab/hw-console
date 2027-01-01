// The position page: a machine's position drives in the simulator, on the shared desk (control/win/desk.js) with the
// shared Components menu and phone sheet.
import {viewCube} from '../viewcube.js';
import {startOperator} from '../shell.js';
import {frameIn} from '../camera.js';
import {makeRegistry} from '../../control/window/registry.js';
import {makePlan, phoneGroups} from '../../control/plan.js';
import {makeDesk} from '../../control/win/desk.js';
import {library, libraryMenu} from '../../control/library.js';
import {phoneShell} from '../../control/win/phone.js';
import {uncovered} from '../../control/win/uncovered.js';
import {positionPanels} from './panels.js';

// column, menu group; a squeezed window's body scrolls
const WINDOWS = {
  now: {column: 'left', group: 'Monitor'},
  targets: {column: 'left', group: 'Control', squeeze: 160},
  tracking: {column: 'right', group: 'Monitor', squeeze: 160},
};

export async function startPositionOperator() {
  const status = document.getElementById('status');
  function error(e) {status.hidden=false; status.textContent=String(e);}
  window.addEventListener('error', e => error(e.message));
  window.addEventListener('unhandledrejection', e => error(e.reason));
  const config = await (await fetch('/operator.json')).json();
  document.title = '[SIM] ' + config.title;
  const shown = config.panels ?? Object.keys(WINDOWS);
  const registry = makeRegistry(Object.fromEntries(Object.entries(WINDOWS).map(([id, {column, group, squeeze}], rank) =>
    [id, {library: {group, rank, default: shown.includes(id)}, layout: {column, size: 'm', squeeze}}])));
  const plan = makePlan(registry, null);
  let page, lib;
  const desk = library(makeDesk({plan, registry, key: 'hwc.layout.' + config.title,
    obstacles: () => [page?.bar.root, document.querySelector('.viewcube')].filter(Boolean),
    band: () => [page?.bar.root, lib?.fab]}), {registry, key: 'hwc.library.' + config.title});
  let link;
  const {clock, onHello, onFrame, onLink} = positionPanels(desk, message => link.send(message));
  lib = libraryMenu(desk, registry);
  const options = {
    title:config.title, follow:false, status, onHello, onFrame, onLink,
    extend({v,parts}) {if(config.floor) parts.style(config.floor,{color:"#292c33"});if(config.view) v.setHome(config.view);},
    async setup(ctx,bar,channel,{cam,viewSection:view,followButton:follow}) {
      link=channel;
      bar.root.querySelector('h1').append(clock);
      bar.section('', 'libsec').append(lib.phone); // a phone's way to Components (the corner button is hidden there)
      if (ctx.robot.kin.base.kind==='fixed') follow.hidden=true;
      bar.opt(view,'Home',()=>cam.home());
      bar.opt(view,'Top',()=>cam.look(-90,89));
      bar.opt(view,'Front',()=>cam.look(-90,0));
      bar.opt(view,'Side',()=>cam.look(0,0));
    },
    onMessage(m) {if(m.type==='error') error(m.message);}
  };
  page = await startOperator(options);
  status.hidden=true;
  new MutationObserver(()=>status.hidden=status.textContent==='connected').observe(status,{childList:true});
  viewCube(page.ctx.v,page.cam);
  desk.ready();
  let refit = (/** @type {boolean} */ _smooth = false) => {};
  const root = /** @type {HTMLElement} */ (document.querySelector('.desk'));
  const phone = phoneShell({desk: root, bar: page.bar.root, onCover: () => refit(),
    groups: phoneGroups(plan), key: 'hwc.phone.' + config.title});
  const free = uncovered({desk: root, band: () => [page.bar.root, lib.fab], onChange: () => refit(true)});
  refit = frameIn(page.ctx.v, () => phone.cover() ?? free.cover());
  return page;
}
