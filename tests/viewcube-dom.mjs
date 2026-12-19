import { Window } from 'happy-dom';
export function install() {
  const win = new Window({ url: 'http://localhost/' });
  for (const key of ['window', 'document', 'Node', 'Element', 'HTMLElement', 'Event', 'CustomEvent',
    'KeyboardEvent', 'MouseEvent', 'PointerEvent', 'SVGElement', 'MutationObserver']) {
    globalThis[key] = key === 'window' ? win : win[key];
  }
  globalThis.getComputedStyle = win.getComputedStyle.bind(win);
  return win;
}
