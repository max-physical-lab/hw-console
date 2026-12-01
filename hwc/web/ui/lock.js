// The lock every control shares. A locked control is disabled and its title is the reason (a string); lock(true) disables it
// with its own title kept; false, null or undefined unlock it, and the own title comes back. The reason is checked: true,
// false, null, undefined or a non-empty string (seg's lock also takes a function of the id, see seg.js); anything else throws,
// naming the builder. A control's lock(why) takes exactly one argument: none, or two, throws. The own title is read with getAttribute('title')
// at the control's first lock, and restored with setAttribute / removeAttribute (never the .title property). A control's own
// title changes only through retitle (retitleNode, exported as retitle): never write .title directly on a lockable control, the
// lock would not know. The state sits per node (a WeakMap). The kit writes nothing else: no hint text and no aria-describedby,
// so a page's own attributes stay as they are.
//
// Interim a11y note (until a later design): the reason lives in `title` only. A disabled control is not reachable by keyboard,
// and a screen reader may skip its title, so a reason the user must see is a visible reason line: the consumer's job for now.
import { describe, fail } from './errors.js';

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
  if (title == null || title === '') node.removeAttribute('title');
  else node.setAttribute('title', title);
}

// a lock reason, or a throw naming who: true, false, null, undefined, or a non-empty string
/** @param {string} who @param {unknown} why */
export function checkReason(who, why) {
  if (why === true || why === false || why == null || (typeof why === 'string' && why !== '')) return why;
  throw fail(who, `reason must be true, false, null or a non-empty string, got ${describe(why)}`, "lock('Power is off')");
}

// the arguments of a builder's lock(why): exactly one argument (the reason), checked; none, or two, throws. fn: seg's lock also
// takes a function of the option id, returned as it is.
/** @param {string} who @param {unknown[]} args @param {boolean} [fn] @returns {any} */
export function lockArg(who, args, fn = false) {
  if (args.length !== 1) throw fail(who, `lock takes exactly one argument (the reason), got ${args.length}`, "lock('Power is off')");
  if (fn && typeof args[0] === 'function') return args[0];
  return checkReason(who, args[0]);
}

// the title argument of a builder's retitle(title): a string (empty allowed)
/** @param {string} who @param {unknown} title */
export function checkTitle(who, title) {
  if (typeof title !== 'string') throw fail(who, `title must be a string, got ${describe(title)}`, "retitle('Pick a run')");
}

// why: true = locked, the own title kept; a non-empty string = locked, that string as the title; false, null or undefined
// = unlocked, the own title back. who names the builder in a throw (its own lock(), e.g. slider("x").lock()).
/** @param {Lockable} node @param {boolean | string | null | undefined} why @param {string} [who] the builder, for a throw */
export function lockNode(node, why, who = 'lockNode()') {
  checkReason(who, why);
  const s = stateOf(node);
  s.why = typeof why === 'string' && why !== '' ? why : null;
  s.locked = why === true || s.why != null;
  paint(node, s);
}

// the title a node shows when it is not locked; a locked node keeps its reason. who names the builder in a throw.
/** @param {Lockable} node @param {string} title @param {string} [who] */
export function retitleNode(node, title, who = 'retitle()') {
  checkTitle(who, title);
  const s = stateOf(node);
  s.own = title;
  paint(node, s);
}
