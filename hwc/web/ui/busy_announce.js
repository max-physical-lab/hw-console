// The page's announcement of a busy control: busyAnnounce(node, text, name, outcome) is busy(node, text) (or the release) and says the
// start and the end, once each. The start says "<name>: <text>" (the first text only: a text update is not said); the end says
// "<name> <outcome>": outcome is 'done' (the default: the host showed the command), 'refused', or 'timed out' (the consumer reads the
// answer from its in-flight store). A control that was not busy says nothing; a release of a control that was busy says its end.
//
// The messages go through one visually hidden role=status region, made on the first call, before any text: a live region must exist
// when its text changes, so the text is written in a later task (never in the call that made the region). The region is cleared, then
// written, each message in its own task: an identical message after an identical one is a change a screen reader announces. The queue
// is FIFO, one message per GAP_MS, so two controls busy in one tick are both said, in order. busy() itself writes no aria-live.
//
// Message text is text: a label or a name with markup stays text (put's textContent, never innerHTML).
import { el } from './dom.js';
import { describe, fail } from './errors.js';
import { busy, isBusy } from './busy.js';

export const GAP_MS = 50; // between two messages: the reader has the first before the next replaces it
export const OUTCOMES = Object.freeze(['done', 'refused', 'timed out']);

/** @type {HTMLElement | null} */
let region = null;
/** @type {string[]} */
const queue = [];
let pumping = false;

/** the region, made if the page does not have it (on document.body), with no text in it @returns {HTMLElement} */
function regionNode() {
  if (!region?.isConnected) {
    region = el('div', { class: 'sr-only', role: 'status' });
    document.body.append(region);
  }
  return region;
}

/** one message: clear the region now, write the message in a later task, then the next message after GAP_MS */
function pump() {
  const msg = queue.shift();
  if (msg === undefined) { pumping = false; return; }
  const r = regionNode();
  r.textContent = '';
  setTimeout(() => {
    r.textContent = msg;
    setTimeout(pump, GAP_MS);
  }, 0);
}

/** @param {string} msg */
function say(msg) {
  queue.push(msg);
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
  if (!was && isBusy(node)) say(`${name}: ${/** @type {string} */ (text)}`);
  else if (was && !isBusy(node)) say(`${name} ${outcome}`);
}
