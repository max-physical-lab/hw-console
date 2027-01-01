// The DOM plumbing (hwc/web/ui/dom.js): el and svg leave off a null, undefined or false attribute; on<event> keys are
// listeners; fetchJSON names the URL and the status when it fails.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { el, svg, checkAttrs } = await import('../hwc/web/ui/dom.js');
const { fetchJSON } = await import('../hwc/web/ui/fetchjson.js');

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
    assert.equal(err.message, 'fetchJSON("./runs/gone.json"): status must be 2xx, got 404; fix: serve the JSON at that URL');
  } finally {
    globalThis.fetch = real;
  }
});

test('el: attrs must be an object (or none): a positional string throws, naming the tag and the value', () => {
  assert.throws(() => el('div', /** @type {any} */ ('topbar sys')), /^Error: el\("div"\): attrs must be an object, got "topbar sys"; fix: e\.g\. \{ class: "btn" \}$/);
  assert.throws(() => el('p', /** @type {any} */ (3)), /el\("p"\): attrs must be an object, got 3; fix: /);
  assert.equal(el('p', null, 'x').textContent, 'x', 'null: none');
  assert.equal(el('p', undefined, 'x').textContent, 'x', 'undefined: none');
});

test('el and svg skip false children and attributes like null; svg takes the same attrs-object rule', () => {
  const p = el('p', {}, false, 'x', null, undefined);
  assert.equal(p.childNodes.length, 1);
  assert.equal(p.textContent, 'x');
  assert.throws(() => svg('rect', /** @type {any} */ ('cls')), /svg\("rect"\): attrs must be an object, got "cls"; fix: /);
});

test('fetchJSON: a network error and a body that is not JSON both name the URL; the cause is kept', async () => {
  const real = globalThis.fetch;
  try {
    const boom = new TypeError('Failed to fetch');
    globalThis.fetch = async () => { throw boom; };
    const e1 = await fetchJSON('./runs/x.json').then(() => null, (e) => e);
    assert.match(e1.message, /^fetchJSON\("\.\/runs\/x\.json"\): request must reach the server, got a network error \(Failed to fetch\); fix: /);
    assert.equal(e1.cause, boom);
    globalThis.fetch = async () => new Response('<html>', { status: 200 });
    const e2 = await fetchJSON('./runs/bad.json').then(() => null, (e) => e);
    assert.match(e2.message, /^fetchJSON\("\.\/runs\/bad\.json"\): body must be JSON, got a parse error \(.*\); fix: /);
    assert.ok(e2.cause, 'the parser error is the cause');
  } finally {
    globalThis.fetch = real;
  }
});

test('on<event> keys are listeners in any letter case: onClick and onclick both listen for click', () => {
  let n = 0;
  const b = el('button', { onClick: () => { n += 1; } });
  b.click();
  assert.equal(n, 1, 'onClick is the click listener');
  assert.equal(el('button', { onclick: null }).hasAttribute('onclick'), false, 'a null listener is ignored');
});

test('a listener in attrs under any letter case throws in a control, naming the key and where it goes', () => {
  assert.throws(() => checkAttrs('button("Go")', { OnClick: () => {} }, 'the onClick argument'),
    /^Error: button\("Go"\): attrs\.OnClick is a listener, got function; fix: pass it as the onClick argument, not in attrs$/);
  assert.doesNotThrow(() => checkAttrs('button("Go")', { onclick: null }, 'the onClick argument'), 'a null on* value is allowed');
  assert.doesNotThrow(() => checkAttrs('el("p")', { onClick: null }));
});

test('el and card: a child is a node, a string, a number, null, undefined or false; an array or an object throws, with the spread', async () => {
  const { card } = await import('../hwc/web/ui/card.js');
  assert.equal(el('p', {}, 1, null, undefined, false, 'x').textContent, '1x');
  const list = /** @type {any} */ (['a', 'b']);
  assert.throws(() => el('div', {}, list), /^Error: el\("div"\): child 0 must be a node, a string, a number, null or false, got \["a","b"\]; fix: .*\.\.\.nodes/);
  assert.throws(() => el('p', {}, 'ok', /** @type {any} */ ({ x: 1 })), /^Error: el\("p"\): child 1 must be .*got \{"x":1\}; fix: .*\.\.\.nodes/);
  assert.throws(() => card('T', /** @type {any} */ (['x'])), /^Error: card\("T"\): child 0 must be .*got \["x"\]; fix: .*\.\.\.nodes/);
  assert.equal(card('T', 'x').querySelector('h2')?.textContent, 'T');
});

test('store.set: a circular value throws a kit error naming the key, not a raw TypeError (coordinator item 14)', async () => {
  const { store } = await import('../hwc/web/ui/store.js');
  globalThis.localStorage = win.localStorage;
  /** @type {any} */
  const c = { name: 'loop' };
  c.self = c;
  assert.throws(() => store.set('run.cfg', c), /store\.set\("run\.cfg"\): value must be JSON .*got .*; fix: /);
  assert.throws(() => store.set('run.big', { n: 1n }), /store\.set\("run\.big"\): value must be JSON/);
});
