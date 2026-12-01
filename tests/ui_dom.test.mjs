// The DOM plumbing (hwc/web/ui/dom.js): el and svg leave off a null, undefined or false attribute; on<event> keys are
// listeners; fetchJSON names the URL and the status when it fails.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { el, svg, fetchJSON } = await import('../hwc/web/ui/dom.js');

test('el: a null, undefined or false attribute is left off; other values are written as attributes', () => {
  const e = el('input', { type: 'checkbox', hidden: false, title: null, 'data-x': undefined, value: '3', disabled: '' });
  assert.equal(e.hasAttribute('hidden'), false, 'false: off');
  assert.equal(e.hasAttribute('title'), false, 'null: off');
  assert.equal(e.hasAttribute('data-x'), false, 'undefined: off');
  assert.equal(e.getAttribute('value'), '3');
  assert.equal(e.hasAttribute('disabled'), true, 'an empty string is a value');
  assert.equal(el('p', { class: 'note keep1' }).className, 'note keep1');
});

test('el: on<event> keys are listeners; null and undefined children are skipped', () => {
  let n = 0;
  const b = el('button', { onclick: () => { n += 1; } }, null, 'go', undefined);
  b.click();
  assert.equal(n, 1);
  assert.equal(b.textContent, 'go');
  assert.equal(b.childNodes.length, 1);
});

test('svg: the same attribute rule (null, undefined and false left off), in the SVG namespace', () => {
  const s = svg('rect', { x: 1, y: null, width: undefined, hidden: false, class: 'cell' });
  assert.equal(s.namespaceURI, 'http://www.w3.org/2000/svg');
  assert.equal(s.getAttribute('x'), '1');
  assert.equal(s.hasAttribute('y'), false);
  assert.equal(s.hasAttribute('width'), false);
  assert.equal(s.hasAttribute('hidden'), false);
  assert.equal(s.getAttribute('class'), 'cell');
});

test('fetchJSON: the JSON on a 2xx answer; a failed status throws naming the URL and the status', async () => {
  const real = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response('{"ok":true}', { status: 200 });
    assert.deepEqual(await fetchJSON('./runs/index.json'), { ok: true });
    globalThis.fetch = async () => new Response('nope', { status: 404 });
    const err = await fetchJSON('./runs/gone.json').then(() => null, (e) => e);
    assert.equal(err.message, 'GET ./runs/gone.json: HTTP 404');
  } finally {
    globalThis.fetch = real;
  }
});
