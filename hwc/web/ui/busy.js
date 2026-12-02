// The busy state of a control: a command is on its way and its answer is not in yet. busy(node, text) marks the node aria-busy="true"
// and shows text (a progress line such as "planning… 40 %") in place of its label; busy(node, null) or busy(node, false) releases.
// The node is any kit button: a button(), a toggle's root, a seg option (seg(...).button(id)). text is a non-empty string (whitespace-only
// counts as empty); a node that is not an element throws, naming busy().
//
// Contract (one sentence): busy owns exactly one Text node, which it puts first in the node and whose value is the busy text; the label is
// the node's children when busy first starts; busy hides them by identity (it removes them and holds them), and never touches any other child, so every node the owner adds,
// removes or edits during busy stays where the owner put it; busy text wins over an owner's edit of its own text node; release puts the
// label nodes back in place of busy's node by identity, unless the owner took busy's node out (then the owner's content stands alone),
// and in every case removes busy's node, so no busy text outlives busy.
//
// A busy control swallows its clicks: the kit's click guard (lock.js clickGuard) skips while aria-busy="true", as it skips a locked
// control, so a second click or an Enter press cannot re-fire an in-flight command. busy does not lock: it never touches aria-disabled
// or title. A locked-and-busy control therefore stays locked after release while its lock still holds (lock.js owns that state).
//
// A repeat busy(text) with the text already shown writes nothing (a per-frame call costs no DOM write); a new text sets the node's value.
// State per node (a WeakMap); no timers, no observers.
import { describe, fail } from './errors.js';

/** @typedef {{ label: ChildNode[], mine: Text, owned: boolean }} BusyState
 * label: the nodes the node had at its first busy, held by identity; mine: busy's one Text node; owned: the owner took mine out and busy
 * wrote it back, so release drops mine and does not put the label back */
/** @type {WeakMap<Element, BusyState>} */
const states = new WeakMap();

// the elements that hold no children: busy has no text node to put in them (an <input type=button> shows its value, not a label)
const VOID = new Set(['AREA', 'BASE', 'BR', 'COL', 'EMBED', 'HR', 'IMG', 'INPUT', 'LINK', 'META', 'PARAM', 'SOURCE', 'TRACK', 'WBR']);

/**
 * @param {Element} node a kit control (or any element the page owns as one)
 * @param {string | null | false} text the busy text, or null / false to release (a release is a no-op on a void element: nothing was busy)
 */
export function busy(node, text) {
  if (node == null || node.nodeType !== 1) throw fail('busy()', `node must be an element, got ${describe(node)}`, 'busy(button("Run", go), "planning… 40 %")');
  if (text === null || text === false) return release(node);
  if (VOID.has(node.tagName)) throw fail('busy()', `node is a void element <${node.tagName.toLowerCase()}>: it holds no label to hide or text to show`, 'busy(button("Run", go), "planning… 40 %"): a kit button, not an input');
  if (typeof text !== 'string' || text.trim() === '') {
    throw fail('busy()', `text must be a non-empty string, got ${describe(text)}`, 'busy(run, "planning… 40 %"), and busy(run, null) to release');
  }
  const s = states.get(node);
  if (s === undefined) {
    const label = [...node.childNodes];
    for (const n of label) n.remove(); // the label is hidden, held by identity
    const mine = /** @type {Text} */ (node.ownerDocument.createTextNode(text));
    node.prepend(mine);
    states.set(node, { label, mine, owned: false });
  } else {
    if (s.mine.parentNode !== node) { s.owned = true; node.prepend(s.mine); } // the owner took busy's node out: busy shows its text again
    if (s.mine.nodeValue !== text) s.mine.nodeValue = text; // busy text wins over an owner's edit
  }
  node.setAttribute('aria-busy', 'true');
}

/** @param {Element} node */
function release(node) {
  node.removeAttribute('aria-busy');
  const s = states.get(node);
  if (s === undefined) return; // not busy: nothing to restore
  states.delete(node);
  if (s.mine.parentNode !== node) return; // the owner took busy's node out: its content stands
  if (s.owned) s.mine.remove(); // the owner wrote while busy: its content stands, busy's text goes
  else s.mine.replaceWith(...s.label); // the label comes back in busy's place, by identity
}

/** true while the node is busy @param {Element} node */
export function isBusy(node) { return states.has(node); }
