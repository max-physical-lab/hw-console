// The DOM plumbing every page shares: element builders, a text write that skips no-op churn, SVG elements, a JSON store
// (store, kept in localStorage) and a JSON fetch. Pure DOM plumbing, except store, which keeps its values in localStorage.

/** @typedef {Record<string, any>} Attrs */
/** @typedef {Node | string | null | undefined | false} Child */

// a plain object: an object literal (or Object.create(null)), not an array, an element or a class instance
/** @param {unknown} x @returns {boolean} */
export const isPlain = (x) => {
  if (x === null || typeof x !== 'object') return false;
  const p = Object.getPrototypeOf(x);
  return p === Object.prototype || p === null;
};

// a value as an error message quotes it: a string in JSON quotes ("primary"), anything else as String gives it
/** @param {unknown} x @returns {string} */
export const describe = (x) => (typeof x === 'string' ? JSON.stringify(x) : String(x));

// attributes onto e: a null, undefined or false value is left off; an on<event> key is the listener
/** @param {Element} e @param {Attrs | null | undefined} attrs @returns {Element} */
function setAttrs(e, attrs) {
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  return e;
}

// attrs must be an object (or none): a string here is the old positional style, el(tag, cls, text). where names the call
// in the error (el("p"), seg("mode") option "b"), so a caller's own attrs are checked with the same words. listener (given
// for a control's own attrs): the argument a listener goes in; an on* key in attrs throws, pointing there.
/** @param {string} where @param {unknown} attrs @param {string | null} [listener] */
export function checkAttrs(where, attrs, listener = null) {
  if (attrs != null && !isPlain(attrs)) throw new Error(`${where}: attrs is an object like { class: "btn" }, not ${describe(attrs)}`);
  const on = listener == null || attrs == null ? undefined : Object.keys(attrs).find((k) => k.startsWith('on'));
  if (on !== undefined) throw new Error(`${where}: attrs has "${on}", a listener; pass it as ${listener}, not in attrs`);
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

// GET url as JSON. Every failure names the URL: the network error, a non-2xx status (with the status), a body that is
// not JSON (the parser's cause is kept on the error).
/** @param {string} url @returns {Promise<any>} */
export async function fetchJSON(url) {
  let r;
  try {
    r = await fetch(url);
  } catch (e) {
    throw new Error(`GET ${url}: network error (${/** @type {Error} */ (e)?.message ?? e})`, { cause: e });
  }
  if (!r.ok) throw new Error(`GET ${url}: HTTP ${r.status}`);
  try {
    return await r.json();
  } catch (e) {
    throw new Error(`GET ${url}: the body is not JSON (${/** @type {Error} */ (e)?.message ?? e})`, { cause: e });
  }
}
