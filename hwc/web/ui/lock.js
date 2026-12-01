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
//   (clickGuard: the one guard of button(), seg options and toggles, so a keyboard press, which is a click, does nothing either).
//   Its reason is aria-describedby, naming a node in one hidden container (<div class="sr-only" data-kit="reasons">, on the body,
//   made at the first reason). The reason is outside the control, so the control's text is its label and put() or textContent never
//   removes the reason. The page's own aria-describedby ids stay first in the list: every paint re-reads them from the attribute, so
//   a value the page sets while locked is kept on unlock. Unlock removes the control's node. A control removed from the page while it holds a
//   reason node loses that node at the next new reason of any control: a MutationObserver on the body records the removals (connect
//   tracking), and the sweep reads only those, never the box (and not on a repeat lock). A control put back before the sweep keeps its node;
//   a control never connected keeps its node until it is put in the page. A control put back gets its node again on its next paint.
// - an input, select or checkbox is native disabled (the browser's own locked state, out of the tab order). Its reason is its
//   title only: a disabled control is not reachable by keyboard, so a reason the user must read is a visible line (the page's job).
import { el } from './dom.js';
import { describe, fail } from './errors.js';

/** @typedef {HTMLButtonElement | HTMLInputElement | HTMLSelectElement} Lockable */
/** @typedef {{ own: string | null, locked: boolean, why: string | null, hint: HTMLElement | null }} LockState */
/** @type {WeakMap<Lockable, LockState>} */
const states = new WeakMap();
/** controls that held a reason node and were removed from the page since the last sweep: the sweep's whole list */
/** @type {Set<Lockable>} */
const detached = new Set();
let hintSeq = 0; // the ids of the reason nodes
/** @type {HTMLElement | null} */
let box = null; // the hidden container of the reason nodes (on the global document: one page, one document)
/** @type {MutationObserver | null} records the removals from the body: the connect tracking the sweep reads */
let observer = null;

/** the controls in a removed subtree (the node itself, or its descendants) that hold a reason node in the box */
/** @param {Node} n @returns {Lockable[]} */
function heldIn(n) {
  if (n.nodeType !== 1) return []; // an element (a text node holds no control)
  const el1 = /** @type {Element} */ (n);
  const nodes = [el1, ...el1.querySelectorAll('button, input, select')];
  return /** @type {Lockable[]} */ (nodes.filter((e) => states.get(/** @type {Lockable} */ (e))?.hint?.isConnected));
}

/** the removals of a batch of mutation records: each control that held a reason goes on the detached list */
/** @param {MutationRecord[]} records */
function note(records) {
  for (const r of records) for (const n of r.removedNodes) for (const e of heldIn(n)) detached.add(e);
}

/** the container, made at the first reason and again when the body took it out; the first one starts the connect tracking */
function reasonBox() {
  if (!observer) {
    // the document's own window class: a test's window carries its own (the browser's is the global one)
    observer = new (/** @type {any} */ (document.defaultView).MutationObserver)(note);
    observer.observe(document.body, { childList: true, subtree: true });
  }
  if (!box || !box.isConnected) {
    box = el('div', { class: 'sr-only', 'aria-hidden': 'true', 'data-kit': 'reasons' });
    document.body.append(box);
  }
  return box;
}

/** drops the reason nodes of the detached controls that are still detached; a control that is back in the page keeps its node. The
 *  list is the removals since the last sweep (the observer's pending records are read first), so a lock costs no scan of the box.
 *  Called only when a control makes a new reason node (paint), not on every lock. */
function sweep() {
  note(observer?.takeRecords() ?? []);
  for (const e of detached) {
    if (!e.isConnected) states.get(e)?.hint?.remove();
    detached.delete(e);
  }
}

/** @param {Lockable} node @returns {LockState} */
function stateOf(node) {
  let s = states.get(node);
  if (!s) {
    s = { own: node.getAttribute('title'), locked: false, why: null, hint: null };
    states.set(node, s);
  }
  return s;
}

/** the page's own aria-describedby ids: the attribute as it is now, without the reason id this control put in it */
/** @param {Lockable} node @param {LockState} s */
function pageDescribedby(node, s) {
  return (node.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((t) => t !== '' && t !== s.hint?.id).join(' ');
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
      sweep(); // a new reason node: the nodes of detached controls go (the only place a sweep runs)
      s.hint = el('span', { id: `hwc-why-${++hintSeq}` });
    }
    s.hint.textContent = s.why;
    const b = reasonBox();
    if (s.hint.parentNode !== b) b.append(s.hint);
    reasonId = s.hint.id;
  } else {
    s.hint?.remove();
  }
  const ids = [page, reasonId].filter((t) => t !== '').join(' ');
  if (ids === '') node.removeAttribute('aria-describedby');
  else node.setAttribute('aria-describedby', ids);
}

/** true while the control is locked (a button's click guard asks this) @param {Element} node */
export function isLocked(node) { return states.get(/** @type {Lockable} */ (node))?.locked === true; }

/** the one click guard of a button: fn runs on a click unless the node is locked (a locked button's keyboard press is a click too)
 *  @param {Element} node @param {(ev: Event) => void} fn */
export function clickGuard(node, fn) {
  return (/** @type {Event} */ ev) => { if (!isLocked(node)) fn(ev); };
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
