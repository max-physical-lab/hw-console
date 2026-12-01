// svgFrom: every attribute whose local name is href (plain or namespaced, on any element) must be a fragment "#id" once whitespace and
// control characters are stripped. Both orders on a use (href first, xlink:href first), a plain href, and an href on a non-use element.
// Each refusal names the element and the attribute, through fail(). hwc/web/ui/dom.js.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
globalThis.DOMParser = /** @type {any} */ (win.DOMParser);
const { svgFrom } = await import('../hwc/web/ui/dom.js');

const NS = 'xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"';
const ok = (/** @type {string} */ body) => `<svg ${NS} viewBox="0 0 2 2">${body}</svg>`;

test('an external href first and an xlink:href second on a use is refused, naming the xlink:href attribute', () => {
  assert.throws(() => svgFrom(ok('<use href="#a" xlink:href="https://evil/x.svg#a"/>')),
    /svgFrom\(\): <use> must point inside the icon: xlink:href must be "#id", got "https:\/\/evil\/x\.svg#a"; fix: /);
});

test('an xlink:href first and an external href second on a use is refused, naming the href attribute', () => {
  assert.throws(() => svgFrom(ok('<use xlink:href="#a" href="https://evil/x.svg#a"/>')),
    /svgFrom\(\): <use> must point inside the icon: href must be "#id", got "https:\/\/evil\/x\.svg#a"; fix: /);
});

test('an external xlink:href alone on a use is refused', () => {
  assert.throws(() => svgFrom(ok('<use xlink:href="https://evil/x.svg#a"/>')), /<use> must point inside the icon: xlink:href must be "#id"/);
});

test('an external href on a non-use element is refused, naming the element and the attribute', () => {
  assert.throws(() => svgFrom(ok('<rect width="1" height="1" href="https://evil/x.svg"/>')),
    /svgFrom\(\): attribute href on <rect> must be a fragment "#id" inside the icon, got "https:\/\/evil\/x\.svg"; fix: /);
  assert.throws(() => svgFrom(ok('<path d="M0 0" xlink:href="https://evil/x.svg#p"/>')),
    /attribute xlink:href on <path> must be a fragment "#id" inside the icon/);
});

test('a relative href and a bare-name href are refused: only a fragment points inside the icon', () => {
  assert.throws(() => svgFrom(ok('<use href="other.svg#a"/>')), /<use> must point inside the icon: href must be "#id", got "other\.svg#a"/);
  assert.throws(() => svgFrom(ok('<use href="a"/>')), /href must be "#id", got "a"/);
});

test('a fragment href passes, plain or xlink:href, and whitespace or a control character before the # is stripped', () => {
  assert.equal(svgFrom(ok('<use href="#a"/>')).querySelectorAll('use').length, 1);
  assert.equal(svgFrom(ok('<use xlink:href="#a"/>')).querySelectorAll('use').length, 1);
  assert.equal(svgFrom(ok('<use href="#a" xlink:href="#b"/>')).querySelectorAll('use').length, 1, 'both fragments');
  assert.equal(svgFrom(ok('<use href=" \t\n#a"/>')).querySelectorAll('use').length, 1, 'a leading tab and newline are stripped');
});

test('a whitespace or control character inside a scheme does not hide an external href', () => {
  assert.throws(() => svgFrom(ok('<use href=" ht\ttps://evil/x.svg#a"/>')), /must be "#id"/);
});
