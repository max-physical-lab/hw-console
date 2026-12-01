// svgFrom refuses what an icon may not carry (hwc/web/ui/dom.js): a root in another namespace, an on* attribute, a javascript: URL in
// any href (xlink:href too, whitespace and control characters ignored), a script element and a foreignObject element. Each refusal
// names the element or attribute, through fail(). A plain icon with the same shapes passes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
globalThis.DOMParser = /** @type {any} */ (win.DOMParser);
const { svgFrom } = await import('../hwc/web/ui/dom.js');

const ok = (/** @type {string} */ body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2">${body}</svg>`;

test('a root in another namespace is refused, naming the root and its namespace', () => {
  assert.throws(() => svgFrom('<svg xmlns="urn:x"><rect/></svg>'),
    /svgFrom\(\): root must be <svg> in http:\/\/www\.w3\.org\/2000\/svg, got <svg> in urn:x; fix: /);
});

test('an on* attribute is refused, naming the attribute and its element (any case)', () => {
  assert.throws(() => svgFrom(ok('<rect width="1" height="1" onclick="go()"/>')), /svgFrom\(\): attribute onclick on <rect> is an event handler, not allowed in an icon; fix: /);
  assert.throws(() => svgFrom(ok('<circle r="1" OnLoad="x()"/>')), /svgFrom\(\): attribute OnLoad on <circle> is an event handler/);
  assert.throws(() => svgFrom('<svg onload="x()"/>'), /svgFrom\(\): attribute onload on <svg> is an event handler/, 'the root too');
});

test('a javascript: URL in href or xlink:href is refused, naming the attribute and its element', () => {
  assert.throws(() => svgFrom(ok('<a href="javascript:alert(1)"><rect/></a>')), /svgFrom\(\): attribute href on <a> is a javascript: URL, not allowed in an icon; fix: /);
  const xl = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 2 2"><a xlink:href="javascript:x()"><rect/></a></svg>';
  assert.throws(() => svgFrom(xl), /svgFrom\(\): attribute xlink:href on <a> is a javascript: URL/);
  assert.throws(() => svgFrom(ok('<a href=" JaVa\tscript:x()"/>')), /is a javascript: URL/, 'a case, whitespace and tab trick is the same URL');
});

test('a script element is refused, naming it', () => {
  assert.throws(() => svgFrom(ok('<script>x()</script>')), /svgFrom\(\): element <script> is not allowed in an icon; fix: /);
});

test('a foreignObject element is refused, naming it', () => {
  assert.throws(() => svgFrom(ok('<foreignObject width="1" height="1"><div/></foreignObject>')), /svgFrom\(\): element <foreignObject> is not allowed in an icon; fix: /);
});

test('a plain icon with shapes, text, a fragment href and a https href passes', () => {
  const s = svgFrom(ok('<g><rect width="1" height="1"/><text>a</text></g><a href="#x"><circle r="1"/></a><a href="https://example.org/">x</a>'));
  assert.equal(s.localName, 'svg');
  assert.equal(s.querySelectorAll('rect').length, 1);
});
