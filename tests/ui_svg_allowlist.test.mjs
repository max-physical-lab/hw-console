// svgFrom's element allowlist (hwc/web/ui/dom.js): the elements an icon may carry, and a refusal by name for each class it excludes
// (a script, a style, the animations, a set, a foreignObject, an image, an anchor, an iframe, an element of another namespace, a case
// variant). The icons are the stewart disturb dock's pictograms (web/control/disturb/gicons.js): the same shapes, copied here so the
// kit's test has no stewart dependency; every one passes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
globalThis.DOMParser = /** @type {any} */ (win.DOMParser);
const { svgFrom } = await import('../hwc/web/ui/dom.js');

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const ok = (/** @type {string} */ body) => `<svg ${NS} viewBox="0 0 2 2">${body}</svg>`;
const FIX = /; fix: /;

test('an anchor carrying an animation that sets an href is refused by its element name', () => {
  assert.throws(() => svgFrom(ok('<a><animate attributeName="href" values="javascript:alert(1)"/></a>')), /svgFrom\(\): element <a> is not allowed in an icon; fix: /);
  assert.throws(() => svgFrom(ok('<animate attributeName="href" values="x"/>')), /element <animate> is not allowed in an icon/);
});

test('a set element is refused by name, even with no href in it', () => {
  assert.throws(() => svgFrom(ok('<g><set attributeName="x" to="1"/></g>')), /svgFrom\(\): element <set> is not allowed in an icon; fix: /);
});

test('a style element with an @import is refused by name (a style is not an icon element)', () => {
  assert.throws(() => svgFrom(ok('<style>@import url("https://example.org/x.css");</style>')), /svgFrom\(\): element <style> is not allowed in an icon; fix: /);
});

test('an image with a remote href is refused by name', () => {
  assert.throws(() => svgFrom(ok('<image href="https://example.org/x.png" width="1" height="1"/>')), /svgFrom\(\): element <image> is not allowed in an icon; fix: /);
});

test('a use with a data: href is refused as a data URL (the scheme check runs first); a use with a remote href is refused as not a fragment', () => {
  assert.throws(() => svgFrom(ok('<use href="data:image/svg+xml,x"/>')), /svgFrom\(\): attribute href on <use> is a data: URL, not allowed in an icon; fix: /);
  assert.throws(() => svgFrom(ok('<use href="https://example.org/icons.svg#dot"/>')), /svgFrom\(\): <use> must point inside the icon: href must be "#id", got "https:\/\/example\.org\/icons\.svg#dot"; fix: /);
  assert.throws(() => svgFrom(ok('<use width="1"/>')), /<use> must point inside the icon: href must be "#id", got no href/);
});

test('a foreignObject, a script, an iframe and an object are refused by name', () => {
  for (const tag of ['foreignObject', 'script', 'iframe', 'object']) {
    assert.throws(() => svgFrom(ok(`<${tag} width="1" height="1"/>`)), new RegExp(`svgFrom\\(\\): element <${tag}> is not allowed in an icon; fix: `));
  }
});

test('a case variant of an allowed element is refused, naming the right spelling', () => {
  assert.throws(() => svgFrom(ok('<RECT width="1" height="1"/>')), /svgFrom\(\): element <RECT> is a case variant of <rect>: SVG element names are case-sensitive; fix: write <rect>/);
  assert.throws(() => svgFrom(ok('<lineargradient id="g"/>')), /element <lineargradient> is a case variant of <linearGradient>/);
});

test('an element in another namespace is refused, naming its namespace', () => {
  assert.throws(() => svgFrom(`<svg ${NS} xmlns:x="urn:x" viewBox="0 0 2 2"><x:rect width="1" height="1"/></svg>`),
    /svgFrom\(\): element <rect> is in urn:x, not the SVG namespace; fix: /);
});

test('the refusals all carry the fix (the one error format)', () => {
  for (const m of [ok('<a/>'), ok('<script/>'), ok('<RECT/>')]) {
    assert.throws(() => svgFrom(m), (/** @type {Error} */ e) => FIX.test(e.message) && e.message.startsWith('svgFrom(): '));
  }
});

// the stewart disturb dock's pictograms, one per name (gicons.js: P[name], wrapped as its icon() does)
const P = {
  hit: '<path d="M3 21h18" opacity=".5"/><g class="m swing"><path d="M12.5 3.5l8 8-3.2 3.2-8-8z" fill="currentColor" stroke="none"/><path d="M10.5 8.5L4 15" stroke-width="2.4"/></g>',
  push: '<ellipse cx="12" cy="18" rx="9.5" ry="3" opacity=".6"/><g class="m slide"><path d="M3 9.5h13"/><path d="M12.5 5.5l4 4-4 4"/></g>',
  twist: '<ellipse cx="12" cy="14" rx="9.5" ry="4" opacity=".6"/><g class="m spin"><path d="M4.5 9.5C7 5 17 5 19.5 9.5"/><path d="M19.8 5.5v4.3h-4.3"/></g>',
  wind: '<circle cx="17" cy="12" r="4.2" fill="currentColor" fill-opacity=".25"/><g class="m slide"><path d="M2.5 8h8M2.5 12h10M2.5 16h7"/></g>',
  shake: '<path d="M4 21h16" opacity=".5"/><g class="m wob"><rect x="6.5" y="11" width="11" height="8" rx="1.2"/></g><path d="M2.5 13v4M21.5 13v4" opacity=".7"/>',
  weight: '<g class="m drop"><path d="M8 9h8l3 11H5z" fill="currentColor" fill-opacity=".25"/><circle cx="12" cy="6" r="2.2"/></g>',
  loop: '<g class="m dash"><path d="M2.5 12c2.2-7 4.3-7 6.5 0s4.3 7 6.5 0 2.4-3.6 3.7-3"/><path d="M19.3 5.8l.6 3.4-3.4.6"/></g>',
  copy: '<rect x="8" y="8" width="11" height="12" rx="2"/><path d="M5 16V6a2 2 0 012-2h8"/>',
  clear: '<path d="M9.5 19.5L3 13l9-9 7 7-6.5 6.5z"/><path d="M6.5 10l7 7M12 19.5h9"/>',
  hand: '<path d="M8 12V6.5a1.5 1.5 0 013 0V11m0-1.5V5a1.5 1.5 0 013 0v5m0-3a1.5 1.5 0 013 0v6.5c0 3.6-2.2 6-5.5 6-2.6 0-4-1.2-5.3-3.3L4.8 13.4a1.5 1.5 0 012.4-1.8L8 12.7"/>',
  move: '<path d="M12 3v18M3 12h18"/><path d="M9.5 5.5L12 3l2.5 2.5M9.5 18.5L12 21l2.5-2.5M5.5 9.5L3 12l2.5 2.5M18.5 9.5L21 12l-2.5 2.5"/>',
  more: '<circle cx="5.5" cy="12" r="1.7" fill="currentColor"/><circle cx="12" cy="12" r="1.7" fill="currentColor"/><circle cx="18.5" cy="12" r="1.7" fill="currentColor"/>',
};
const icon = (/** @type {string} */ name, size = 24) => `<svg xmlns="http://www.w3.org/2000/svg" class="gi gi-${name}" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${P[/** @type {keyof typeof P} */ (name)]}</svg>`;

test('every stewart pictogram builds through svgFrom: the allowlist passes the real icon shapes', () => {
  for (const name of Object.keys(P)) {
    const s = svgFrom(icon(name));
    assert.equal(s.localName, 'svg', name);
    assert.ok(s.querySelectorAll('*').length >= 1, `${name} has shapes`);
  }
});

test('a fragment use and a gradient in an icon pass', () => {
  const s = svgFrom(ok('<defs><linearGradient id="g"><stop offset="0"/></linearGradient><symbol id="d"><circle r="1"/></symbol></defs>'
    + '<rect width="1" height="1" fill="url(#g)"/><use href="#d"/>'));
  assert.equal(s.querySelectorAll('use').length, 1);
});
