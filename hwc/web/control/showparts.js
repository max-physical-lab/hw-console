// The Show controls (the View menu's: viewmenu.js): one subsystem of the model alone, the others hidden or ghosted, or a part
// picked on the model (pick.js). Whether a pose can be reached is the host's to say (target.js, Go), never this module's.
import { checkbox, el, select } from './ui.js';

/** options: the machine's subsystems as [pattern, label]; ghost: the opacity of the rest when it is ghosted; onShow() follows a change of what is shown. */
/** @param {{ parts: ReturnType<typeof import('../shared/parts.js').organize> }} app @param {{ options: [string, string][], ghost: number, onShow?: () => void }} o */
export function showParts({ parts }, { options, ghost: opacity, onShow = () => {} }) {
  let pattern = '**', ghost = false;
  function applyView() {
    if (pattern === '**')
      parts.reset();
    else parts.isolate(pattern, ghost ? opacity : 0);
    onShow();
  }
  const show = select('show', [['**', 'everything'], ...options], pattern,
  (/** @type {unknown} */ p) => {
    pattern = String(p ?? '');
    dropPicked();
    applyView();
  }); // select's value: the option's own (a string here)
  const ghosted = checkbox('ghost the rest instead of hiding', false, (/** @type {boolean} */ g) => {
    ghost = g;
    applyView();
  });
  const menu = /** @type {HTMLSelectElement} */ (show.root.querySelector('select'));
  const dropPicked = () => {
    const o = /** @type {HTMLOptionElement | null} */ (menu.querySelector('option[data-picked]'));
    if (o && o.value !== pattern)
    o.remove();
  };
  return {
    controls: [show.root, ghosted.root],
    /** Show any pattern (a picked part): listed under `label` while it is shown. */
    /** @param {string} p @param {string} [label] */
    show(p, label = p) {
      menu.querySelector('option[data-picked]')?.remove();
      if (![...menu.options].some((o) => o.value === p)) {
        const o = el('option', { value: p, 'data-picked': '' }, label);
        menu.append(o);
      }
      menu.value = pattern = p;
      applyView();
    },
    shown: () => pattern,
  };
}
