// Build once per desk. Rebind controls on reconnect and show only host measurements.
import {el, slider} from '../../ui/index.js';

export function positionPanels(desk, send) {
  const add = (id, kind, title, width) => desk.add({id, kind, title, sizes:['m'], widths:{m:width}}).body;
  const now = add('now','panel','Now',235);
  const controls = add('targets','card','Position control',278);
  const tracking = add('tracking','panel','Drive tracking',345);
  const clock = el('output');
  const state = el('strong');
  const lag = el('span');
  now.append(el('div',{class:'reading'},state,lag),el('div',{class:'muted'},'MuJoCo · simulated position drives'));
  let inputs=[], rows=[], lastPower;
  const off = el('div',{class:'note warn',hidden:''},'Power is off. Press Power on to move the drives.');
  function onHello(h) {
    controls.replaceChildren(off);
    const table = el('table',{},el('thead',{},el('tr',{},...['Drive','Target','Actual','Unit'].map(t=>el('th',{},t)))));
    tracking.replaceChildren(table);
    rows = h.controls.map(c => {
      const target=el('td'), actual=el('td');
      table.append(el('tr',{},el('td',{},c.name),target,actual,el('td',{},c.unit)));
      return {target,actual,unit:c.unit,span:c.max-c.min};
    });
    inputs = h.controls.map(({name,min,max,unit}) => {
      const input=slider({label:name,min,max,unit,value:Math.max(min,Math.min(max,0)),
        step:unit==='mm' ? .01 : .001,precision:3,
        onInput:()=>send({type:'targets',q:Object.fromEntries(inputs.map((s,i)=>[h.controls[i].joint,s.get()]))})});
      controls.append(input.root);
      return input;
    });
    lastPower=null;
  }
  function onLink(up) {
    if (up) return;
    state.textContent='NO CONNECTION';
    off.hidden=true;
    inputs.forEach(input=>input.lock('No connection'));
    lastPower=null; // the next frame says again what holds the sliders
  }
  function onFrame(m) {
    clock.textContent='t '+m.t.toFixed(1)+' s';
    state.textContent=m.paused?'PAUSED':m.power==='on'?'RUNNING':'RELEASED';
    let worst=0;
    rows.forEach(({target,actual},i)=>{
      const diff=Math.abs(m.target[i]-m.actual[i]);
      if(diff/rows[i].span>Math.abs(m.target[worst]-m.actual[worst])/rows[worst].span) worst=i;
      target.textContent=m.target[i].toFixed(3);
      actual.textContent=m.actual[i].toFixed(3);
      if(!inputs[i].root.contains(document.activeElement)) inputs[i].set(m.target[i]);
      if(lastPower!==m.power) inputs[i].lock(m.power==='on'?null:'Power is off');
    });
    lastPower=m.power;
    off.hidden=m.power==='on';
    lag.textContent='Δ '+Math.abs(m.target[worst]-m.actual[worst]).toFixed(3)+' '+rows[worst].unit;
  }
  return {clock, onHello, onFrame, onLink};
}
