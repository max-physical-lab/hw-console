// svgFrom's paint rules (hwc/web/ui/dom.js): an icon uses presentation attributes, so a style attribute is refused outright (on any element,
// the root too). Every other attribute may carry url(...) only as a fragment: the argument, after its quotes and whitespace are stripped,
// starts with "#". A backslash in an attribute value is refused (a CSS escape could spell url( past the check). Each refusal names the
// element and the attribute, through fail(). The icon set in ui_svg_allowlist.test.mjs uses neither, so it still passes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
globalThis.DOMParser = /** @type {any} */ (win.DOMParser);
const { svgFrom } = await import('../hwc/web/ui/dom.js');

const NS = 'xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"';
const ok = (/** @type {string} */ body) => `<svg ${NS} viewBox="0 0 2 2">${body}</svg>`;

test('fill="url(#g)" with a gradient in the icon passes, and so does a quoted fragment', () => {
  const s = svgFrom(ok('<defs><linearGradient id="g"><stop offset="0"/></linearGradient></defs><rect width="1" height="1" fill="url(#g)"/>'
    + '<rect width="1" height="1" stroke="url( \'#g\' )"/>'));
  assert.equal(s.querySelectorAll('rect').length, 2);
});

test('stroke="url(https://x)" is refused, naming the stroke attribute and its element', () => {
  assert.throws(() => svgFrom(ok('<rect width="1" height="1" stroke="url(https://x/g.svg#g)"/>')),
    /svgFrom\(\): attribute stroke on <rect> refers to url\(https:\/\/x\/g\.svg#g\), not a fragment inside the icon; fix: /);
});

test('fill="url(data:…)" is refused: the data URL is the argument of url(), so it names the url argument', () => {
  assert.throws(() => svgFrom(ok('<rect width="1" height="1" fill="url(data:image/svg+xml,x)"/>')),
    /svgFrom\(\): attribute fill on <rect> refers to url\(data:image\/svg\+xml,x\)/);
});

test('a quoted or spaced external url() is refused: quotes and whitespace are stripped before the # test', () => {
  assert.throws(() => svgFrom(ok('<rect width="1" height="1" fill="url( \'https://x\' )"/>')), /attribute fill on <rect> refers to url\(https:\/\/x\)/);
  assert.throws(() => svgFrom(ok('<rect width="1" height="1" fill="url(&quot;https://x&quot;)"/>')), /refers to url\(https:\/\/x\)/, 'an entity-quoted one too');
});

test('an external url() on any other attribute is refused too: clip-path, mask, filter', () => {
  assert.throws(() => svgFrom(ok('<g clip-path="url(https://x#c)"><rect width="1" height="1"/></g>')), /attribute clip-path on <g> refers to url/);
  assert.throws(() => svgFrom(ok('<rect width="1" height="1" filter="url(https://x#f)"/>')), /attribute filter on <rect> refers to url/);
});

test('a style attribute is refused outright, with the presentation-attribute fix, on any element and on the root', () => {
  assert.throws(() => svgFrom(ok('<rect width="1" height="1" style="fill:red"/>')),
    /svgFrom\(\): attribute style on <rect> is not allowed in an icon: icons use presentation attributes \(fill, stroke, opacity\), not style; fix: /);
  assert.throws(() => svgFrom(ok('<rect width="1" height="1" style="fill:url(#g)"/>')), /attribute style on <rect> is not allowed/, 'a style with a fragment is refused too');
  assert.throws(() => svgFrom(`<svg ${NS} style="fill:red" viewBox="0 0 2 2"/>`), /attribute style on <svg> is not allowed/, 'the root too');
});

test('a backslash in an attribute value is refused, naming the attribute: a CSS escape is not read as written', () => {
  assert.throws(() => svgFrom(ok('<rect width="1" height="1" fill="u\\72l(https://x)"/>')), /svgFrom\(\): attribute fill on <rect> has a backslash escape, not allowed in an icon; fix: /);
});
