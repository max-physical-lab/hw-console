// The busy state of a control: a command is on its way and its answer is not in yet. busy(node, text) marks the node aria-busy="true"
// and replaces its label with text (a progress line such as "planning… 40 %"); busy(node, text) again only changes the text; busy(node,
// null) or busy(node, false) restores the label the node had, and removes aria-busy. The node is any kit button: a button(), a
// toggle's root, a seg option (seg(...).button(id)). text is a non-empty string (whitespace-only counts as empty); a node that is not
// an element throws, naming busy(). The text is written as one text node (replaceChildren, never markup); a call with the text already
// shown writes nothing, so a per-frame call costs no DOM write.
//
// A busy control swallows its clicks: the kit's click guard (lock.js clickGuard) skips while aria-busy="true", as it skips a locked
// control, so a second click or an Enter press cannot re-fire an in-flight command. busy does not lock: it never touches aria-disabled
// or title. A locked-and-busy control therefore stays locked after release while its lock still holds (lock.js owns that state).
//
// Release restores what the node had before the first busy, unless the owner wrote while busy: then the owner's content is kept, and
// busy's own text node is taken out in every case. The owner's last write is kept, also a write that busy wrote over (busy keeps it when
// it writes again, and an owner's child appended while busy is kept too). An in-place edit of busy's text node (nodeValue) counts as the
// owner's. A busy text that is still the one busy wrote is busy's, and release drops it.
//
// Consumers release before they remove a busy control from the page: a removed control's release still works (state is per node), but
// busyAnnounce (busy_announce.js) says the end only for a control it sees busy, so a control removed mid-ask is never announced as done.
// State per node (a WeakMap); no timers, no observers.
import { describe, fail } from './errors.js';

/** @typedef {{ label: Node[], owner: Node[] | null, mine: Text | null, text: string }} BusyState
 * label: the nodes the node had at its first busy; owner: the owner's content the last busy wrote over; mine: the text node busy
 * wrote; text: the text busy wrote */
/** @type {WeakMap<Element, BusyState>} */
const states = new WeakMap();

/** true while the node still shows exactly the text busy wrote: its own text node, unedited @param {Element} node @param {BusyState} s */
const ours = (node, s) => node.childNodes.length === 1 && isBusyText(s, node.firstChild);
/** busy's text node, unedited: the one node busy means (an in-place edit of it is the owner's)  {BusyState} s  {ChildNode | null} n */
const isBusyText = (s, n) => n !== null && n === s.mine && s.mine.nodeValue === s.text;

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
  if (!s) { s = { label: [...node.childNodes], owner: null, mine: null, text: '' }; states.set(node, s); } // the first busy keeps the label
  else if (!ours(node, s)) s.owner = [...node.childNodes].filter((n) => !isBusyText(s, n)); // the owner wrote while busy: its content is kept at release
  if (!ours(node, s) || s.text !== text) node.replaceChildren(text);
  s.mine = /** @type {Text} */ (node.firstChild);
  s.text = text;
  node.setAttribute('aria-busy', 'true');
}

/** @param {Element} node */
function release(node) {
  node.removeAttribute('aria-busy');
  const s = states.get(node);
  if (s === undefined) return; // not busy: nothing to restore
  states.delete(node);
  if (ours(node, s)) {
    node.replaceChildren(...(s.owner ?? s.label)); // the owner's content (if it wrote) stays as it is
  } else {
    for (const n of [...node.childNodes]) if (isBusyText(s, n)) n.remove(); // busy's text goes; the owner's nodes (an edit, an appended child) stay
  }
}

/** true while the node is busy @param {Element} node */
export function isBusy(node) { return states.has(node); }
