// The DOM plumbing every page shares: element builders, a text write that skips no-op churn, SVG elements, a
// localStorage JSON store and a JSON fetch. Pure DOM plumbing; no state beyond the document.

/** @typedef {Record<string, any>} Attrs */
/** @typedef {Node | string | null | undefined} Child */

// el(tag, attrs, ...children): attrs set as attributes ('class' as className, 'onX' as the listener, a null attribute left
// off); null children are skipped
/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {Attrs | null} [attrs]
 * @param {...Child} children
 * @returns {HTMLElementTagNameMap[K]}
 */
export function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  e.append(...children.filter((c) => c != null));
  return e;
}

// A node's text, written only when it changes (every panel's repaint: no DOM churn while nothing moves).
/** @param {Node} node @param {string} text */
export const put = (node, text) => { if (node.textContent !== text) node.textContent = text; };

// an SVG element with attributes (the SVG namespace, set once here)
const SVG = 'http://www.w3.org/2000/svg';
/** @param {string} tag @param {Attrs} [attrs] @returns {SVGElement} */
export const svg = (tag, attrs = {}) => {
  const e = /** @type {SVGElement} */ (document.createElementNS(SVG, tag));
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};

// localStorage with values kept as JSON. A private window or a blocked store is a miss (get: null) and a dropped write.
export const store = {
  /** @param {string} key @returns {any} */
  get(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
  /** @param {string} key @param {unknown} value */
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private window: forget */ } },
  /** @param {string} key */
  remove(key) { try { localStorage.removeItem(key); } catch { /* private window: forget */ } },
};

// GET url as JSON; a non-2xx answer throws (its status in the message)
/** @param {string} url @returns {Promise<any>} */
export const fetchJSON = (url) => fetch(url).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); });
