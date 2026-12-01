// The lock's a11y for buttons and seg options: a locked button is aria-disabled, stays focusable, swallows its click, and names its
// reason through aria-describedby to a node in the hidden container outside it. Inputs keep the native disabled.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { lockNode, retitleNode, lockStats } = await import('../hwc/web/ui/lock.js');
const { button, select, checkbox, numberField } = await import('../hwc/web/ui/controls.js');
const { seg } = await import('../hwc/web/ui/seg.js');
const { put } = await import('../hwc/web/ui/dom.js');

/** the reason node a button's aria-describedby names (it lives in the hidden container, outside the button) */
const hintOf = (/** @type {HTMLElement} */ b) => document.getElementById(b.getAttribute('aria-describedby') ?? '');

test('a locked button is aria-disabled, not disabled, and stays focusable', () => {
  const b = button('Go', () => {});
  document.body.append(b);
  lockNode(b, 'busy: a run is loading');
  assert.equal(b.getAttribute('aria-disabled'), 'true');
  assert.equal(b.disabled, false);
  b.focus();
  assert.equal(document.activeElement, b, 'a locked button takes focus');
  b.remove();
});

test('a click on a locked button does not reach onClick (its keyboard activation is a click too)', () => {
  let fired = 0;
  const b = button('Go', () => { fired++; });
  lockNode(b, 'refused');
  b.click();
  assert.equal(fired, 0);
  lockNode(b, null);
  b.click();
  assert.equal(fired, 1, 'unlocked, the click fires');
});

test('aria-describedby names the reason in the hidden container, outside the button; the title keeps the reason too', () => {
  const b = button('Go', () => {});
  document.body.append(b);
  lockNode(b, 'busy: a run is loading');
  const hint = hintOf(b);
  assert.ok(hint, 'the describedby id resolves in the document');
  assert.equal(hint?.textContent, 'busy: a run is loading');
  assert.equal(hint?.parentElement?.getAttribute('data-kit'), 'reasons');
  assert.equal(b.getAttribute('title'), 'busy: a run is loading');
  assert.equal(b.textContent, 'Go', 'the reason is not in the content');
  b.remove();
});

test('unlock restores everything: aria-disabled, aria-describedby, the hidden node and the own title', () => {
  const b = button('Go', () => {}, { title: 'Save the run' });
  lockNode(b, 'busy');
  lockNode(b, false);
  assert.equal(b.hasAttribute('aria-disabled'), false);
  assert.equal(b.hasAttribute('aria-describedby'), false);
  assert.equal(b.querySelector('.sr-only'), null);
  assert.equal(b.getAttribute('title'), 'Save the run');
  assert.equal(b.textContent, 'Go');
});

test('lock(true) on a button: aria-disabled with no reason node; a page\'s own aria-describedby is kept and restored', () => {
  const b = button('Go', () => {});
  b.setAttribute('aria-describedby', 'page-note');
  lockNode(b, true);
  assert.equal(b.getAttribute('aria-disabled'), 'true');
  assert.match(b.getAttribute('aria-describedby') ?? '', /page-note/);
  lockNode(b, false);
  assert.equal(b.getAttribute('aria-describedby'), 'page-note');
});

test('a locked button keeps its own title when the reason is a string-less lock, and retitle still works while locked', () => {
  const b = button('Go', () => {}, { title: 'Save' });
  lockNode(b, true);
  retitleNode(b, 'Save again');
  assert.equal(b.getAttribute('title'), 'Save again');
});

test('a seg option locked for a reason is aria-disabled and names it; its press does nothing', () => {
  /** @type {string[]} */
  const picked = [];
  const s = seg({ options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], value: 'a', onChange: (id) => picked.push(id) });
  s.lock((id) => (id === 'b' ? 'needs a run' : null));
  const bb = s.button('b');
  assert.equal(bb.getAttribute('aria-disabled'), 'true');
  assert.equal(hintOf(bb)?.textContent, 'needs a run');
  bb.click();
  assert.deepEqual(picked, [], 'a locked option is not chosen');
  assert.equal(s.button('a').hasAttribute('aria-disabled'), false);
});

test('inputs keep the native disabled and their title: select, checkbox and numberField take no aria-disabled or hidden node', () => {
  const sel = select('run', [['a', 'A']], 'a');
  const chk = checkbox('on', true);
  const num = numberField({ label: 'n', value: 1 });
  for (const c of [sel, chk, num]) c.lock('busy');
  assert.equal(sel.root.querySelector('select')?.disabled, true);
  assert.equal(chk.root.querySelector('input')?.disabled, true);
  assert.equal(num.input.disabled, true);
  assert.equal(num.input.hasAttribute('aria-disabled'), false);
  assert.equal(num.input.hasAttribute('aria-describedby'), false);
});

// the reason node lives outside the control, in one hidden container on the body
const reasonsBox = () => document.querySelector('[data-kit="reasons"]');
const reasonOf = (/** @type {HTMLElement} */ b) => document.getElementById(b.getAttribute('aria-describedby') ?? '');

test('a locked button\'s text is its label: the reason is not in its content', () => {
  const b = button('Go', () => {});
  lockNode(b, 'busy');
  assert.equal(b.textContent, 'Go');
});

test('the reason node lives in one hidden container on the body, outside the control', () => {
  const b = button('Go', () => {});
  document.body.append(b);
  lockNode(b, 'busy');
  const box = reasonsBox();
  assert.ok(box, 'a [data-kit="reasons"] container exists after a lock');
  assert.equal(box?.parentNode, document.body);
  assert.equal(box?.getAttribute('aria-hidden'), 'true');
  assert.equal(b.contains(reasonOf(b)), false, 'the reason is not a child of the button');
  assert.equal(reasonOf(b)?.parentNode, box);
  b.remove();
});

test('put() on a locked button keeps the describedby target alive', () => {
  const b = button('Go', () => {});
  document.body.append(b);
  lockNode(b, 'busy');
  put(b, 'Stop');
  assert.equal(reasonOf(b)?.textContent, 'busy');
  b.remove();
});

test('unlock removes the control\'s reason node: no orphan from it stays in the container', () => {
  const b = button('Go', () => {});
  document.body.append(b);
  lockNode(b, 'busy');
  const id = b.getAttribute('aria-describedby');
  const before = reasonsBox()?.children.length ?? 0;
  lockNode(b, false);
  assert.equal(id && document.getElementById(id), null);
  assert.ok((reasonsBox()?.children.length ?? 0) < before, 'one child fewer after the unlock');
  b.remove();
});

test('a control removed while locked keeps its reason node at a sweep while it is alive; put back, it resolves, and a new reason still works', () => {
  const gone = button('Gone', () => {});
  document.body.append(gone);
  lockNode(gone, 'busy');
  const id = gone.getAttribute('aria-describedby') ?? '';
  assert.ok(reasonsBox()?.contains(document.getElementById(id)), 'the reason node is in the container while the control is connected');
  gone.remove();
  const other = button('Other', () => {});
  const before = lockStats().sweeps;
  const fillers = [];
  while (lockStats().sweeps === before) { const f = button('F', () => {}); document.body.append(f); lockNode(f, 'filler'); fillers.push(f); }
  lockNode(other, 'waiting');
  assert.ok(document.getElementById(id), 'the owner is alive: the sweep keeps the removed control\'s node');
  for (const f of fillers) { lockNode(f, false); f.remove(); }
  document.body.append(gone);
  assert.equal(reasonOf(gone)?.textContent, 'busy', 'the put-back control still resolves its reason');
  lockNode(gone, 'busy again');
  assert.equal(reasonOf(gone)?.textContent, 'busy again', 'a new reason on the same control paints at once');
  lockNode(gone, false);
  gone.remove();
  other.remove();
});

test('a page that changes its aria-describedby while locked keeps the new value after unlock', () => {
  const b = button('Go', () => {});
  b.setAttribute('aria-describedby', 'page-note');
  lockNode(b, 'busy');
  b.setAttribute('aria-describedby', 'page-other');
  lockNode(b, false);
  assert.equal(b.getAttribute('aria-describedby'), 'page-other');
});

test('set(id) from code may choose a locked seg option: it is painted on and no onChange fires', () => {
  /** @type {string[]} */
  const picked = [];
  const s = seg({ options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], value: 'a', onChange: (id) => picked.push(id) });
  s.lock('busy');
  s.set('b');
  assert.equal(s.get(), 'b');
  assert.equal(s.button('b').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(picked, [], 'a lock blocks user input only');
});

test('a locked seg option does not fire, refire or not: the lock is checked before the ask-again', () => {
  /** @type {string[]} */
  const picked = [];
  const s = seg({ options: [{ id: 'a', label: 'A', refire: true }, { id: 'b', label: 'B' }], value: 'a', onChange: (id) => picked.push(id) });
  s.lock('busy');
  s.button('a').click();
  s.button('b').click();
  assert.deepEqual(picked, []);
});

test('a control locked while detached and appended later keeps its reason: another control gets a new reason first', () => {
  const late = button('Late', () => {});
  lockNode(late, 'not yet');
  const id = late.getAttribute('aria-describedby') ?? '';
  const other = button('Other', () => {});
  document.body.append(other);
  lockNode(other, 'busy'); // a new reason node: the sweep runs, late was never connected, so its node stays
  document.body.append(late);
  assert.equal(reasonOf(late)?.textContent, 'not yet', 'the describedby resolves once the control is in the page');
  assert.equal(document.getElementById(id)?.textContent, 'not yet');
  late.remove();
  other.remove();
});

test('a lock on a control that is already locked creates no reason node, so it sweeps nothing', () => {
  const b = button('Again', () => {});
  document.body.append(b);
  lockNode(b, 'first');
  const gone = button('Gone2', () => {});
  document.body.append(gone);
  lockNode(gone, 'soon gone');
  const goneId = gone.getAttribute('aria-describedby') ?? '';
  gone.remove();
  lockNode(b, 'second'); // the same control again: its node is reused, no sweep
  assert.ok(document.getElementById(goneId), 'no sweep on a repeat lock');
  lockNode(b, false);
  b.remove();
});
