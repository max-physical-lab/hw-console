// The lock's a11y for buttons and seg options (fix round 9, item 6): a locked button is aria-disabled, stays focusable, swallows
// its click, and names its reason through aria-describedby to a visually hidden node it owns. Inputs keep the native disabled.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { lockNode, retitleNode } = await import('../hwc/web/ui/lock.js');
const { button, select, checkbox, numberField } = await import('../hwc/web/ui/controls.js');
const { seg } = await import('../hwc/web/ui/seg.js');

/** the hidden reason node the button owns, found by its id from aria-describedby */
const hintOf = (/** @type {HTMLElement} */ b) => b.querySelector(`[id="${b.getAttribute('aria-describedby')}"]`);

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

test('aria-describedby names the reason through a visually hidden node the button owns; the title keeps the reason too', () => {
  const b = button('Go', () => {});
  lockNode(b, 'busy: a run is loading');
  const hint = hintOf(b);
  assert.ok(hint, 'the describedby id resolves inside the button');
  assert.equal(hint?.textContent, 'busy: a run is loading');
  assert.equal(hint?.className, 'sr-only');
  assert.equal(b.getAttribute('title'), 'busy: a run is loading');
  assert.equal(b.textContent, 'Go' + 'busy: a run is loading', 'the hint is in the content, hidden from the name by aria-hidden');
  assert.equal(hint?.getAttribute('aria-hidden'), 'true');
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
