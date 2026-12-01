// The lock's visible state (hwc/web/ui/lock.js): lockNode(node, why) locks the node, and its title is the reason (its own title with
// lock(true)). A button is aria-disabled and names its reason through aria-describedby (ui_lock_aria.test.mjs has the a11y half); an
// input, select or checkbox is native disabled. The kit exports retitle (the one way to change a control's own title).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { lockNode, retitleNode } = await import('../hwc/web/ui/lock.js');
const { button, select, checkbox, numberField, slider } = await import('../hwc/web/ui/controls.js');
const { seg } = await import('../hwc/web/ui/seg.js');
const kit = await import('../hwc/web/ui/index.js');

test('lockNode(node, why): a button is aria-disabled and titled with the reason; a page\'s describedby is kept beside the reason', () => {
  const b = button('Go', () => {});
  lockNode(b, 'busy: a run is loading');
  assert.equal(b.getAttribute('aria-disabled'), 'true');
  assert.equal(b.disabled, false);
  assert.equal(b.getAttribute('title'), 'busy: a run is loading');
  assert.equal(b.getAttribute('aria-describedby') !== null, true);
});

test('a page\'s own aria-describedby stays through a lock and comes back on unlock', () => {
  const b = button('Go', () => {});
  b.setAttribute('aria-describedby', 'page-note');
  lockNode(b, 'refused');
  assert.match(b.getAttribute('aria-describedby') ?? '', /^page-note hwc-why-\d+$/);
  lockNode(b, null);
  assert.equal(b.getAttribute('aria-describedby'), 'page-note');
});

test('lockNode takes no hint: a third argument is ignored, and a hint element gets no text', () => {
  const b = button('Go', () => {});
  const hint = document.createElement('p');
  /** @type {any} */ (lockNode)(b, 'busy', hint);
  assert.equal(hint.textContent, '');
});

test('every input control takes lock(why) with the same meaning: native disabled and titled; unlock enables it and gives back its title', () => {
  const s = select('run', [['a', 'A']], 'a');
  const c = checkbox('Ghost', false);
  const n = numberField({ label: 'k', value: 1 });
  const r = slider({ label: 't', min: 0, max: 1, value: 0.5 });
  for (const [ctl, node] of /** @type {Array<[{ lock: (w: any) => void }, HTMLInputElement | HTMLSelectElement]>} */ ([[s, s.root.querySelector('select')], [c, c.root.querySelector('input')], [n, n.input], [r, r.range]])) {
    ctl.lock('needs power');
    assert.equal(node.disabled, true);
    assert.equal(node.getAttribute('title'), 'needs power');
    assert.equal(node.hasAttribute('aria-describedby'), false);
    ctl.lock(null);
    assert.equal(node.disabled, false);
    assert.equal(node.hasAttribute('title'), false);
  }
  r.lock('the box too');
  assert.equal(r.num.getAttribute('title'), 'the box too');
});

test('seg.lock(why) locks every option with the reason; seg.lock(fn) locks each option for its own reason', () => {
  const s = seg({ options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }], value: 'a' });
  s.lock((id) => (id === 'b' ? 'needs power' : id === 'c' ? 'busy' : null));
  assert.equal(s.button('a').hasAttribute('aria-disabled'), false);
  assert.equal(s.button('b').getAttribute('title'), 'needs power');
  assert.equal(s.button('c').getAttribute('title'), 'busy');
  assert.equal(s.button('a').getAttribute('aria-disabled'), null);
  s.lock('busy');
  assert.equal(s.button('a').getAttribute('aria-disabled'), 'true');
  s.lock(null);
  assert.equal(s.button('a').hasAttribute('aria-disabled'), false);
});

test('the kit exports retitle: a consumer retitles a locked button through it; the reason stays while locked', () => {
  const b = button('Go', () => {}, { title: 'first' });
  lockNode(b, 'refused');
  kit.retitle(b, 'second');
  assert.equal(b.getAttribute('title'), 'refused');
  lockNode(b, null);
  assert.equal(b.getAttribute('title'), 'second');
  assert.equal(typeof kit.lockNode, 'function');
});

test('lock: the own title is the title attribute; lock(true) keeps it, a reason replaces it, false/null/undefined/"" give it back', () => {
  const b = button('Go', () => {}, { title: 'own words' });
  assert.equal(b.getAttribute('title'), 'own words');
  lockNode(b, true);
  assert.equal(b.getAttribute('aria-disabled'), 'true');
  assert.equal(b.getAttribute('title'), 'own words', 'lock(true): the own title kept');
  lockNode(b, 'busy: a run is loading');
  assert.equal(b.getAttribute('title'), 'busy: a run is loading');
  assert.throws(() => lockNode(b, ''), /lockNode\(\): reason must be true, false, null or a non-empty string, got ""/, 'an empty string is no reason');
  for (const off of [false, null, undefined]) {
    lockNode(b, true);
    lockNode(b, off);
    assert.equal(b.hasAttribute('aria-disabled'), false, `lock(${JSON.stringify(off)}) enables`);
    assert.equal(b.getAttribute('title'), 'own words', `lock(${JSON.stringify(off)}) gives the own title back`);
  }
});

test('lock: a control with no own title gets no title attribute back (not an empty one)', () => {
  const raw = document.createElement('button');
  lockNode(raw, 'why not');
  assert.equal(raw.getAttribute('title'), 'why not');
  lockNode(raw, null);
  assert.equal(raw.hasAttribute('title'), false);
});

test('lock: retitle while locked keeps the reason; after unlock the new own title shows', () => {
  const raw = document.createElement('button');
  raw.setAttribute('title', 'first');
  lockNode(raw, 'refused');
  retitleNode(raw, 'second');
  assert.equal(raw.getAttribute('title'), 'refused');
  lockNode(raw, false);
  assert.equal(raw.getAttribute('title'), 'second');
});

test('button returns the bare node: it has no lock method; lockNode(node, why) locks it as aria-disabled, with its reason', () => {
  const b = button('Go', () => {});
  assert.equal(b.tagName, 'BUTTON');
  assert.equal('lock' in b, false);
  lockNode(b, 'busy');
  assert.equal(b.getAttribute('aria-disabled'), 'true');
  assert.equal(b.disabled, false);
  assert.equal(b.getAttribute('title'), 'busy');
});
