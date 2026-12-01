// The DOM plumbing every page shares (hwc/web/ui/dom.js). Two parts are not DOM: store (a JSON store in localStorage) and fetchJSON
// (a GET with fetch). The DOM part holds the builders el (an element) and svg (an SVG element), one attribute rule for both (a
// null, undefined or false value is left off; an on<letter> key is a listener, a function or null, anything else throws),
// checkAttrs (the attrs a control takes), isPlain and isNode (the checks the kit shares), and put (a text write that skips no-op churn).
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

// A node's text, written only when it changes (every panel's repaint: no DOM churn while nothing moves).
/** @param {Node} node @param {string} text */
export const put = (node, text) => { if (node.textContent !== text) node.textContent = text; };

// an SVG element with attributes (the SVG namespace, set once here; the same attribute rule as el)
const SVG = 'http://www.w3.org/2000/svg';
/** @param {string} tag @param {Attrs | null} [attrs] @returns {SVGElement} */
export function svg(tag, attrs = {}) {
  const where = `svg("${tag}")`;
  checkAttrs(where, attrs);
  return /** @type {SVGElement} */ (setAttrs(document.createElementNS(SVG, tag), attrs, where));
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
  const json = typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint' ? undefined : JSON.stringify(value);
  if (json === undefined) {
    throw fail(`store.set(${JSON.stringify(key)})`, `value must be JSON (a plain object, array, string, number, boolean or null), got ${describe(value)}`,
      `store plain data, e.g. store.set(${JSON.stringify(key)}, { run: 'a' })`);
  }
  return json;
};
export const store = {
  /** @param {string} key @returns {any} */
  get(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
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
