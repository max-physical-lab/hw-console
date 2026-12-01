// The lock without a body, without observers, and across body replacement (hwc/web/ui/lock.js). The module reads no window, defaultView or
// MutationObserver: a document with neither still locks. A kit used before the body exists still locks (the reason box goes on the root
// element, or waits for one). Lock/remove cycles across body replacement stay bounded: a removed control keeps its node while it is alive,
// so the cycle test reports each discarded control unreferenced (a stub WeakRef, as in ui_lock_retain), which is what a page does.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
/** @type {Array<{ t: object, dead: boolean }>} */
const refs = [];
globalThis.WeakRef = /** @type {any} */ (class StubRef {
  /** @param {object} t */
  constructor(t) { this.t = t; this.dead = false; refs.push(this); }
  deref() { return this.dead ? undefined : this.t; }
});
const { lockNode, lockStats } = await import('../hwc/web/ui/lock.js');
const { button } = await import('../hwc/web/ui/controls.js');
const reasonsBox = () => /** @type {HTMLElement | null} */ (document.querySelector('[data-kit="reasons"]'));

test('a document with no defaultView and no MutationObserver still locks, reasons and unlocks', () => {
  const saved = globalThis.MutationObserver;
  // @ts-ignore a document without its window and without the observer class
  globalThis.MutationObserver = undefined;
  Object.defineProperty(win.document, 'defaultView', { configurable: true, get: () => null });
  try {
    const b = button('Go', () => {});
    document.body.append(b);
    lockNode(b, 'busy');
    assert.equal(b.getAttribute('aria-disabled'), 'true');
    const id = b.getAttribute('aria-describedby') ?? '';
    assert.equal(document.getElementById(id)?.textContent, 'busy', 'the reason resolves in the box');
    lockNode(b, false);
    assert.equal(b.hasAttribute('aria-describedby'), false);
    assert.equal(reasonsBox()?.childNodes.length, 0);
  } finally {
    globalThis.MutationObserver = saved;
    delete (/** @type {any} */ (win.document)).defaultView;
  }
});

test('a kit used before the body exists: the lock works, and the reason resolves once a body is there', () => {
  const html = document.documentElement;
  const body = document.body;
  body.remove();
  assert.equal(document.body, null, 'no body yet');
  const b = button('Early', () => {}); // a control made before the page has a body
  assert.doesNotThrow(() => lockNode(b, 'before the body'), 'locking without a body does not throw');
  assert.equal(b.getAttribute('aria-disabled'), 'true');
  const id = b.getAttribute('aria-describedby') ?? '';
  assert.ok(document.getElementById(id), 'with the root element as the host, the reason is in the document');
  html.append(document.createElement('body'));
  assert.ok(document.body, 'the body arrives');
  lockNode(b, 'after the body');
  assert.equal(b.getAttribute('aria-describedby'), id, 'the same reason node, still in the box on the root element');
  assert.equal(reasonsBox()?.parentNode, document.documentElement, 'the box is not moved into the body: the node stays where the lock put it');
  assert.equal(document.getElementById(id)?.textContent, 'after the body');
  lockNode(b, false);
});

test('with neither a body nor a root element, the reason waits: the next lock with one makes the box and the reason resolves', () => {
  const realDoc = globalThis.document;
  reasonsBox()?.remove(); // the box of the test before is still in the page: the lock must find neither host, not that box
  const b = button('Gone', () => {});
  const fake = /** @type {any} */ ({ body: null, documentElement: null, createElement: (/** @type {string} */ t) => realDoc.createElement(t) });
  // the lock reads the global document: a stub with no root and no body for the first lock
  globalThis.document = fake;
  try {
    lockNode(b, 'waiting for a root');
    assert.equal(b.getAttribute('aria-disabled'), 'true', 'the control is locked');
    const id = b.getAttribute('aria-describedby') ?? '';
    assert.ok(id.startsWith('hwc-why-'), 'a reason id is named even though no node is in a document yet');
    fake.body = realDoc.body;
    fake.documentElement = realDoc.documentElement;
    document.body.append(b);
    lockNode(b, 'waiting for a root');
    assert.ok(realDoc.getElementById(id), 'the next lock makes the box and the reason resolves');
    lockNode(b, false);
  } finally {
    globalThis.document = realDoc;
  }
});

test('600 lock/remove cycles across body replacement: the registry stays bounded, the sweeps ran', () => {
  for (let i = 0; i < 600; i++) {
    if (i % 2 === 0) document.documentElement.replaceChild(document.createElement('body'), document.body);
    const b = button(`c${i}`, () => {});
    document.body.append(b);
    lockNode(b, 'cycle');
    const ref = refs.findLast((r) => r.t === b); // this control's WeakRef (happy-dom makes its own too)
    b.remove(); // removed while locked, then discarded: the next sweep takes its node
    ref.dead = true;
  }
  assert.ok(lockStats().reasons <= 65, `registry ${lockStats().reasons} after 600 cycles`);
  assert.ok(lockStats().sweeps > 0, 'the sweep ran across the replacements');
  assert.ok((reasonsBox()?.childNodes.length ?? 0) <= 65, 'the current box holds no more than the bound');
  const last = button('last', () => {}); // after the last body swap a new reason still resolves in the page
  document.body.append(last);
  lockNode(last, 'after the swap');
  const id = last.getAttribute('aria-describedby') ?? '';
  assert.equal(document.getElementById(id)?.textContent, 'after the swap', 'the reason is in the current body, not a replaced one');
  lockNode(last, false);
});
