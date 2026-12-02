// The page's announcement of a busy control: busyAnnounce(node, text, name, outcome) is busy(node, text) (or the release) and says the
// start and the end. The start says "<name>: <text>" (the first text only: a text update is not said); the end says "<name> <outcome>":
// outcome is 'done' (the default: the host showed the command), 'refused', or 'timed out' (the consumer reads the answer from its
// in-flight store). A control that was not busy says nothing; a release of a control that was busy says its end.
//
// The messages go through one visually hidden role=status region, made on the first call, before any text: a live region must exist
// when its text changes, so the text is written in a later task (never in the call that made the region). The region is cleared, then
// written, each message in its own task: an identical message after an identical one is a change a screen reader announces. One message
// is written per GAP_MS, FIFO, with three bounds that keep the reader current: a node's pending message is replaced by its newer one (the
// latest state of a control is what is said); at most MAX_STARTS starts wait (the oldest start is dropped, an end is never dropped); and
// a control removed from the page is not started at all: its pending start is dropped, and no end is queued for it once it is gone. An
// end queued while the control was on the page is still said, even if the page takes the control down before the message is written
// (a control that finished and was rebuilt away is the common case): the end was true when it happened.
// busy() itself writes no aria-live. The region is per document (module state): a page with several documents has one per document.
//
// Message text is text: a label or a name with markup stays text (put's textContent, never innerHTML).
import { el } from './dom.js';
import { describe, fail } from './errors.js';
import { busy, isBusy } from './busy.js';

export const GAP_MS = 50; // between two messages: the reader has the first before the next replaces it
export const MAX_STARTS = 3; // starts that may wait at once; an older start beyond this is dropped
export const OUTCOMES = Object.freeze(['done', 'refused', 'timed out']);

/** @type {HTMLElement | null} */
let region = null;
/** @type {{ node: Element, msg: string, start: boolean }[]} */
const queue = [];
let pumping = false;
/** nodes whose start was actually written: their end is said only then (a start dropped, replaced or removed says no end) */
const spoken = new WeakSet();

/** the region, made if the page does not have it (on document.body), with no text in it @returns {HTMLElement} */
function regionNode() {
  if (!region?.isConnected) {
    region = el('div', { class: 'sr-only', role: 'status' });
    document.body.append(region);
  }
  return region;
}

/** one message: clear the region now, write the message in a later task, then the next message after GAP_MS; a start whose control
 * was removed from the page since it was queued is skipped */
function pump() {
  let item = queue.shift();
  while (item !== undefined && item.start && !item.node.isConnected) item = queue.shift();
  if (item === undefined) { pumping = false; return; }
  const r = regionNode();
  r.textContent = '';
  const { msg } = item;
  setTimeout(() => {
    r.textContent = msg;
    if (item.start) spoken.add(item.node);
    setTimeout(pump, GAP_MS);
  }, 0);
}

/** queue a message for a node: the node's older pending message is replaced, and starts beyond MAX_STARTS drop the oldest start
 * @param {Element} node @param {string} msg @param {boolean} start */
function say(node, msg, start) {
  const old = queue.findIndex((q) => q.node === node);
  if (old >= 0) queue.splice(old, 1);
  queue.push({ node, msg, start });
  const starts = queue.filter((q) => q.start);
  if (starts.length > MAX_STARTS) queue.splice(queue.indexOf(starts[0]), 1);
  if (!pumping) { pumping = true; setTimeout(pump, 0); }
}

/**
 * @param {Element} node @param {string | null | false} text the busy text, or null / false to release
 * @param {string} name what the control is called ("Run", "Take control"), said with the start and the end
 * @param {'done' | 'refused' | 'timed out'} [outcome] how the end came (the default: 'done')
 */
export function busyAnnounce(node, text, name, outcome = 'done') {
  if (typeof name !== 'string' || name.trim() === '') throw fail('busyAnnounce()', `name must be a non-empty string, got ${describe(name)}`, 'busyAnnounce(run, "planning… 0 %", "Run")');
  if (!OUTCOMES.includes(outcome)) throw fail('busyAnnounce()', `outcome must be 'done', 'refused' or 'timed out', got ${describe(outcome)}`, "busyAnnounce(run, null, 'Run', 'refused')");
  const was = isBusy(node);
  regionNode(); // the region exists before any text is written into it
  busy(node, text);
  if (!node.isConnected) { // a control off the page is not started and its end is not said: its pending start goes, and so does its spoken mark
    // (a release made while it is off the page is an end nobody hears; once it is back, a later start is said afresh)
    for (let i = queue.length - 1; i >= 0; i--) if (queue[i].node === node && queue[i].start) queue.splice(i, 1);
    spoken.delete(node);
    return;
  }
  if (!was && isBusy(node)) say(node, `${name}: ${/** @type {string} */ (text)}`, true);
  else if (was && !isBusy(node)) {
    // the end is said when its start was said, or is still waiting (it replaces that pending start: the latest state is what is said);
    // a start that was dropped by the cap was never going to be said: no end for it. This holds for every release while the control is
    // on the page; a control released off the page is the branch above (its end is not said, even once it is back)
    const pending = queue.some((q) => q.node === node && q.start);
    if (spoken.has(node) || pending) { spoken.delete(node); say(node, `${name} ${outcome}`, false); }
  }
}
