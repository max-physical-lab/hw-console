// The button (hwc/web/ui/controls.js) under happy-dom: variant and shape classes (the pill is shape 'pill', emitting .opt),
// variant and shape values are checked, attrs.class is merged, a null onClick is no listener, a Node label is appended, and
// an empty title is not written.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { button } = await import('../hwc/web/ui/controls.js');
const { el } = await import('../hwc/web/ui/dom.js');

test('variants: primary, danger, quiet and none are .btn plus the variant; size sm adds .sm', () => {
  assert.equal(button('Go', () => {}).className, 'btn');
  assert.equal(button('Go', () => {}, { variant: 'primary' }).className, 'btn primary');
  assert.equal(button('Go', () => {}, { variant: 'danger' }).className, 'btn danger');
  assert.equal(button('Go', () => {}, { variant: 'quiet', size: 'sm' }).className, 'btn quiet sm');
});

test('shape pill emits .opt (and .opt danger for a danger pill); shape btn is the default', () => {
  assert.equal(button('Go', () => {}, { shape: 'pill' }).className, 'opt');
  assert.equal(button('Go', () => {}, { shape: 'pill', variant: 'danger' }).className, 'opt danger');
  assert.equal(button('Go', () => {}, { shape: 'btn' }).className, 'btn');
});

test('a pill with primary or quiet throws, naming the shape, the variant and a fix', () => {
  assert.throws(() => button('Go', () => {}, { shape: 'pill', variant: 'primary' }),
    /button\("Go"\): shape "pill" takes variant "" or "danger", got "primary"; fix: shape "btn" for a primary button/);
  assert.throws(() => button('Go', () => {}, { shape: 'pill', variant: 'quiet' }), /shape "pill" takes variant "" or "danger", got "quiet"/);
});

test('variant "pill" is now shape "pill": it throws with that fix; unknown variant and shape values name the field', () => {
  assert.throws(() => button('Go', () => {}, { variant: /** @type {any} */ ('pill') }), /button\("Go"\): variant must be '', 'primary', 'danger' or 'quiet', got "pill"; fix: the pill is a shape now: \{ shape: "pill" \}/);
  assert.throws(() => button('Go', () => {}, { variant: /** @type {any} */ ('loud') }), /button\("Go"\): variant must be '', 'primary', 'danger' or 'quiet', got "loud"/);
  assert.throws(() => button('Go', () => {}, { shape: /** @type {any} */ ('round') }), /button\("Go"\): shape must be 'btn' or 'pill', got "round"/);
});

test('attrs.class is merged (appended) with the kit classes, not dropped', () => {
  assert.equal(button('×', () => {}, { variant: 'quiet', attrs: { class: 'x' } }).className, 'btn quiet x');
  assert.equal(button('Go', () => {}, { shape: 'pill', attrs: { class: 'topbar-x' } }).className, 'opt topbar-x');
});

test('onClick null: no listener and no throw; a non-function onClick throws, naming the label and the value', () => {
  const b = button('Go', null);
  assert.doesNotThrow(() => b.click());
  assert.throws(() => button('Go', /** @type {any} */ ('x')), /button\("Go"\): onClick must be a function or null, got "x"/);
});

test('a Node label is appended as the content (an icon and its text)', () => {
  const content = el('span', {}, el('i', { class: 'ic' }), ' Save');
  const b = button(/** @type {any} */ (content), () => {});
  assert.equal(b.querySelector('.ic') !== null, true);
  assert.equal(b.textContent, ' Save');
});

test('an empty title is not written; a title given (or from attrs) is', () => {
  assert.equal(button('Go', () => {}).hasAttribute('title'), false);
  assert.equal(button('Go', () => {}, { title: 'own' }).getAttribute('title'), 'own');
  assert.equal(button('Go', () => {}, { attrs: { title: 'from attrs' } }).getAttribute('title'), 'from attrs');
});
