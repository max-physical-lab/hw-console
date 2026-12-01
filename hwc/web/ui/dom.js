// The DOM plumbing every page shares: element builders, a text write that skips no-op churn, SVG elements. Pure DOM plumbing,
// except two parts that are not DOM: store (a JSON store in localStorage) and fetchJSON (a GET with fetch).
import { describe, fail } from './errors.js';

/** @typedef {Record<string, any>} Attrs */
/** @typedef {Node | string | null | undefined | false} Child */

// a plain object: an object literal (or Object.create(null)), not an array, an element or a class instance
/** @param {unknown} x @returns {boolean} */
export const isPlain = (x) => {
  if (x === null || typeof x !== 'object') return false;
  const p = Object.getPrototypeOf(x);
  return p === Object.prototype || p === null;
};

// attributes onto e: a null, undefined or false value is left off; an on<event> key in any letter case is a listener (its
// event name lower-cased: onClick listens for click), and a null listener is ignored
/** @param {Element} e @param {Attrs | null | undefined} attrs @returns {Element} */
function setAttrs(e, attrs) {
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (/^on/i.test(k)) e.addEventListener(k.slice(2).toLowerCase(), v);
    else e.setAttribute(k, v);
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
  const on = Object.keys(a).find((k) => /^on/i.test(k) && a[k] != null);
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
  checkAttrs(`el("${tag}")`, attrs);
  const e = /** @type {HTMLElementTagNameMap[K]} */ (setAttrs(document.createElement(tag), attrs));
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
  checkAttrs(`svg("${tag}")`, attrs);
  return /** @type {SVGElement} */ (setAttrs(document.createElementNS(SVG, tag), attrs));
}

// localStorage with values kept as JSON. A private window or a blocked store is a miss (get: null) and a dropped write.
export const store = {
  /** @param {string} key @returns {any} */
  get(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
  /** @param {string} key @param {unknown} value */
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private window: forget */ } },
  /** @param {string} key */
  remove(key) { try { localStorage.removeItem(key); } catch { /* private window: forget */ } },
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
