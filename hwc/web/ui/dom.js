// The DOM plumbing every page shares (hwc/web/ui/dom.js): the builders el (an element) and svg (an SVG element), one attribute rule for
// both (a null, undefined or false value is left off; an on<letter> key is a listener, a function or null, anything else throws),
// checkAttrs (the attrs a control takes), ownAttrs (a control's own keys win over the page's attrs), isPlain and isNode (the checks the
// kit shares), and put (a text write that skips no-op churn). An icon's markup becomes a node in svg.js; storage is store.js.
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

// an SVG element with attributes (the SVG namespace, set once here; the same attribute rule as el)
const SVG = 'http://www.w3.org/2000/svg';
/** @template {string} K @param {K} tag @param {Attrs | null} [attrs]
 * @returns {K extends keyof SVGElementTagNameMap ? SVGElementTagNameMap[K] : SVGElement} */
export function svg(tag, attrs = {}) {
  const where = `svg("${tag}")`;
  checkAttrs(where, attrs);
  return /** @type {any} */ (setAttrs(document.createElementNS(SVG, tag), attrs, where)); // the tag names the element's class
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
