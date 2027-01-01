// The lock every control shares. A locked control's title is the reason (a string); lock(true) locks it with its own title kept;
// false, null or undefined unlock it, and the own title comes back. The reason is checked: true, false, null, undefined or a
// non-empty string (seg's lock also takes a function of the id, see seg.js); anything else throws, naming the builder. A control's
// lock(why) takes exactly one argument: none, or two, throws. The own title is read with getAttribute('title') at the control's first
// lock, and restored with setAttribute / removeAttribute (never the .title property). A control's own title changes only through
// retitle (retitleNode, exported as retitle): never write .title directly on a lockable control, the lock would not know. The state
// sits per node (a WeakMap).
//
// A lock blocks user input only: set(id) or a value written from code still paints a locked control (seg.js, slider.js), and fires
// no onChange.
//
// Two ways to lock, split by control (the a11y decision):
// - a button (.btn, .opt, a seg option, a toggle) is aria-disabled="true", not disabled: it stays focusable, its click is swallowed
//   (clickGuard: the one guard of button(), seg options and toggles, so a keyboard press does nothing but say the reason, why.js).
//   Its reason is aria-describedby, naming a node in one hidden container (<div class="sr-only" data-kit="reasons">, made lazily at the
//   first reason on document.body, or on the root element before there is a body; with neither, the reason waits for one). The reason
//   is outside the control, so the control's text is its label and put() or textContent never removes the reason. The page's own
//   aria-describedby ids stay first in the list: every paint re-reads them from the attribute, so a value the page sets while locked
//   is kept on unlock. Unlock removes the control's node.
//   Reason nodes are held in a registry (one entry per node, its control held through a WeakRef). Retention is bounded by the alive
//   locked controls: a sweep (run when a new reason node finds more entries than the threshold: 64, then twice what survived the last
//   sweep) drops the nodes whose owner is unreachable (WeakRef deref() undefined). A control removed from the page while it is alive
//   keeps its node, so put back, it still resolves its describedby. A page that discards its locked controls (drops every reference)
//   drops their nodes at a sweep; unlock releases a control's node at once. No observers: the module reads no window, defaultView or
//   MutationObserver.
// - an input, select or checkbox is native disabled (the browser's own locked state, out of the tab order). Its reason is its
//   title only: a disabled control is not reachable by keyboard, so a reason the user must read is a visible line (the page's job).
import { el } from './dom.js';
import { describe, fail } from './errors.js';
import { sayWhy } from './why.js';

/** @typedef {HTMLButtonElement | HTMLInputElement | HTMLSelectElement} Lockable */
/** @typedef {{ ref: WeakRef<Lockable>, hint: HTMLElement }} Entry */
/** @typedef {{ own: string | null, locked: boolean, why: string | null, reasonId: string | null, hint: HTMLElement | null, entry: Entry | null }} LockState */
/** @type {WeakMap<Lockable, LockState>} */
const states = new WeakMap();
/** every reason node held and not released: the registry the sweep walks (one entry per node) @type {Set<Entry>} */
const entries = new Set();
const SWEEP_MIN = 64;
let threshold = SWEEP_MIN; // a new reason node past this many entries runs a sweep first
let sweeps = 0; // sweeps run, for lockStats
let hintSeq = 0; // the ids of the reason nodes
/** @type {HTMLElement | null} */
let box = null; // the hidden container of the reason nodes (the global document: one page, one document)

/** the container, made lazily; a box still in the page is kept, a box the body took out is replaced. Null with neither a body nor a root. */
function reasonBox() {
  if (box?.isConnected) return box;
  const host = document.body ?? document.documentElement;
  if (!host) return null;
  box = el('div', { class: 'sr-only', 'aria-hidden': 'true', 'data-kit': 'reasons' });
  host.append(box);
  return box;
}

/** drops a control's reason node and its registry entry: the control makes a new node at its next reason (its id changes) */
/** @param {LockState} s */
function release(s) {
  s.hint?.remove();
  if (s.entry) entries.delete(s.entry);
  s.hint = null;
  s.entry = null;
}

/** the sweep: a node goes when its owner is unreachable (WeakRef gives nothing). A detached control keeps its node. The next threshold
 *  is twice the survivors, at least 64. */
function sweep() {
  sweeps++;
  for (const e of entries) {
    if (e.ref.deref() === undefined) { e.hint.remove(); entries.delete(e); }
  }
  threshold = Math.max(SWEEP_MIN, 2 * entries.size);
}

/** @param {Lockable} node @returns {LockState} */
function stateOf(node) {
  let s = states.get(node);
  if (!s) {
    s = { own: node.getAttribute('title'), locked: false, why: null, reasonId: null, hint: null, entry: null };
    states.set(node, s);
  }
  return s;
}

/** the page's own aria-describedby ids: the attribute as it is now, without any reason id this control wrote into it */
/** @param {Lockable} node @param {LockState} s */
function pageDescribedby(node, s) {
  return (node.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((t) => t !== '' && t !== s.reasonId).join(' ');
}

/** @param {Lockable} node @param {LockState} s */
function paint(node, s) {
  const title = s.locked && s.why != null ? s.why : s.own;
  if (title == null || title === '') node.removeAttribute('title');
  else node.setAttribute('title', title);
  if (node.tagName !== 'BUTTON') { node.disabled = s.locked; return; }
  if (s.locked) node.setAttribute('aria-disabled', 'true');
  else node.removeAttribute('aria-disabled');
  const page = pageDescribedby(node, s);
  let reasonId = '';
  if (s.locked && s.why != null) {
    if (!s.hint) {
      if (threshold < entries.size) sweep(); // a new reason node past the threshold: the sweep runs first
      s.hint = el('span', { id: `hwc-why-${++hintSeq}` });
      s.reasonId = s.hint.id;
      s.entry = { ref: new WeakRef(node), hint: s.hint };
      entries.add(s.entry);
    }
    s.hint.textContent = s.why;
    const b = reasonBox();
    if (b && s.hint.parentNode !== b) b.append(s.hint);
    reasonId = s.hint.id;
  } else {
    release(s);
  }
  const ids = [page, reasonId].filter((t) => t !== '').join(' ');
  if (ids === '') node.removeAttribute('aria-describedby');
  else node.setAttribute('aria-describedby', ids);
}

/** the registry's size and the sweeps run so far: the reason nodes the lock holds (in the box, or waiting for one) @returns {{ reasons: number, sweeps: number }} */
export function lockStats() { return { reasons: entries.size, sweeps }; }

/** true while the control is locked (a button's click guard asks this) @param {Element} node */
export function isLocked(node) { return states.get(/** @type {Lockable} */ (node))?.locked === true; }

/** the one click guard of a button: fn runs on a click unless the node is locked or busy (aria-busy="true", busy.js: a command in
 *  flight swallows its clicks). A keyboard press is a click too, so it is swallowed the same way.
 *  @param {Element} node @param {(ev: Event) => void} fn */
export function clickGuard(node, fn) {
  return (/** @type {Event} */ ev) => {
    const s = states.get(/** @type {Lockable} */ (node));
    if (s?.locked) { if (s.why) sayWhy(s.why); } else if (node.getAttribute('aria-busy') !== 'true') fn(ev);
  };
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

// why: true = locked, the own title kept; a non-empty string = locked, that string as the reason; false, null or undefined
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
