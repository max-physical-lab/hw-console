import {viewCube} from '../viewcube.js';
import {startOperator} from '../shell.js';
import {positionPanels} from './panels.js';
import {desk} from './desk.js';

export async function startPositionOperator() {
  const status = document.getElementById('status');
  function error(e) {status.hidden=false; status.textContent=String(e);}
  window.addEventListener('error', e => error(e.message));
  window.addEventListener('unhandledrejection', e => error(e.reason));
  const config = await (await fetch('/operator.json')).json();
  document.title = '[SIM] ' + config.title;
  const add = desk(config.title,config.panels ?? ['targets','tracking','now']);
  let link;
  const {clock, onHello, onFrame} = positionPanels(add, message => link.send(message));
  const options = {
    title:config.title, follow:false, status, onHello, onFrame,
    extend({v,parts}) {if(config.floor) parts.style(config.floor,{color:"#292c33"});if(config.view) v.setHome(config.view);},
    async setup(ctx,bar,channel,{cam,viewSection:view,followButton:follow}) {
      link=channel;
      bar.root.querySelector('h1').append(clock);
      if (ctx.robot.kin.base.kind==='fixed') follow.hidden=true;
      bar.opt(view,'Home',()=>cam.home());
      bar.opt(view,'Top',()=>cam.look(-90,89));
      bar.opt(view,'Front',()=>cam.look(-90,0));
      bar.opt(view,'Side',()=>cam.look(0,0));
    },
    onMessage(m) {if(m.type==='error') error(m.message);}
  };
  const page = await startOperator(options);
  status.hidden=true;
  new MutationObserver(()=>status.hidden=status.textContent==='connected').observe(status,{childList:true});
  viewCube(page.ctx.v,page.cam);
  return page;
}
