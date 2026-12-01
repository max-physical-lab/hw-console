// svgFrom(markup) (hwc/web/ui/dom.js): the one owner of markup -> node for icons. Parses with DOMParser (image/svg+xml), adds the SVG
// namespace when the root has no xmlns, returns an imported node of this document. A parse error or a root that is not <svg> fails
// through fail() (a "<who>: <what>; fix: <example>" error).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
globalThis.DOMParser = /** @type {any} */ (win.DOMParser);
const { svgFrom } = await import('../hwc/web/ui/dom.js');
const SVG = 'http://www.w3.org/2000/svg';

test('svgFrom returns the svg node in the SVG namespace, owned by this document, with its children', () => {
  const s = svgFrom('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2"><rect width="1" height="1"/></svg>');
  assert.equal(s.localName, 'svg');
  assert.equal(s.namespaceURI, SVG);
  assert.equal(s.ownerDocument, document);
  assert.equal(s.getAttribute('viewBox'), '0 0 2 2');
  assert.equal(s.querySelector('rect')?.namespaceURI, SVG);
});

test('an svg without xmlns still gets the SVG namespace', () => {
  const s = svgFrom('<svg viewBox="0 0 4 4"><circle r="1"/></svg>');
  assert.equal(s.namespaceURI, SVG);
  assert.equal(s.querySelector('circle')?.namespaceURI, SVG);
});

test('a root that is not svg is refused, naming the root it got', () => {
  assert.throws(() => svgFrom('<g><rect/></g>'), /svgFrom\(\): .*root must be <svg>, got <g>; fix: /);
});

test('markup that does not parse is refused with the parser error', () => {
  assert.throws(() => svgFrom('<svg><rect></svg>'), /svgFrom\(\): markup must be well-formed SVG .*; fix: /);
});

test('markup that is not a string is refused, naming the value', () => {
  assert.throws(() => svgFrom(/** @type {any} */ (42)), /svgFrom\(\): markup must be a string, got 42; fix: /);
});
