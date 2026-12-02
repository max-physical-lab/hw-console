// The busy state of a control: a command is on its way and its answer is not in yet. busy(node, text) marks the node aria-busy="true"
// and replaces its label with text (a progress line such as "planning… 40 %"); busy(node, text) again only changes the text; busy(node,
// null) or busy(node, false) restores the label the node had, and removes aria-busy. The node is any kit button: a button(), a
// toggle's root, a seg option (seg(...).button(id)). text is a non-empty string (whitespace-only counts as empty); a node that is not
// an element throws, naming busy(). The text is written as one text node (replaceChildren); a call with the text already shown writes
// nothing, so a per-frame call costs no DOM write.
//
// A busy control swallows its clicks: the kit's click guard (lock.js clickGuard) skips while aria-busy="true", as it skips a locked
// control, so a second click or an Enter press cannot re-fire an in-flight command. busy does not lock: it never touches aria-disabled
// or title. A locked-and-busy control therefore stays locked after release while its lock still holds (lock.js owns that state).
//
// Release restores what the node had before the first busy, unless the owner wrote while busy: then the owner's content is kept. The
// owner's last write is kept, also a write that busy wrote over (busy keeps it when it writes again), and an in-place edit of busy's
// text node (nodeValue) counts as the owner's. A busy text that is still the one busy wrote is busy's, and release drops it.
//
// Announcing: busy writes no aria-live. busyAnnounce(node, text, name) is busy with the page's announcement: the start is said once
// ("Run: planning… 0 %") and the end once ("Run done"), through one visually hidden role=status region; a text update is not said.
// State per node (a WeakMap); no timers, no observers.
import { el, put } from './dom.js';
import { describe, fail } from './errors.js';

/** @typedef {{ label: Node[], owner: Node[] | null, mine: Text | null, text: string }} BusyState
 * label: the nodes the node had at its first busy; owner: the owner's content the last busy wrote over; mine: the text node busy
 * wrote; text: the text busy wrote */
/** @type {WeakMap<Element, BusyState>} */
const states = new WeakMap();

/** true while the node still shows exactly the text busy wrote: its own text node, unedited @param {Element} node @param {BusyState} s */
const ours = (node, s) => s.mine !== null && node.childNodes.length === 1 && node.firstChild === s.mine && s.mine.nodeValue === s.text;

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
  else if (!ours(node, s)) s.owner = [...node.childNodes]; // the owner wrote while busy: its content is kept at release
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
  if (ours(node, s)) node.replaceChildren(...(s.owner ?? s.label)); // the owner's content (if it wrote) stays as it is
}

/** true while the node is busy @param {Element} node */
export function isBusy(node) { return states.has(node); }

/** the one visually hidden status region of the page: made lazily on document.body, replaced if the body dropped it @type {HTMLElement | null} */
let region = null;
/** @param {string} text */
function say(text) {
  if (!region?.isConnected) {
    region = el('div', { class: 'sr-only', role: 'status' });
    document.body.append(region);
  }
  put(region, text);
}

/**
 * busy(node, text) (or the release) and the page's one announcement of it: the start, with its first text, and the end, once each.
 * name: what the control is called ("Run", "Take control"), said with the start and the end. Text updates are not said.
 * @param {Element} node @param {string | null | false} text @param {string} name
 */
export function busyAnnounce(node, text, name) {
  if (typeof name !== 'string' || name.trim() === '') throw fail('busyAnnounce()', `name must be a non-empty string, got ${describe(name)}`, 'busyAnnounce(run, "planning… 0 %", "Run")');
  const was = isBusy(node);
  busy(node, text);
  if (!was && isBusy(node)) say(`${name}: ${/** @type {string} */ (text)}`);
  else if (was && !isBusy(node)) say(`${name} done`);
}
