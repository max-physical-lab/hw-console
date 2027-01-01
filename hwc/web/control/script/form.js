// A generator's parameter form, built from its schema (hello.generators: host/routines/generators/__init__.py catalogue). One builder per parameter kind
// (the schema's closed set: num, int, enum, vec6, table); a generator that uses only those needs no page code. The schema carries the bounds, the
// units and the words; the host validates again (the page's bounds are a hint, not the rule). values() is the `params` object a compile takes.
// A field edit calls onChange(); a table's row buttons too. set(values) puts values in without calling it (a loaded routine's recipe).
import { button, el, lockNode, numberField, select } from '../ui.js';
import { AXES } from '../axes.js';

/** One entry of the schema (host/routines/generators catalogue); `default` is a number, a string, a list or rows, by `kind`.
 * @typedef {{ key: string, kind: 'num' | 'int' | 'enum' | 'vec6' | 'table', unit?: string, lo?: number, hi?: number, default?: any, doc?: string,
 *   choices?: string[], columns?: Param[], min_rows?: number, max_rows?: number }} Param */
/** @typedef {{ root: HTMLElement, get: () => any, set: (v: any) => void }} Control */
// one number box of a schema entry (a parameter, a table column, one axis of a vec6)
/** @param {Param} p @param {string} label @param {boolean} hidden @param {() => void} onChange @param {number} [value] */
function numBox(p, label, hidden, onChange, value = p.default) {
  return numberField({ label: hidden ? { text: label, hidden: true } : label, unit: p.unit ?? '', min: p.lo, max: p.hi, step: p.kind === 'int' ? 1 : undefined, value,
    snap: p.kind === 'int', overflow: true, onChange });
}

/** @param {Param} p @param {string} label @param {boolean} hidden @param {() => void} onChange @param {string} [value] */
function enumBox(p, label, hidden, onChange, value = p.default) {
  return select(hidden ? { text: label, hidden: true } : label, /** @type {string[]} */ (p.choices).map((c) => [c, c]), value, onChange);
}

// a control for one scalar entry: {root, get, set}
/** @param {Param} p @param {string} label @param {boolean} hidden @param {() => void} onChange @param {any} [value] @returns {Control} */
function scalar(p, label, hidden, onChange, value) {
  const c = p.kind === 'enum' ? enumBox(p, label, hidden, onChange, value) : numBox(p, label, hidden, onChange, value);
  return { root: c.root, get: () => c.get(), set: (/** @type {any} */ v) => c.set(/** @type {never} */ (v)) };
}

/** @param {Param} p @param {() => void} onChange @returns {Control} */
function vec6(p, onChange) {
  const boxes = AXES.map(([name, unit], i) => numBox({ ...p, kind: 'num', unit }, name, false, onChange, p.default[i]));
  return { root: el('div', { class: 'vec6' }, ...boxes.map((b) => b.root)), get: () => boxes.map((b) => b.get()),
    set: (/** @type {any} */ v) => boxes.forEach((b, i) => b.set(Array.isArray(v) ? v[i] : v)) };
}

/** @param {Param} p @param {() => void} onChange @returns {Control} */
function table(p, onChange) {
  const body = el('tbody');
  const rows = /** @type {{ tr: HTMLTableRowElement, cells: Map<string, Control> }[]} */ ([]); // {tr, cells: {key: control}}
  const addRow = (values = /** @type {Record<string, any> | null} */ (null)) => {
    const cells = new Map(); // column key -> its control
    const tr = el('tr', {}, .../** @type {Param[]} */ (p.columns).map((c) => {
      const ctl = scalar(c, c.key, true, onChange, values ? values[c.key] : c.default);
      cells.set(c.key, ctl);
      return el('td', {}, ctl.root);
    }), el('td', {}, button('×', () => {
      if (rows.length > /** @type {number} */ (p.min_rows)) {
      rows.splice(rows.findIndex((r) => r.tr === tr), 1);
      tr.remove();
      count();
      onChange();
    }
    },
      { size: 'sm', variant: 'quiet', title: 'remove this row', attrs: { 'aria-label': 'remove this row' } })));
    rows.push({ tr, cells });
    body.append(tr);
    count();
  };
  const add = button('+ row', () => {
    addRow(rows.length ? Object.fromEntries([.../** @type {typeof rows[number]} */ (rows.at(-1)).cells].map(([k, c]) => [k, c.get()])) : null);
    onChange();
  },
    { size: 'sm', variant: 'quiet', title: `a row like the last (at most ${p.max_rows})` });
  const count = () => lockNode(add, rows.length >= /** @type {number} */ (p.max_rows) ? `at most ${p.max_rows} rows` : null);
  const head = el('thead', {}, el('tr', {}, .../** @type {Param[]} */ (p.columns).map((c) => el('th', {}, c.unit ? `${c.key} (${c.unit})` : c.key)), el('th')));
  const set = (/** @type {Record<string, any>[]} */ list) => {
    body.replaceChildren();
    rows.length = 0;
    (list.length ? list : p.default).forEach((/** @type {Record<string, any>} */ v) => addRow(v));
  };
  set(p.default);
  return { root: el('div', { class: 'ptable' }, el('table', { class: 'ui-table' }, head, body), add),
    get: () => rows.map((r) => Object.fromEntries([...r.cells].map(([k, c]) => [k, c.get()]))), set };
}

/**
 * The form of one generator: {root, values(), set(values)}. `gen` is its entry of hello.generators ({name, doc, params}).
 * @param {{ name: string, doc?: string, params: Param[] }} gen @param {() => void} onChange
 */
export function makeForm(gen, onChange) {
  const parts = gen.params.map((p) => {
    const c = p.kind === 'table' ? table(p, onChange) : p.kind === 'vec6' ? vec6(p, onChange) : scalar(p, p.key, false, onChange, p.default);
    const wide = p.kind === 'table' || p.kind === 'vec6';
    const root = wide ? el('div', { class: 'pwide' }, el('div', { class: 'ptitle' }, p.unit ? `${p.key} (${p.unit})` : p.key, el('span', { class: 'muted' }, ` ${p.doc}`)), c.root) : c.root;
    return { key: p.key, c, root };
  });
  return {
    root: el('div', { class: 'pform' }, ...parts.map((x) => x.root)),
    values: () => Object.fromEntries(parts.map((x) => [x.key, x.c.get()])),
    /** @param {Record<string, any>} v the parameters of a recipe (a key it lacks keeps its value) */
    set(v) {
      for (const x of parts)
      if (v[x.key] !== undefined)
      x.c.set(v[x.key]);
    },
  };
}
