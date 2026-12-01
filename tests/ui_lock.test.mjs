// The lock's visible reason (hwc/web/ui/lock.js): lock(why, hint) writes the reason into the hint element and points the
// control at it (aria-describedby); any later lock or unlock releases it. Every control with lock takes the hint too, and
// the kit exports retitle (the one way to change a control's own title).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { lockNode, retitleNode } = await import('../hwc/web/ui/lock.js');
const { button, select, checkbox, numberField, slider } = await import('../hwc/web/ui/controls.js');
const { seg } = await import('../hwc/web/ui/seg.js');
const { note } = await import('../hwc/web/ui/status.js');
const kit = await import('../hwc/web/ui/index.js');

test('lockNode(node, why, hint): the reason is the hint text, and the node is described by the hint (it gets an id if it has none)', () => {
  const b = button('Go', () => {});
  const hint = note().root;
  lockNode(b, 'busy: a run is loading', hint);
  assert.equal(hint.textContent, 'busy: a run is loading');
  assert.ok(hint.id, 'the hint has an id now');
  assert.equal(b.getAttribute('aria-describedby'), hint.id);
  assert.equal(b.getAttribute('title'), 'busy: a run is loading', 'the title keeps the reason too');
});

test('an existing hint id is kept; unlock clears the hint text and the aria-describedby', () => {
  const b = button('Go', () => {});
  const hint = note().root;
  hint.id = 'why-here';
  lockNode(b, 'refused', hint);
  assert.equal(b.getAttribute('aria-describedby'), 'why-here');
  lockNode(b, null, hint);
  assert.equal(hint.textContent, '', 'unlock clears the hint');
  assert.equal(b.hasAttribute('aria-describedby'), false);
});

test('lock(true, hint) has no reason to show: the hint stays empty and nothing is described by it', () => {
  const b = button('Go', () => {});
  const hint = note().root;
  lockNode(b, true, hint);
  assert.equal(b.disabled, true);
  assert.equal(hint.textContent, '');
  assert.equal(b.hasAttribute('aria-describedby'), false);
});

test('a later lock without a hint releases the previous hint', () => {
  const b = button('Go', () => {});
  const hint = note().root;
  lockNode(b, 'first', hint);
  lockNode(b, 'second');
  assert.equal(hint.textContent, '');
  assert.equal(b.hasAttribute('aria-describedby'), false);
  assert.equal(b.getAttribute('title'), 'second');
});

test('select, checkbox, numberField and slider take lock(why, hint) with the same meaning; unlock clears it', () => {
  const hint = note().root;
  const s = select('run', [['a', 'A']], 'a');
  const c = checkbox('Ghost', false);
  const n = numberField({ label: 'k', value: 1 });
  const r = slider({ label: 't', min: 0, max: 1, value: 0.5 });
  for (const [ctl, node] of /** @type {Array<[{ lock: (w: any, h: any) => void }, HTMLInputElement | HTMLSelectElement]>} */ ([[s, s.root.querySelector('select')], [c, c.root.querySelector('input')], [n, n.input], [r, r.range]])) {
    ctl.lock('needs power', hint);
    assert.equal(node.disabled, true);
    assert.equal(hint.textContent, 'needs power');
    assert.equal(node.getAttribute('aria-describedby'), hint.id);
    ctl.lock(null, hint);
    assert.equal(node.disabled, false);
    assert.equal(hint.textContent, '');
    assert.equal(node.hasAttribute('aria-describedby'), false);
  }
  r.lock('the box too', hint);
  assert.equal(r.num.getAttribute('aria-describedby'), hint.id, 'the number box is described too');
});

test('seg.lock(why, hint): every option is described by the hint, and the reason is shown once there', () => {
  const hint = note().root;
  const s = seg({ options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], value: 'a' });
  s.lock('busy', hint);
  assert.equal(hint.textContent, 'busy');
  assert.equal(s.button('b').getAttribute('aria-describedby'), hint.id);
  assert.equal(s.button('a').getAttribute('aria-describedby'), hint.id);
  s.lock(null, hint);
  assert.equal(hint.textContent, '');
  assert.equal(s.button('a').hasAttribute('aria-describedby'), false);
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
  assert.equal(b.disabled, true);
  assert.equal(b.getAttribute('title'), 'own words', 'lock(true): the own title kept');
  lockNode(b, 'busy: a run is loading');
  assert.equal(b.getAttribute('title'), 'busy: a run is loading');
  for (const off of [false, null, undefined, '']) {
    lockNode(b, true);
    lockNode(b, off);
    assert.equal(b.disabled, false, `lock(${JSON.stringify(off)}) enables`);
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

test('a shared hint: two controls with their own reasons both show in it, joined with " · "; the same reason shows once', () => {
  const hint = note().root;
  const a = button('A', () => {});
  const b = button('B', () => {});
  const c = button('C', () => {});
  lockNode(a, 'needs power', hint);
  lockNode(b, 'busy', hint);
  lockNode(c, 'busy', hint);
  assert.equal(hint.textContent, 'needs power · busy');
  assert.equal(a.getAttribute('aria-describedby'), hint.id);
  assert.equal(c.getAttribute('aria-describedby'), hint.id);
});

test('two controls sharing one hint: unlocking one removes only its reason; the other keeps its own', () => {
  const hint = note().root;
  const a = button('A', () => {});
  const b = button('B', () => {});
  lockNode(a, 'first reason', hint);
  lockNode(b, 'second reason', hint);
  lockNode(a, null);
  assert.equal(hint.textContent, 'second reason');
  assert.equal(a.hasAttribute('aria-describedby'), false);
  assert.equal(b.getAttribute('aria-describedby'), hint.id);
  lockNode(b, null);
  assert.equal(hint.textContent, '');
});

test('a node locked on another hint leaves the first one: its reason is gone from there', () => {
  const first = note().root;
  const second = note().root;
  const a = button('A', () => {});
  lockNode(a, 'here', first);
  lockNode(a, 'there', second);
  assert.equal(first.textContent, '');
  assert.equal(second.textContent, 'there');
});

test('seg.lock(fn, hint): each option locked for its own reason shows in the hint, joined', () => {
  const hint = note().root;
  const s = seg({ options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }], value: 'a' });
  s.lock((id) => (id === 'b' ? 'needs power' : id === 'c' ? 'busy' : null), hint);
  assert.equal(hint.textContent, 'needs power · busy');
  assert.equal(s.button('a').disabled, false);
  assert.equal(s.button('b').getAttribute('aria-describedby'), hint.id);
  s.lock(null, hint);
  assert.equal(hint.textContent, '');
});

test('button returns the bare node: it has no lock method; lockNode(node, why, hint) locks it', () => {
  const b = button('Go', () => {});
  assert.equal(b.tagName, 'BUTTON');
  assert.equal('lock' in b, false);
  const hint = note().root;
  lockNode(b, 'busy', hint);
  assert.equal(b.disabled, true);
  assert.equal(hint.textContent, 'busy');
});
