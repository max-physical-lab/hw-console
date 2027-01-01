// The DOM plumbing every page shares (hwc/web/ui/dom.js). Two parts are not DOM: store (a JSON store in localStorage) and fetchJSON
// (a GET with fetch). The DOM part holds the builders el (an element) and svg (an SVG element), one attribute rule for both (a
// null, undefined or false value is left off; an on<letter> key is a listener, a function or null, anything else throws),
// checkAttrs (the attrs a control takes), ownAttrs (a control's own keys win over the page's attrs), isPlain and isNode (the checks the
// kit shares), and put (a text write that skips no-op churn). svgFrom(markup) is the one path from an icon's markup to an SVG node:
// it allows only the elements svg, g, defs, symbol, title, desc, path, rect, circle, ellipse, line, polyline, polygon, text, tspan,
// linearGradient, radialGradient, stop, clipPath, mask and use. Attributes: every href (plain or xlink:href) is a fragment "#id"; every
// url(...) is a fragment; no on* attribute; no style attribute (an icon uses presentation attributes: fill, stroke, ...); no javascript:
// or data: URL value; no backslash (a CSS escape). Refusals name the element and attribute.
import { describe, fail } from './errors.js';

/** @typedef {Record<string, any>} Attrs */
/** @typedef {Node | string | number | null | undefined | false} Child */

// a listener key: on, then a letter (onClick, onchange). A bare "on" is an attribute.
// Listeners are functions, never inline handler strings (onclick: "go()"): a string would be an attribute the browser runs as code, so
// the rule refuses it and a page keeps its CSP without unsafe-inline.
const LISTENER = /^on[a-z]/i;

// a plain object: an object literal (or Object.create(null)), not an array, an element or a class instance
/** @param {unknown} x @returns {boolean} */
export const isPlain = (x) => {
  if (x === null || typeof x !== 'object') return false;
  const p = Object.getPrototypeOf(x);
  return p === Object.prototype || p === null;
};

// a DOM node (it has a nodeType): a label, an icon
/** @param {unknown} x @returns {boolean} */
export const isNode = (x) => x != null && typeof x === 'object' && typeof (/** @type {any} */ (x)).nodeType === 'number';

// attributes onto e (where names the call in an error): a listener key gets a function (its event name lower-cased: onClick
// listens for click) or null; any other on<letter> value throws. Other attributes: a null, undefined or false value is left off.
/** @param {Element} e @param {Attrs | null | undefined} attrs @param {string} where @returns {Element} */
function setAttrs(e, attrs, where) {
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (LISTENER.test(k)) {
      if (v == null) continue;
      if (typeof v !== 'function') throw fail(where, `attrs.${k} must be a function or null, got ${describe(v)}`, 'pass a function, e.g. { onclick: () => go() }');
      e.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (v != null && v !== false) {
      e.setAttribute(k, v);
    }
  }
  return e;
}

// attrs must be an object (or none): a string here is the old positional style, el(tag, cls, text). where names the call in
// the error (el("p"), seg("mode")); field names the attrs (attrs, or options[0].attrs). listener (given for a control's own
// attrs): the argument a listener goes in; an on* key with a value in attrs throws, pointing there.
/** @param {string} where @param {unknown} attrs @param {string | null} [listener] @param {string} [field] */
export function checkAttrs(where, attrs, listener = null, field = 'attrs') {
  if (attrs != null && !isPlain(attrs)) throw fail(where, `${field} must be an object, got ${describe(attrs)}`, 'e.g. { class: "btn" }');
  if (listener == null || attrs == null) return;
  const a = /** @type {Attrs} */ (attrs);
  const on = Object.keys(a).find((k) => LISTENER.test(k) && a[k] != null);
  if (on !== undefined) throw fail(where, `${field}.${on} is a listener, got ${typeof a[on]}`, `pass it as ${listener}, not in attrs`);
}

// el(tag, attrs, ...children): attrs as attributes (see setAttrs); null, undefined and false children are skipped
/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {Attrs | null} [attrs]
 * @param {...Child} children
 * @returns {HTMLElementTagNameMap[K]}
 */
export function el(tag, attrs = {}, ...children) {
  const where = `el("${tag}")`;
  checkAttrs(where, attrs);
  checkChildren(where, children, `el("${tag}", {}, ...nodes)`);
  const e = /** @type {HTMLElementTagNameMap[K]} */ (setAttrs(document.createElement(tag), attrs, where));
  e.append(.../** @type {(Node | string)[]} */ (children.filter((c) => c != null && c !== false)));
  return e;
}

/** Keeps the widest text a box has shown as --ch, which the stylesheet sizes it by: a number is never cut, and never jitters narrower.
 *  @param {HTMLElement} node @param {string} text */
export function fitChars(node, text) {
  if (text.length > Number(node.dataset.ch ?? 0)) {
    node.dataset.ch = String(text.length);
    node.style.setProperty('--ch', String(text.length));
  }
}

// A node's text, written only when it changes (every panel's repaint: no DOM churn while nothing moves).
/** @param {Node} node @param {string} text */
export const put = (node, text) => { if (node.textContent !== text) node.textContent = text; };

/** Writes an attribute only when it changes; null takes it away. @param {Element} node @param {string} name @param {string | null} value */
export const putAttr = (node, name, value) => {
  if (node.getAttribute(name) === value) return;
  if (value === null) node.removeAttribute(name);
  else node.setAttribute(name, value);
};

// the attrs of a control whose own keys win: a key the kit sets (own) replaces the page's attrs of the same name; a null, undefined
// or false own value leaves the page's attrs as they are. The page's class is not merged here (a builder appends it itself).
/** @param {Attrs | null | undefined} attrs @param {Attrs} own @returns {Attrs} */
export function ownAttrs(attrs, own) {
  const kept = Object.entries(own).filter(([, v]) => v != null && v !== false);
  return { ...attrs, ...Object.fromEntries(kept) };
}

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

// an SVG element with attributes (the SVG namespace, set once here; the same attribute rule as el)
const SVG = 'http://www.w3.org/2000/svg';
/** @template {string} K @param {K} tag @param {Attrs | null} [attrs]
 * @returns {K extends keyof SVGElementTagNameMap ? SVGElementTagNameMap[K] : SVGElement} */
export function svg(tag, attrs = {}) {
  const where = `svg("${tag}")`;
  checkAttrs(where, attrs);
  return /** @type {any} */ (setAttrs(document.createElementNS(SVG, tag), attrs, where)); // the tag names the element's class
}

// localStorage with values kept as JSON. A private window or a blocked store is a miss (get: null); a write the store refuses
// for its quota or its security is dropped, and any other error is a bug, so it is thrown. set(key, undefined) removes the key
// (undefined has no JSON). A top-level value JSON cannot represent (a function, a symbol, a bigint) throws, naming the key. remove()
// never throws: a blocked store has nothing to remove.
const DROPPED = ['QuotaExceededError', 'SecurityError'];
/** @param {string} key */
const removeKey = (key) => { try { localStorage.removeItem(key); } catch { /* a blocked store: nothing to remove */ } };
// the JSON of a value to store, or a throw naming the key and what it was given
/** @param {string} key @param {unknown} value @returns {string} */
const jsonOf = (key, value) => {
  let json; // a cycle or a BigInt inside makes JSON.stringify throw: that is the same refusal, named
  try {
    json = typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint' ? undefined : JSON.stringify(value);
  } catch {
    json = undefined;
  }
  if (json === undefined) {
    throw fail(`store.set(${JSON.stringify(key)})`, `value must be JSON (a plain object, array, string, number, boolean or null), got ${describe(value)}`,
      `store plain data, e.g. store.set(${JSON.stringify(key)}, { run: 'a' })`);
  }
  return json;
};
export const store = {
  /** @param {string} key @returns {any} */
  get(key) { try { return JSON.parse(/** @type {string} */ (localStorage.getItem(key))); } catch { return null; } },
  /** @param {string} key @param {unknown} value */
  set(key, value) {
    if (value === undefined) { removeKey(key); return; }
    try {
      localStorage.setItem(key, jsonOf(key, value));
    } catch (e) {
      if (!DROPPED.includes(/** @type {Error} */ (e)?.name)) throw e;
    }
  },
  /** @param {string} key */
  remove: removeKey,
};

// GET url as JSON. Every failure names the URL (the error's who: fetchJSON("url")): a network error, a status that is not
// 2xx, a body that is not JSON. The cause is kept on the error (the network error, the parser's error).
/** @param {string} url @returns {Promise<any>} */
export async function fetchJSON(url) {
  const who = `fetchJSON(${JSON.stringify(url)})`;
  let r;
  try {
    r = await fetch(url);
  } catch (e) {
    throw Object.assign(fail(who, `request must reach the server, got a network error (${/** @type {Error} */ (e)?.message ?? e})`,
      'check the server is running and the URL is right'), { cause: e });
  }
  if (!r.ok) throw fail(who, `status must be 2xx, got ${r.status}`, 'serve the JSON at that URL');
  try {
    return await r.json();
  } catch (e) {
    throw Object.assign(fail(who, `body must be JSON, got a parse error (${/** @type {Error} */ (e)?.message ?? e})`,
      'serve the file as JSON, not as HTML'), { cause: e });
  }
}

// the children of el and card: a node, a string, a number, null, undefined or false. An array or an object is refused, named by its
// index, with the spread that fixes it (eg: el("div", {}, ...nodes)).
/** @param {string} where @param {unknown[]} children @param {string} eg */
export function checkChildren(where, children, eg) {
  children.forEach((c, i) => {
    if (c == null || c === false || typeof c === 'string' || typeof c === 'number' || isNode(c)) return;
    throw fail(where, `child ${i} must be a node, a string, a number, null or false, got ${describe(c)}`, `spread a list into the children, e.g. ${eg}`);
  });
}
