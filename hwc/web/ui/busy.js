// The busy state of a control: a command is on its way and its answer is not in yet. busy(node, text) marks the node aria-busy="true"
// and replaces its label with text (a progress line such as "planning… 40 %"); busy(node, text) again only changes the text; busy(node,
// null) or busy(node, false) restores the label the node had, and removes aria-busy. The node is any kit button: a button(), a
// toggle's root, a seg option (seg(...).button(id)). text is a non-empty string; a node that is not an element throws, naming busy().
// busy does not lock: it never touches aria-disabled, title or the click guard. A locked-and-busy control therefore stays locked after
// release while its lock still holds (lock.js owns that state), and a busy control stays pressable unless the page locks it. Reads
// the label at the first busy only; content written while busy is replaced at release by the label read then (the page writes a
// busy control's text through busy(node, text)). State per node (a WeakMap); no timers, no observers.
import { describe, fail } from './errors.js';

/** @type {WeakMap<Element, Node[]>} the label the node had before its first busy, kept until release */
const saved = new WeakMap();

/**
 * @param {Element} node a kit control (or any element the page owns as one)
 * @param {string | null | false} text the busy text, or null / false to release
 */
export function busy(node, text) {
  if (node == null || node.nodeType !== 1) throw fail('busy()', `node must be an element, got ${describe(node)}`, 'busy(button("Run", go), "planning… 40 %")');
  if (text === null || text === false) return release(node);
  if (typeof text !== 'string' || text === '') {
    throw fail('busy()', `text must be a non-empty string, got ${describe(text)}`, 'busy(run, "planning… 40 %"), and busy(run, null) to release');
  }
  if (!saved.has(node)) saved.set(node, [...node.childNodes]); // the first busy keeps the label the node had
  node.setAttribute('aria-busy', 'true');
  node.textContent = text;
}

/** @param {Element} node */
function release(node) {
  const label = saved.get(node);
  if (label === undefined) { node.removeAttribute('aria-busy'); return; } // not busy: nothing to restore
  saved.delete(node);
  node.replaceChildren(...label);
  node.removeAttribute('aria-busy');
}

/** true while the node is busy @param {Element} node */
export function isBusy(node) { return saved.has(node); }
