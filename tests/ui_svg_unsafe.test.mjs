// svgFrom refuses what an icon may not carry (hwc/web/ui/dom.js): an on* attribute on any element, a javascript: or data: URL value on
// any attribute (whitespace and control characters ignored), and every element outside the allowlist (ui_svg_allowlist.test.mjs has
// the per-class cases). Each refusal names the element or attribute, through fail(). A plain icon with the same shapes passes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
globalThis.DOMParser = /** @type {any} */ (win.DOMParser);
const { svgFrom } = await import('../hwc/web/ui/dom.js');

const ok = (/** @type {string} */ body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2">${body}</svg>`;
const XL = 'xmlns:xlink="http://www.w3.org/1999/xlink"';

test('a root in another namespace is refused, naming the root and its namespace', () => {
  assert.throws(() => svgFrom('<svg xmlns="urn:x"><rect/></svg>'),
    /svgFrom\(\): root must be <svg> in http:\/\/www\.w3\.org\/2000\/svg, got <svg> in urn:x; fix: /);
});

test('an on* attribute is refused, naming the attribute and its element (any case)', () => {
  assert.throws(() => svgFrom(ok('<rect width="1" height="1" onclick="go()"/>')), /svgFrom\(\): attribute onclick on <rect> is an event handler, not allowed in an icon; fix: /);
  assert.throws(() => svgFrom(ok('<circle r="1" OnLoad="x()"/>')), /svgFrom\(\): attribute OnLoad on <circle> is an event handler/);
  assert.throws(() => svgFrom('<svg onload="x()"/>'), /svgFrom\(\): attribute onload on <svg> is an event handler/, 'the root too');
});

test('a javascript: URL in href or xlink:href is refused on any allowed element, naming the attribute and its element', () => {
  assert.throws(() => svgFrom(ok('<rect href="javascript:alert(1)"/>')), /svgFrom\(\): attribute href on <rect> is a javascript: URL, not allowed in an icon; fix: /);
  assert.throws(() => svgFrom(`<svg xmlns="http://www.w3.org/2000/svg" ${XL} viewBox="0 0 2 2"><path xlink:href="javascript:x()" d="M0 0"/></svg>`),
    /svgFrom\(\): attribute xlink:href on <path> is a javascript: URL/);
  assert.throws(() => svgFrom(ok('<path href=" JaVa\tscript:x()" d="M0 0"/>')), /is a javascript: URL/, 'a case, whitespace and tab trick is the same URL');
});

test('a data: URL value is refused on any attribute, naming it', () => {
  assert.throws(() => svgFrom(ok('<rect fill="data:text/html,x"/>')), /svgFrom\(\): attribute fill on <rect> is a data: URL, not allowed in an icon; fix: /);
  assert.throws(() => svgFrom(ok('<path href=" DATA:image/svg+xml,x" d="M0 0"/>')), /attribute href on <path> is a data: URL/);
});

test('a plain icon with shapes, text, groups, gradients, a clipPath, a fragment use and a symbol passes', () => {
  const s = svgFrom(`<svg xmlns="http://www.w3.org/2000/svg" ${XL} viewBox="0 0 2 2"><defs><linearGradient id="g"><stop offset="0"/></linearGradient><clipPath id="c"><rect width="1" height="1"/></clipPath>'
    + '<symbol id="dot"><circle r="1"/></symbol></defs><g><rect width="1" height="1" fill="url(#g)"/><text>a</text></g>'
    + '<use href="#dot"/><use xlink:href="#dot"/></svg>`);
  assert.equal(s.localName, 'svg');
  assert.equal(s.querySelectorAll('rect').length, 2);
  assert.equal(s.querySelectorAll('use').length, 2);
});
