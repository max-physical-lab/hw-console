// The page's one inline-style writer (Phase 7). A dynamic value (a position, a size, a percent, a colour from data) is a custom property the
// stylesheet reads (hwc/web/look/geometry.css: `left: var(--win-x, auto)`); a state is a class or the hidden attribute. An unset value removes the
// property, so the stylesheet's own value applies again, as an empty inline style did.
/** @template {ElementCSSInlineStyle} T @param {T} el @param {string} name @param {string | number | null | undefined} value @returns {T} */
export function setVar(el, name, value) { // returns the element, so a builder can take it in one expression
  if (!name.startsWith('--'))
    throw new TypeError(`setVar: ${name} is not a custom property`);
  if (value === '' || value == null)
    el.style.removeProperty(name);
  else el.style.setProperty(name, String(value));
  return el;
}
