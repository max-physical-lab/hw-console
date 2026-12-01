// The lock every control shares. A locked control is disabled; its title is the reason (a string) or, for lock(true), its
// own title. Unlocked, its own title comes back. With a hint (an element, e.g. a note's root) a string reason is also
// written into the hint, and the control is described by it (aria-describedby): the reason is seen and read out. Several
// controls may share one hint: its text is then the reasons of the controls still locked on it, each once, joined with
// ' · ' (a hint keeps its holders: control -> reason). A later lock or unlock of a control gives up only its own holding;
// the others keep theirs. The own title is read with getAttribute('title') at the control's first lock, and restored with
// setAttribute / removeAttribute (never the .title property). A control's own title changes only through retitleNode (the
// kit exports it as retitle): never write .title directly on a lockable control, the lock would not know. The state sits
// per node (a WeakMap), so a control's own title survives any number of locks and retitles.

/** @typedef {HTMLButtonElement | HTMLInputElement | HTMLSelectElement} Lockable */
/** @typedef {{ own: string | null, locked: boolean, why: string | null, hint: HTMLElement | null }} LockState */
/** @type {WeakMap<Lockable, LockState>} */
const states = new WeakMap();
/** each hint's holders: the controls locked on it, and the reason each shows there @type {WeakMap<HTMLElement, Map<Lockable, string>>} */
const holders = new WeakMap();
let hintIds = 0; // the ids given to hints that have none

/** @param {Lockable} node @returns {LockState} */
function stateOf(node) {
  let s = states.get(node);
  if (!s) { s = { own: node.getAttribute('title'), locked: false, why: null, hint: null }; states.set(node, s); }
  return s;
}

/** @param {Lockable} node @param {LockState} s */
function paint(node, s) {
  node.disabled = s.locked;
  const title = s.locked && s.why != null ? s.why : s.own;
  if (title == null) node.removeAttribute('title');
  else node.setAttribute('title', title);
}

/** the hint's text: the reasons of the controls still locked on it, each once, joined with ' · ' (empty when none) @param {HTMLElement} hint */
function writeHint(hint) {
  hint.textContent = [...new Set(holders.get(hint)?.values() ?? [])].join(' · ');
}

/** this control gives up its holding of its previous hint: the hint's text is rewritten from the rest @param {Lockable} node @param {LockState} s */
function release(node, s) {
  if (!s.hint) return;
  holders.get(s.hint)?.delete(node);
  writeHint(s.hint);
  node.removeAttribute('aria-describedby');
  s.hint = null;
}

// why: true = locked, the own title kept; a non-empty string = locked, that string as the title (and in the hint);
// false, null, undefined or '' = unlocked, the own title back. hint (optional): the element that shows the reason.
/** @param {Lockable} node @param {boolean | string | null | undefined} why @param {HTMLElement | null} [hint] */
export function lockNode(node, why, hint = null) {
  const s = stateOf(node);
  release(node, s);
  s.why = typeof why === 'string' && why !== '' ? why : null;
  s.locked = why === true || s.why != null;
  paint(node, s);
  if (s.why != null && hint) {
    if (!hint.id) hint.id = `lock-hint-${++hintIds}`;
    const holding = holders.get(hint) ?? new Map();
    holding.set(node, s.why);
    holders.set(hint, holding);
    writeHint(hint);
    node.setAttribute('aria-describedby', hint.id);
    s.hint = hint;
  }
}

// the title a node shows when it is not locked; a locked node keeps its reason
/** @param {Lockable} node @param {string} title */
export function retitleNode(node, title) {
  const s = stateOf(node);
  s.own = title;
  paint(node, s);
}
