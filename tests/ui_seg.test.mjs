// The segmented choice (hwc/web/ui/seg.js): the three looks, single selection shown with aria-pressed (plain buttons in a
// role=group: no tab or radio roles), a press fires once, set() paints silently, a locked option does nothing, and
// retitling a locked option keeps the lock's reason.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { seg } = await import('../hwc/web/ui/seg.js');

const OPTS = [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta', title: 'the second' }, { id: 'c', label: 'Gamma' }];
const on = (/** @type {HTMLElement} */ root) => [...root.querySelectorAll('button.on')].map((b) => b.textContent);
const pressed = (/** @type {HTMLElement} */ root) => [...root.querySelectorAll('button')].map((b) => b.getAttribute('aria-pressed'));

test('light: div.seg, a role=group with the label; plain buttons with aria-pressed; exactly one .on', () => {
  const picks = [];
  const s = seg({ options: OPTS, value: 'b', onChange: (id) => picks.push(id), label: 'mode' });
  assert.equal(s.root.tagName, 'DIV');
  assert.equal(s.root.className, 'seg');
  assert.equal(s.root.getAttribute('role'), 'group');
  assert.equal(s.root.getAttribute('aria-label'), 'mode');
  assert.deepEqual(pressed(s.root), ['false', 'true', 'false']);
  assert.deepEqual(on(s.root), ['Beta']);
  assert.equal(s.get(), 'b');
  assert.equal(s.button('b').title, 'the second');
});

test('no tab or radio roles and no aria-checked or aria-selected anywhere: the roles would promise keys we do not handle', () => {
  for (const look of /** @type {const} */ (['light', 'dark', 'tabs'])) {
    const s = seg({ options: OPTS, value: 'a', look });
    assert.deepEqual([...s.root.querySelectorAll('[role]')], [], `${look}: no role on the buttons`);
    assert.equal(s.root.getAttribute('role'), 'group');
    assert.equal(s.root.querySelectorAll('[aria-checked], [aria-selected]').length, 0);
  }
  assert.equal(seg({ options: OPTS }).root.hasAttribute('aria-label'), false, 'no label: no aria-label');
});

test('looks: dark is .seg.dark, size sm adds .sm, tabs is .segbar with .seg-b buttons, all aria-pressed', () => {
  assert.equal(seg({ options: OPTS, look: 'dark' }).root.className, 'seg dark');
  assert.equal(seg({ options: OPTS, size: 'sm' }).root.className, 'seg sm');
  const t = seg({ options: OPTS, look: 'tabs', value: 'c' });
  assert.equal(t.root.className, 'segbar');
  const tabs = [...t.root.querySelectorAll('button')];
  assert.ok(tabs.every((b) => b.className === 'seg-b' || b.className === 'seg-b on'));
  assert.deepEqual(pressed(t.root), ['false', 'false', 'true']);
});

test('a press fires onChange once with the new id, moves .on and aria-pressed; a press on the chosen one does nothing', () => {
  const picks = [];
  const s = seg({ options: OPTS, value: 'a', onChange: (id) => picks.push(id) });
  s.button('b').click();
  assert.deepEqual(picks, ['b']);
  assert.equal(s.get(), 'b');
  assert.deepEqual(on(s.root), ['Beta']);
  assert.equal(s.button('a').getAttribute('aria-pressed'), 'false');
  s.button('b').click();
  assert.deepEqual(picks, ['b'], 'the chosen option again: no fire');
});

test('set paints without firing; set(null) clears the choice', () => {
  const picks = [];
  const s = seg({ options: OPTS, value: 'a', onChange: (id) => picks.push(id) });
  s.set('c');
  assert.deepEqual(picks, []);
  assert.deepEqual(on(s.root), ['Gamma']);
  assert.equal(s.get(), 'c');
  s.set(null);
  assert.deepEqual(on(s.root), []);
  assert.equal(s.get(), null);
});

test('lock with a string disables every option with that reason; lock(null) enables them', () => {
  const picks = [];
  const s = seg({ options: OPTS, value: 'a', onChange: (id) => picks.push(id) });
  s.lock('busy');
  for (const id of ['a', 'b', 'c']) {
    assert.equal(s.button(id).getAttribute('aria-disabled'), 'true');
    assert.equal(s.button(id).title, 'busy');
  }
  s.button('b').click();
  assert.deepEqual(picks, [], 'a press on a locked option does nothing');
  s.lock(null);
  assert.equal(s.button('b').hasAttribute('aria-disabled'), false);
  assert.equal(s.button('b').title, 'the second', 'own title back');
  assert.equal(s.button('a').title, '');
});

test('lock(true) disables every option and keeps each own title', () => {
  const s = seg({ options: OPTS, value: 'a' });
  s.lock(true);
  assert.equal(s.button('b').getAttribute('aria-disabled'), 'true');
  assert.equal(s.button('b').title, 'the second');
  s.lock(false);
  assert.equal(s.button('b').hasAttribute('aria-disabled'), false);
});

test('lock with a function locks per id; a locked id stays put and the rest press', () => {
  const picks = [];
  const s = seg({ options: OPTS, value: 'a', onChange: (id) => picks.push(id) });
  s.lock((id) => (id === 'c' ? 'not yet' : null));
  assert.equal(s.button('c').getAttribute('aria-disabled'), 'true');
  assert.equal(s.button('c').title, 'not yet');
  assert.equal(s.button('b').hasAttribute('aria-disabled'), false);
  s.button('c').click();
  s.button('b').click();
  assert.deepEqual(picks, ['b']);
});

test('retitle while locked keeps the lock reason as the title; after unlock the new title shows', () => {
  const s = seg({ options: OPTS, value: 'a' });
  s.lock((id) => (id === 'b' ? 'the host refuses it' : null));
  s.retitle('b', 'Beta, new words');
  assert.equal(s.button('b').title, 'the host refuses it');
  assert.equal(s.button('b').getAttribute('aria-disabled'), 'true');
  s.lock(null);
  assert.equal(s.button('b').title, 'Beta, new words');
  assert.equal(s.button('b').hasAttribute('aria-disabled'), false);
});

test('duplicate option ids throw, naming the id, what it got and a fix', () => {
  assert.throws(() => seg({ options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'a', label: 'A2' }] }),
    /^Error: seg: option id must be unique, got "a" twice; fix: give each option its own id/);
});

test('a value or set(id) that is not an option throws, naming it and listing the options; null is none', () => {
  assert.throws(() => seg({ options: OPTS, value: 'nope' }), /^Error: seg: value must be one of the options \(a, b, c\), got "nope"; fix: pass one of those, or null for none$/);
  const s = seg({ options: OPTS, value: 'a', label: 'mode' });
  assert.throws(() => s.set('zz'), /seg\("mode"\)\.set\(\): id must be one of the options \(a, b, c\), got "zz"/);
  assert.equal(s.get(), 'a', 'a refused set leaves the choice');
  s.set(null);
  assert.equal(s.get(), null);
  assert.deepEqual(on(s.root), []);
  assert.equal(seg({ options: OPTS, value: null }).get(), null);
});

test('an option may carry attrs, passed to its button (aria-label, data-*); tabs keep seg-b beside its class', () => {
  const s = seg({ options: [{ id: 'a', label: 'A', attrs: { 'aria-label': 'Alpha button', 'data-k': '7' } }, { id: 'b', label: 'B' }], look: 'tabs' });
  assert.equal(s.button('a').getAttribute('aria-label'), 'Alpha button');
  assert.equal(s.button('a').getAttribute('data-k'), '7');
  assert.equal(s.button('a').className, 'seg-b');
  const extra = seg({ options: [{ id: 'a', label: 'A', attrs: { class: 'extra' } }], look: 'tabs' });
  assert.equal(extra.button('a').className, 'seg-b extra');
});

test('refire: an option with refire fires onChange on a press of the chosen option too (ask again); a plain one does not', () => {
  const picks = [];
  const s = seg({ options: [{ id: 'ask', label: 'Ask again', refire: true }, { id: 'keep', label: 'Keep' }], value: 'ask', onChange: (id) => picks.push(id) });
  s.button('ask').click();
  assert.deepEqual(picks, ['ask'], 'the chosen refire option fires');
  assert.equal(s.get(), 'ask');
  const plain = seg({ options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], value: 'a', onChange: (id) => picks.push(`plain ${id}`) });
  plain.button('a').click();
  assert.deepEqual(picks, ['ask'], 'a plain chosen option does not fire');
});

test('an option label may be a Node: the button holds the node (an icon and its text)', () => {
  const icon = document.createElement('i');
  const s = seg({ options: [{ id: 'a', label: /** @type {any} */ (icon) }, { id: 'b', label: 'Beta' }] });
  assert.ok(s.button('a').firstChild === icon, 'the node is the label');
});

test('option attrs: a non-object throws, naming the seg and the option id; attrs.class is merged into the option class', () => {
  assert.throws(() => seg({ label: 'mode', options: [{ id: 'b', label: 'B', attrs: /** @type {any} */ ('aria') }] }),
    /seg\("mode"\): options\[0\]\.attrs must be an object, got "aria"; fix: e\.g\. \{ class: "btn" \}/);
  const t = seg({ options: [{ id: 'a', label: 'A', attrs: { class: 'extra', 'data-k': '1' } }], look: 'tabs' });
  assert.equal(t.button('a').className, 'seg-b extra');
  assert.equal(t.button('a').getAttribute('data-k'), '1');
});

test('an option attrs holding a listener throws, pointing at onChange (the press goes there, not through attrs)', () => {
  assert.throws(() => seg({ options: [{ id: 'a', label: 'A', attrs: { onclick: () => {} } }] }), /seg: options\[0\]\.attrs\.onclick is a listener, got function; fix: pass it as onChange, not in attrs/);
});

test('options: a non-empty array; each option is { id, label } with a non-empty string id and a string or node label', () => {
  assert.throws(() => seg({ options: [] }), /^Error: seg: options must be a non-empty array, got an empty array; fix: e\.g\. options: \[\{ id: "a", label: "A" \}\]$/);
  assert.throws(() => seg({ options: [{ id: 'a', label: 'A' }, /** @type {any} */ ('b')] }), /seg: options\[1\] must be \{ id, label \}, got "b"; fix: /);
  assert.throws(() => seg({ options: [{ id: '', label: 'A' }] }), /seg: options\[0\]\.id must be a non-empty string, got ""; fix: /);
  assert.throws(() => seg({ options: [{ id: /** @type {any} */ (3), label: 'A' }] }), /seg: options\[0\]\.id must be a non-empty string, got 3/);
  assert.throws(() => seg({ label: 'mode', options: [{ id: 'a', label: /** @type {any} */ (3) }] }),
    /^Error: seg\("mode"\): options\[0\]\.label must be a string or a node, got 3; fix: /);
  assert.doesNotThrow(() => seg({ options: [{ id: 'a', label: document.createElement('i') }] }), 'a node is a label');
});

test('groups: an option inside a group is checked the same way, named groups[i].options[j]', () => {
  assert.throws(() => seg({ groups: [{ caption: 'G', options: [{ id: 'a', label: 'A' }, { id: 'b', label: /** @type {any} */ (null) }] }] }),
    /seg: groups\[0\]\.options\[1\]\.label must be a string or a node, got null; fix: /);
  assert.throws(() => seg({ groups: [{ caption: 'G', options: [/** @type {any} */ (null)] }] }),
    /seg: groups\[0\]\.options\[0\] must be \{ id, label \}, got null; fix: /);
});
