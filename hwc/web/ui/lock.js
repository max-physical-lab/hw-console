// The lock every control shares. A locked control is disabled and its title is the reason (a string); lock(true) disables it
// with its own title kept; false, null, undefined or '' unlock it, and the own title comes back. The own title is read with
// getAttribute('title') at the control's first lock, and restored with setAttribute / removeAttribute (never the .title
// property). A control's own title changes only through retitleNode (the kit exports it as retitle): never write .title
// directly on a lockable control, the lock would not know. The state sits per node (a WeakMap). The kit writes nothing else:
// no hint text and no aria-describedby, so a page's own attributes stay as they are.

/** @typedef {HTMLButtonElement | HTMLInputElement | HTMLSelectElement} Lockable */
/** @typedef {{ own: string | null, locked: boolean, why: string | null }} LockState */
/** @type {WeakMap<Lockable, LockState>} */
const states = new WeakMap();

/** @param {Lockable} node @returns {LockState} */
function stateOf(node) {
  let s = states.get(node);
  if (!s) { s = { own: node.getAttribute('title'), locked: false, why: null }; states.set(node, s); }
  return s;
}

/** @param {Lockable} node @param {LockState} s */
function paint(node, s) {
  node.disabled = s.locked;
  const title = s.locked && s.why != null ? s.why : s.own;
  if (title == null) node.removeAttribute('title');
  else node.setAttribute('title', title);
}

// why: true = locked, the own title kept; a non-empty string = locked, that string as the title; false, null, undefined or ''
// = unlocked, the own title back.
/** @param {Lockable} node @param {boolean | string | null | undefined} why */
export function lockNode(node, why) {
  const s = stateOf(node);
  s.why = typeof why === 'string' && why !== '' ? why : null;
  s.locked = why === true || s.why != null;
  paint(node, s);
}

// the title a node shows when it is not locked; a locked node keeps its reason
/** @param {Lockable} node @param {string} title */
export function retitleNode(node, title) {
  const s = stateOf(node);
  s.own = title;
  paint(node, s);
}
