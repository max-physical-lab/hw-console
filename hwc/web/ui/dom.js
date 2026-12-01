// The DOM plumbing every page shares: element builders, a text write that skips no-op churn, SVG elements, a
// localStorage JSON store and a JSON fetch. Pure DOM plumbing; no state beyond the document.

/** @typedef {Record<string, any>} Attrs */
/** @typedef {Node | string | null | undefined} Child */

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

// el(tag, attrs, ...children): attrs as attributes (see setAttrs); null children are skipped
/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {Attrs | null} [attrs]
 * @param {...Child} children
 * @returns {HTMLElementTagNameMap[K]}
 */
export function el(tag, attrs = {}, ...children) {
  const e = /** @type {HTMLElementTagNameMap[K]} */ (setAttrs(document.createElement(tag), attrs));
  e.append(...children.filter((c) => c != null));
  return e;
}

// A node's text, written only when it changes (every panel's repaint: no DOM churn while nothing moves).
/** @param {Node} node @param {string} text */
export const put = (node, text) => { if (node.textContent !== text) node.textContent = text; };

// an SVG element with attributes (the SVG namespace, set once here)
const SVG = 'http://www.w3.org/2000/svg';
/** @param {string} tag @param {Attrs} [attrs] @returns {SVGElement} */
export const svg = (tag, attrs = {}) => /** @type {SVGElement} */ (setAttrs(document.createElementNS(SVG, tag), attrs));

// localStorage with values kept as JSON. A private window or a blocked store is a miss (get: null) and a dropped write.
export const store = {
  /** @param {string} key @returns {any} */
  get(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
  /** @param {string} key @param {unknown} value */
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private window: forget */ } },
  /** @param {string} key */
  remove(key) { try { localStorage.removeItem(key); } catch { /* private window: forget */ } },
};

// GET url as JSON; a non-2xx answer throws, naming the URL and the status
/** @param {string} url @returns {Promise<any>} */
export const fetchJSON = (url) => fetch(url).then((r) => {
  if (!r.ok) throw new Error(`GET ${url}: HTTP ${r.status}`);
  return r.json();
});
