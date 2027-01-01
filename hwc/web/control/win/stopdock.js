// Stop on a phone. The machine's Stop sits in a window of the sheet, which can be on the other half, scrolled away or under the
// keyboard; this is the same button again, fixed at the foot of the screen (look/phone.css .stopdock), with what an unanswered Stop
// says above it. It presses the original (the element marked data-stop), so there is one command path. No Stop on the desk: no dock.
import { stopCues } from '../stopcue.js';
import { button, el } from '../ui.js';

/** @param {ParentNode} desk @returns {{ root: HTMLElement, dispose: () => void } | null} */
export function stopDock(desk) {
  const stop = /** @type {HTMLButtonElement | null} */ (desk.querySelector('[data-stop]'));
  if (!stop)
    return null;
  const cue = el('div', { class: 'stopdock-cue', role: 'status' });
  const dock = el('div', { class: 'stopdock' }, cue,
    button(stop.textContent || 'Stop', () => stop.click(), { variant: 'danger', title: stop.title || null }));
  const say = (/** @type {string[]} */ texts) => { cue.textContent = texts.join(' · '); };
  const off = stopCues.on(say);
  say(stopCues.list());
  return { root: dock, dispose() { off(); dock.remove(); } };
}
