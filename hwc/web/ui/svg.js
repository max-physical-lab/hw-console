// svgFrom(markup), the one path from an icon's markup (a string) to an SVG node. It allows only the elements svg, g, defs, symbol,
// title, desc, path, rect, circle, ellipse, line, polyline, polygon, text, tspan, linearGradient, radialGradient, stop, clipPath, mask
// and use. Attributes: every href (plain or xlink:href) is a fragment "#id"; every url(...) is a fragment; no on* attribute; no style
// attribute (an icon uses presentation attributes: fill, stroke, ...); no javascript: or data: URL value; no backslash (a CSS escape).
// Refusals name the element and attribute.
import { describe, fail } from './errors.js';

// The SVG namespace, once. svgFrom(markup): an icon's markup (a string) as an SVG node of this document. Parsed as XML
// (DOMParser, image/svg+xml); an svg root with no xmlns gets the SVG namespace (an xmlns of another namespace is refused: the root
// must be <svg> in http://www.w3.org/2000/svg). A parse error, a root that is not <svg>, a markup that is not a string, and anything
// the allowlist refuses fail through fail(), naming the element or attribute. The node is imported, so it is this document's.
const SVG_NS = 'http://www.w3.org/2000/svg';
// svgFrom's element allowlist: the only elements an icon may carry. Anything else (script, style, the animations, set, foreignObject,
// image, a, iframe, ...) is refused by name. Names are case-sensitive, as SVG is; a case variant is refused with the right spelling.
const ALLOWED = new Set(['svg', 'g', 'defs', 'symbol', 'title', 'desc', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
  'text', 'tspan', 'linearGradient', 'radialGradient', 'stop', 'clipPath', 'mask', 'use']);
const CANON = new Map([...ALLOWED].map((n) => [n.toLowerCase(), n]));
const UNSAFE_FIX = 'an icon is shapes, paths and text only: remove it';
// the value with whitespace and control characters dropped: what a URL, a fragment or a CSS url() argument is read as
/** @param {string} v */
const bare = (v) => v.replace(/[\u0000- ]/g, '');
const HREF_FIX = 'e.g. <use href="#dot"/> with an element id="dot" in the same icon';
const URL_FIX = 'e.g. fill="url(#grad)" with a <linearGradient id="grad"> in the same icon';
// one attribute of one element: a style is refused outright; an on* is an event handler; a javascript: or data: value is a URL the
// icon may not carry; an href (plain or namespaced) must be a fragment; a backslash is a CSS escape that could spell url( past the
// check; every url() argument must be a fragment (quotes and whitespace stripped).
/** @param {string} who @param {Element} e @param {Attr} a */
function refuseAttr(who, e, a) {
  const name = e.localName;
  const attr = a.name;
  if (a.localName === 'style') throw fail(who, `attribute ${attr} on <${name}> is not allowed in an icon: icons use presentation attributes (fill, stroke, opacity), not style`, 'write fill="#fff" as an attribute, not style="fill:#fff"');
  if (/^on/i.test(attr)) throw fail(who, `attribute ${attr} on <${name}> is an event handler, not allowed in an icon`, UNSAFE_FIX);
  const v = bare(a.value).toLowerCase();
  if (v.startsWith('javascript:') || v.startsWith('data:')) {
    throw fail(who, `attribute ${attr} on <${name}> is a ${v.startsWith('data:') ? 'data' : 'javascript'}: URL, not allowed in an icon`, UNSAFE_FIX);
  }
  if (a.localName === 'href' && !bare(a.value).startsWith('#')) {
    const what = `got ${describe(a.value)}`;
    if (name === 'use') throw fail(who, `<use> must point inside the icon: ${attr} must be "#id", ${what}`, HREF_FIX);
    throw fail(who, `attribute ${attr} on <${name}> must be a fragment "#id" inside the icon, ${what}`, HREF_FIX);
  }
  if (a.value.includes('\\')) throw fail(who, `attribute ${attr} on <${name}> has a backslash escape, not allowed in an icon`, UNSAFE_FIX);
  for (const m of bare(a.value).matchAll(/url\(([^)]*)/gi)) {
    const arg = m[1].replace(/['"]/g, '');
    if (!arg.startsWith('#')) throw fail(who, `attribute ${attr} on <${name}> refers to url(${arg}), not a fragment inside the icon`, URL_FIX);
  }
}
/** @param {string} who @param {Element} root */
function refuseUnsafe(who, root) {
  for (const e of [root, ...root.getElementsByTagName('*')]) {
    const name = e.localName;
    if (e.namespaceURI !== SVG_NS) throw fail(who, `element <${name}> is in ${e.namespaceURI}, not the SVG namespace`, UNSAFE_FIX);
    if (!ALLOWED.has(name)) {
      const canon = CANON.get(name.toLowerCase());
      if (canon) throw fail(who, `element <${name}> is a case variant of <${canon}>: SVG element names are case-sensitive`, `write <${canon}>`);
      throw fail(who, `element <${name}> is not allowed in an icon`, UNSAFE_FIX);
    }
    for (const a of e.attributes) refuseAttr(who, e, a);
    if (name === 'use' && ![...e.attributes].some((a) => a.localName === 'href')) {
      throw fail(who, `<use> must point inside the icon: href must be "#id", got no href`, HREF_FIX);
    }
  }
}
/** @param {string} markup @returns {SVGSVGElement} */
export function svgFrom(markup) {
  const who = 'svgFrom()';
  const eg = 'e.g. svgFrom(\'<svg viewBox="0 0 2 2"><rect width="1" height="1"/></svg>\')';
  if (typeof markup !== 'string') throw fail(who, `markup must be a string, got ${describe(markup)}`, eg);
  const parse = (/** @type {string} */ s) => new DOMParser().parseFromString(s, 'image/svg+xml');
  let doc = parse(markup);
  if (doc.documentElement?.localName === 'svg' && !doc.documentElement.hasAttribute('xmlns')) {
    doc = parse(markup.replace(/<svg(?=[\s/>])/, `<svg xmlns="${SVG_NS}"`));
  }
  const root = doc.documentElement;
  const broken = doc.getElementsByTagName('parsererror')[0] ?? (root?.localName === 'parsererror' ? root : null);
  if (broken || !root) {
    throw fail(who, `markup must be well-formed SVG (${(broken?.textContent ?? 'no root element').trim().split('\n')[0]})`, eg);
  }
  if (root.localName !== 'svg') throw fail(who, `root must be <svg>, got <${root.localName}>`, eg);
  if (root.namespaceURI !== SVG_NS) {
    throw fail(who, `root must be <svg> in ${SVG_NS}, got <svg> in ${root.namespaceURI}`, eg);
  }
  refuseUnsafe(who, root);
  return /** @type {SVGSVGElement} */ (/** @type {unknown} */ (document.importNode(root, true)));
}
