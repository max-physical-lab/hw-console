// The listeners of the form controls: onChange / onInput may be null or absent (no listener); anything else must be a function,
// and the error names the builder and the field. select's onChange gets the option's own value (as get() does), and option
// values that are the same text are refused at build and in options().
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { select, checkbox, numberField, slider, seg } = await import('../hwc/web/ui/index.js');

// a listener's exception does not reach dispatchEvent (as in a browser): happy-dom reports it on the window's error event,
// so every fire asserts that nothing threw
const fire = (/** @type {Element} */ node, type) => {
  const errs = [];
  const h = (/** @type {any} */ e) => errs.push(String(e.error?.message ?? e.message));
  win.addEventListener('error', h);
  try { node.dispatchEvent(/** @type {any} */ (new win.Event(type))); } finally { win.removeEventListener('error', h); }
  assert.deepEqual(errs, [], `a ${type} listener threw`);
};

test('select: onChange null or absent is no listener; a pick and set() still work', () => {
  for (const onChange of [null, undefined]) {
    const s = select('run', [['a', 'Alpha'], ['b', 'Beta']], 'a', /** @type {any} */ (onChange));
    const sel = /** @type {HTMLSelectElement} */ (s.root.querySelector('select'));
    sel.value = 'b';
    fire(sel, 'change');
    assert.equal(s.get(), 'b');
    s.set('a');
    assert.equal(s.get(), 'a');
  }
});

test('select: onChange gets the option\'s own value (a number stays a number), the value get() gives', () => {
  const got = [];
  const s = select('speed', [[0.25, '0.25×'], [1, '1×']], 0.25, (v) => got.push(v));
  const sel = /** @type {HTMLSelectElement} */ (s.root.querySelector('select'));
  sel.value = '1';
  fire(sel, 'change');
  assert.deepEqual(got, [1]);
  assert.equal(s.get(), 1);
});

test('select: a non-function onChange throws at build, naming the field and the value', () => {
  assert.throws(() => select('run', [['a', 'A']], 'a', /** @type {any} */ (5)),
    /^Error: select\("run"\): onChange must be a function, got 5; fix: e\.g\. /);
});

test('select: option values that are the same text are refused at build and in options(), naming the value', () => {
  assert.throws(() => select('x', [[1, 'one'], ['1', 'text one']]), /^Error: select\("x"\): option value "1" is listed twice; fix: /);
  const s = select('x', [['a', 'A']], 'a');
  assert.throws(() => s.options([[2, 'two'], ['2', 'again']]), /^Error: select\("x"\)\.options\(\): option value "2" is listed twice; fix: /);
});

test('checkbox: onChange null or absent is no listener; a toggle still sets get()', () => {
  for (const onChange of [null, undefined]) {
    const c = checkbox('c', false, /** @type {any} */ (onChange));
    const box = /** @type {HTMLInputElement} */ (c.root.querySelector('input'));
    box.checked = true;
    fire(box, 'change');
    assert.equal(c.get(), true);
  }
  assert.throws(() => checkbox('c', false, /** @type {any} */ ('x')), /^Error: checkbox\("c"\): onChange must be a function, got "x"; fix: /);
});

test('numberField: onChange null is no listener; a typed value still commits', () => {
  const n = numberField({ label: 'n', min: 0, max: 10, value: 1, onChange: /** @type {any} */ (null) });
  n.input.value = '4';
  fire(n.input, 'change');
  assert.equal(n.get(), 4);
  assert.throws(() => numberField({ label: 'n', value: 1, onChange: /** @type {any} */ (5) }),
    /^Error: numberField\("n"\): onChange must be a function, got 5; fix: /);
});

test('slider: onInput and onChange null or absent are no listeners; a drag and a release still set get()', () => {
  const s = slider({ label: 's', min: 0, max: 10, step: 1, value: 1, onInput: /** @type {any} */ (null), onChange: /** @type {any} */ (undefined) });
  s.range.value = '3';
  fire(s.range, 'input');
  fire(s.range, 'change');
  assert.equal(s.get(), 3);
  assert.throws(() => slider({ label: 's', min: 0, max: 10, onInput: /** @type {any} */ (5) }),
    /^Error: slider\("s"\): onInput must be a function, got 5; fix: /);
  assert.throws(() => slider({ label: 's', min: 0, max: 10, onChange: /** @type {any} */ ('no') }),
    /^Error: slider\("s"\): onChange must be a function, got "no"; fix: /);
});

test('seg: onChange null is no listener; a press still chooses; a non-function throws naming seg', () => {
  const m = seg({ label: 'mode', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], value: 'a', onChange: /** @type {any} */ (null) });
  fire(m.button('b'), 'click');
  assert.equal(m.get(), 'b');
  assert.throws(() => seg({ label: 'mode', options: [{ id: 'a', label: 'A' }], onChange: /** @type {any} */ (5) }),
    /^Error: seg\("mode"\): onChange must be a function, got 5; fix: /);
});
