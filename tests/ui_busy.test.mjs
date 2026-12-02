// busy(node, text): aria-busy and the label swap on a kit button, the text update, the restore at release, the owner's own
// label kept across release, the click guard (a busy control swallows its clicks, a keyboard press included), and the coexistence
// with lockNode (busy never locks: a locked-and-busy control stays locked after release while the lock holds).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { button, toggle } = await import('../hwc/web/ui/controls.js');
const { busy, isBusy } = await import('../hwc/web/ui/busy.js');
const { lockNode } = await import('../hwc/web/ui/lock.js');
const { seg } = await import('../hwc/web/ui/seg.js');
const { put } = await import('../hwc/web/ui/dom.js');

test('busy sets aria-busy and replaces the label; the text updates on a second call; release restores the label and removes aria-busy', () => {
  const b = button('Run', () => {});
  busy(b, 'planning… 0 %');
  assert.equal(b.getAttribute('aria-busy'), 'true');
  assert.equal(b.textContent, 'planning… 0 %');
  assert.equal(isBusy(b), true);
  busy(b, 'planning… 40 %');
  assert.equal(b.textContent, 'planning… 40 %');
  busy(b, null);
  assert.equal(b.hasAttribute('aria-busy'), false);
  assert.equal(b.textContent, 'Run');
  assert.equal(isBusy(b), false);
});

test('a label that is a node comes back as the same node at release', () => {
  const icon = /** @type {any} */ (win.document.createElement('i'));
  const b = button(icon, () => {});
  busy(b, 'wait');
  assert.equal(b.contains(icon), false);
  busy(b, false);
  assert.ok(/** @type {any} */ (b.firstChild) === icon, 'the node label comes back as the same node');
});

test('release on a node that is not busy is a no-op', () => {
  const b = button('Go', () => {});
  assert.doesNotThrow(() => busy(b, null));
  assert.equal(b.textContent, 'Go');
  assert.equal(b.hasAttribute('aria-busy'), false);
});

test('busy never locks: no aria-disabled, no title', () => {
  const b = button('Run', () => {});
  busy(b, 'planning…');
  assert.equal(b.hasAttribute('aria-disabled'), false);
  assert.equal(b.hasAttribute('title'), false);
});

test('a busy button swallows its click; after release the click fires again', () => {
  let n = 0;
  const b = button('Run', () => { n++; });
  busy(b, 'planning…');
  b.click();
  b.click();
  assert.equal(n, 0, 'a busy control fires nothing');
  busy(b, null);
  b.click();
  assert.equal(n, 1);
});

test('a busy seg option and a busy toggle root swallow their clicks, the keyboard press (a click) included', () => {
  let picked = 0;
  const s = seg({ options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], onChange: () => { picked++; } });
  const optB = /** @type {any} */ (s.button('b'));
  busy(optB, '…');
  optB.click();
  assert.equal(picked, 0, 'a busy seg option does not choose');
  busy(optB, null);
  optB.click();
  assert.equal(picked, 1);

  let flips = 0;
  const t = toggle({ label: 'Hold', onChange: () => { flips++; } });
  busy(t.root, 'working');
  t.root.click();
  assert.equal(flips, 0, 'a busy toggle does not flip');
  assert.equal(t.get(), false);
  busy(t.root, null);
  t.root.click();
  assert.equal(flips, 1);
});

test('a locked-and-busy control is swallowed; after release it stays swallowed while the lock holds, then fires after unlock', () => {
  let n = 0;
  const b = button('Run', () => { n++; });
  lockNode(b, 'Power is off');
  busy(b, 'planning…');
  b.click();
  busy(b, null);
  assert.equal(b.getAttribute('aria-disabled'), 'true');
  assert.equal(b.getAttribute('title'), 'Power is off');
  b.click();
  assert.equal(n, 0);
  lockNode(b, null);
  assert.equal(b.hasAttribute('aria-disabled'), false);
  b.click();
  assert.equal(n, 1);
});

test('the owner writes the label while busy (textContent): release keeps the owner content and drops the saved label', () => {
  const b = button('Run', () => {});
  busy(b, 'p');
  b.textContent = 'Stop';
  busy(b, null);
  assert.equal(b.textContent, 'Stop');
  assert.equal(b.hasAttribute('aria-busy'), false);
  assert.equal(isBusy(b), false);
  busy(b, 'again');
  busy(b, null);
  assert.equal(b.textContent, 'Stop', 'the dropped saved label does not come back on a later busy');
});

test('the owner writes the label while busy (put()): release keeps the owner content', () => {
  const b = button('Run', () => {});
  busy(b, 'p');
  put(b, 'Stop');
  busy(b, null);
  assert.equal(b.textContent, 'Stop');
  assert.equal(b.hasAttribute('aria-busy'), false);
});

test('the owner writes a node label while busy: release keeps the owner node, not the saved one', () => {
  const icon = /** @type {any} */ (win.document.createElement('i'));
  const b = button('Run', () => {});
  busy(b, 'p');
  b.replaceChildren(icon);
  busy(b, null);
  assert.ok(/** @type {any} */ (b.firstChild) === icon, 'the owner node stays');
  assert.equal(b.childNodes.length, 1);
});

test('busy again, then release: the label the node had before the first busy comes back (the busy text is busy\'s, not the owner\'s)', () => {
  const b = button('Run', () => {});
  busy(b, 'p 1');
  busy(b, 'p 2');
  busy(b, null);
  assert.equal(b.textContent, 'Run');
  assert.equal(isBusy(b), false);
});

test('owner writes, then busy again with new text, then release: the busy text was busy\'s, so the original label comes back', () => {
  const b = button('Run', () => {});
  busy(b, 'p');
  b.textContent = 'Stop';
  busy(b, 'q');
  busy(b, null);
  assert.equal(b.textContent, 'Run');
});

test('whitespace-only text is refused like an empty one, naming busy() and the fix', () => {
  const b = button('Go', () => {});
  assert.throws(() => busy(b, '   '), /busy\(\): text must be a non-empty string, got "   "; fix:/);
  assert.throws(() => busy(b, '\n\t'), /busy\(\): text must be a non-empty string/);
  assert.equal(isBusy(b), false);
  assert.equal(b.hasAttribute('aria-busy'), false);
});

test('bad arguments throw, naming busy() and the fix', () => {
  const b = button('Go', () => {});
  assert.throws(() => busy(/** @type {any} */ (null), 'x'), /busy\(\): node must be an element, got null/);
  assert.throws(() => busy(b, /** @type {any} */ ('')), /busy\(\): text must be a non-empty string, got ""; fix:/);
  assert.throws(() => busy(b, /** @type {any} */ (3)), /busy\(\): text must be a non-empty string, got 3/);
});

test('the shipped look shows a busy control: aria-busy rule beside the aria-disabled rule, token-only colour (currentColor), no motion', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../hwc/web/look/components.css', import.meta.url), 'utf8');
  const i = css.indexOf(':where(.btn, .seg button, .seg-b, .opt)[aria-busy="true"]');
  assert.ok(i > 0, 'an [aria-busy="true"] rule exists in components.css');
  assert.ok(css.indexOf('[aria-disabled="true"] {') < i && i - css.indexOf('[aria-disabled="true"] {') < 400, 'it sits next to the aria-disabled rule');
  const rule = css.slice(i, css.indexOf('}', i) + 1);
  assert.match(rule, /cursor: progress/);
  assert.match(rule, /currentColor/);
  assert.doesNotMatch(rule, /#|rgb|hsl|animation|transition/, 'no raw colour, no motion');
});
