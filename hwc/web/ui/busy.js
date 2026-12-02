// The busy state of a control: a command is on its way and its answer is not in yet. busy(node, text) marks the node aria-busy="true"
// and replaces its label with text (a progress line such as "planning… 40 %"); busy(node, text) again only changes the text; busy(node,
// null) or busy(node, false) restores the label the node had, and removes aria-busy. The node is any kit button: a button(), a
// toggle's root, a seg option (seg(...).button(id)). text is a non-empty string (whitespace-only counts as empty); a node that is not
// an element throws, naming busy(). The text is written by put() (dom.js).
//
// A busy control swallows its clicks: the kit's click guard (lock.js clickGuard) skips while aria-busy="true", as it skips a locked
// control, so a second click or an Enter press cannot re-fire an in-flight command. busy does not lock: it never touches aria-disabled
// or title. A locked-and-busy control therefore stays locked after release while its lock still holds (lock.js owns that state).
//
// Release restores the saved label only if the node still shows the text busy wrote. A label the owner wrote while busy (textContent,
// put(), replaceChildren) is the owner's: release keeps it and drops the saved label. Busy again only replaces the text; the saved label
// stays the one the node had before the first busy.
//
// Announcing: busy writes no aria-live. The page announces a busy start and its end through a live region it already has (progressRow
// or note with { live: true }), once per start and once per end, not on each text update; a per-update announce would read every tick.
// State per node (a WeakMap); no timers, no observers.
import { put } from './dom.js';
import { describe, fail } from './errors.js';

/** @typedef {{ label: Node[], mine: Node | null }} BusyState label: the nodes the node had at its first busy; mine: the node busy wrote */
/** @type {WeakMap<Element, BusyState>} */
const states = new WeakMap();

/**
 * @param {Element} node a kit control (or any element the page owns as one)
 * @param {string | null | false} text the busy text, or null / false to release
 */
export function busy(node, text) {
  if (node == null || node.nodeType !== 1) throw fail('busy()', `node must be an element, got ${describe(node)}`, 'busy(button("Run", go), "planning… 40 %")');
  if (text === null || text === false) return release(node);
  if (typeof text !== 'string' || text.trim() === '') {
    throw fail('busy()', `text must be a non-empty string, got ${describe(text)}`, 'busy(run, "planning… 40 %"), and busy(run, null) to release');
  }
  let s = states.get(node);
  if (!s) { s = { label: [...node.childNodes], mine: null }; states.set(node, s); } // the first busy keeps the label the node had
  put(node, text);
  s.mine = node.firstChild;
  node.setAttribute('aria-busy', 'true');
}

/** @param {Element} node */
function release(node) {
  node.removeAttribute('aria-busy');
  const s = states.get(node);
  if (s === undefined) return; // not busy: nothing to restore
  states.delete(node);
  const stillOurs = node.childNodes.length === 1 && node.firstChild === s.mine;
  if (stillOurs) node.replaceChildren(...s.label); // the owner's content (if any) stays as it is
}

/** true while the node is busy @param {Element} node */
export function isBusy(node) { return states.has(node); }
