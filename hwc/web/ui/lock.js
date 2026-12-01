// The lock every control shares: a locked control is disabled and its title is the reason why; unlocked, its own title
// comes back. The state sits per node (a WeakMap), so a control's own title survives any number of locks and retitles.

/** @typedef {HTMLButtonElement | HTMLInputElement | HTMLSelectElement} Lockable */
/** @typedef {{ own: string, why: string | null }} LockState */
/** @type {WeakMap<Lockable, LockState>} */
const states = new WeakMap();

/** @param {Lockable} node @returns {LockState} */
function stateOf(node) {
  let s = states.get(node);
  if (!s) { s = { own: node.title, why: null }; states.set(node, s); }
  return s;
}

/** @param {Lockable} node @param {LockState} s */
function paint(node, s) {
  node.disabled = s.why != null;
  node.title = s.why ?? s.own;
}

// why: null or undefined = enabled, the own title back; a string = disabled, that string as the title
/** @param {Lockable} node @param {string | null | undefined} why */
export function lockNode(node, why) {
  const s = stateOf(node);
  s.why = why ?? null;
  paint(node, s);
}

// the title a node shows when it is not locked; a locked node keeps its reason
/** @param {Lockable} node @param {string} title */
export function retitleNode(node, title) {
  const s = stateOf(node);
  s.own = title;
  paint(node, s);
}
