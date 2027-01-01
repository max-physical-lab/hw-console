// The routine chosen on the shelf: what it is, Load into editor, Delete (two presses). This page plans, compiles, saves and deletes routines; it does not run
// anything: a routine is run from the Playground's Script card (hwc/web/control/scriptcard.js), which picks it from the same catalogue (one folder for both hubs).
// The runs a routine made are data, managed in the Recorded runs card (rundata.js), where each is labelled with its machine.
import { bindLock } from '../gate/bind.js';
import { arming, button, el, lockNode, num, put } from '../ui.js';
import { cmd } from '../proto/cmd.js';
import { when } from '../routinefacts.js';

const facts = (/** @type {import('../routinefacts.js').Routine} */ r) => `${num(r.duration_us / 1e6, 1)} s · saved ${when(r.created)}`;

/** @typedef {import('../routinefacts.js').Routine} Routine */
/** @param {{send: (msg: any, opts?: any) => unknown, gate: any, load: (doc: Routine) => void, say: any}} o @returns {{root: HTMLElement, show: (routine: Routine | null) => void}} */
export function makeDetail({ send, gate, load, say }) {
  const state = { routine: /** @type {Routine | null} */ (null) }; // the routine shown (its document: the shelf's)
  const arm = arming();
  const refuse = (/** @type {import('../plain.js').Refusal} */ r) => say.set(r.message, 'bad');
  const title = el('div', { class: 'big' }, '–'), info = el('div', { class: 'muted rinfo' });
  const editBtn = button('Load into editor', () => {
    if (state.routine?.recipe)
    load(state.routine);
  }, { variant: 'quiet', title: 'put its parameters in the editor (the routine itself never changes: a change is a new routine)' });
  const delBtn = bindLock(button('Delete', () => {
    const r = state.routine;
    if (!r)
      return;
    if (!arm.press(r.name)) {
      say.set('Press Delete again', 'warn');
      return;
    }
    cmd.run(send, 'routines', 'delete', { name: r.name }, refuse);
  }, { variant: 'quiet' }), gate, 'routines.delete');
  const root = el('section', { class: 'rdetail' }, title, info, el('div', { class: 'buttons' }, editBtn, delBtn));

  return {
    root,
    /** show `routine` (null: none) @param {Routine | null} routine */
    show(routine) {
      if (routine?.name !== state.routine?.name)
        arm.disarm();
      state.routine = routine;
      root.hidden = routine === null || !!routine.error;
      if (root.hidden)
        return;
      put(title, /** @type {Routine} */ (routine).name);
      put(info, facts(/** @type {Routine} */ (routine)));
      lockNode(editBtn, /** @type {Routine} */ (routine).recipe ? null : 'Can\'t be edited');
    },
  };
}
