import {el, button} from '../../ui/index.js';

export function desk(title, defaults) {
  const menu = /** @type {HTMLDetailsElement} */ (document.getElementById('components'));
  const root = document.querySelector('.desk');
  const small = matchMedia('(max-width:660px)');
  let z = 1;
  const panels = new Map();
  const key = 'hwc.desk.' + title;
  let layout = {};
  try { layout = JSON.parse(localStorage.getItem(key)) || {}; } catch {}
  function save() {
    try { localStorage.setItem(key, JSON.stringify(layout)); } catch {}
  }
  function show(id, open) {
    const {win, check} = panels.get(id);
    if (small.matches && open)
      for (const other of panels.keys()) if (id !== other) show(other, false);
    win.hidden = !open;
    check.checked = open;
    layout[id].open = open;
    if (open) win.style.zIndex = String(++z);
    save();
  }
  function add(id, label, kind) {
    const state = layout[id] ??= {};
    const check = el('input', {type:'checkbox'});
    check.onchange = () => { show(id, check.checked); menu.open = false; };
    menu.append(el('label', {}, check, label));
    const body = el('div', {class:'body'});
    const close = button('×', () => show(id,false), {title:'Close ' + label});
    const fold = button('↕', () => {
      body.hidden = !body.hidden;
      fold.setAttribute('aria-expanded', String(!body.hidden));
    }, {title:'Collapse or expand ' + label});
    const head = el('div', {class:'head'}, el('div', {class:'lights'}, close, fold),
                    el('span', {class:'name'}, label));
    const grip = el('div',{class:'grip'});
    const win = el('section', {id, class:'win floating ' + kind, 'data-size':'m'}, head, body, grip);
    root.append(win);
    panels.set(id,{win,check});
    show(id, state.open ?? (small.matches ? id === 'targets' : defaults.includes(id)));
    function place() {
      if (!state.xy || small.matches) return;
      const [x,y] = state.xy;
      Object.assign(win.style, {left:Math.max(0,Math.min(x,innerWidth-win.offsetWidth))+'px',
        top:Math.max(0,Math.min(y,innerHeight-win.offsetHeight))+'px',bottom:'auto',right:'auto'});
    }
    win.onpointerdown = () => win.style.zIndex = String(++z);
    for (const handle of [head,grip]) {
      handle.onpointerdown = e => {
        if (/** @type {Element} */ (e.target).closest('button') || small.matches) return;
        handle.setPointerCapture(e.pointerId);
        const dx=e.clientX-win.offsetLeft, dy=e.clientY-win.offsetTop;
        handle.onpointermove = m => { state.xy=[m.clientX-dx,m.clientY-dy]; place(); };
        handle.onlostpointercapture = () => { handle.onpointermove=null; save(); };
      };
    }
    new ResizeObserver(place).observe(win);
    window.addEventListener('resize', place);
    return body;
  }
  menu.append(button('Reset layout', () => {localStorage.removeItem(key); location.reload();}));
  document.addEventListener('pointerdown', e => {if (!menu.contains(/** @type {Node} */ (e.target))) menu.open=false;});
  return add;
}
