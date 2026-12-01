// A small data table (look/components.css .ui-table): one row per id, one column per key. The first column is the row head
// (th scope=row, rowHead(id), which returns a string, a number or a node); a num column is right-aligned (.n). Options: head: false
// (no thead, the body alone); rowHeadLabel (the corner cell's text; empty: a visually-hidden 'row', class vh); className (the table's,
// and a column's on its th and td); label (the table's aria-label). rows and columns must be arrays; rows must hold at least one id,
// each a string or a number. A column is a plain object { key, label, ... } with a non-empty string key, unique across the columns,
// and a non-empty string label. Row ids are compared as text: 1 and "1" are one row. Every error names the table (table("label")).
// An error that lists ids shows the first ten. set(id, key, text) writes through put: only a changed text touches the DOM. A cell
// that holds any child node, a text node included, cannot be set (set would overwrite it): fill it with cell(id, key).append(...),
// which is the one way to put nodes in a cell.
import { el, isNode, isPlain, put } from './dom.js';
import { describe, fail } from './errors.js';

/** @typedef {{ key: string, label: string, title?: string, num?: boolean, className?: string }} Column */

const LIST_MAX = 10;
const EG_COLUMN = "e.g. columns: [{ key: 'a', label: 'A' }]";

// each column: a plain object with a non-empty string key, unique across the columns, and a non-empty string label; named by its index
/** @param {string} who @param {unknown[]} columns */
const checkColumns = (who, columns) => {
  const keys = new Set();
  columns.forEach((c, i) => {
    const at = `columns[${i}]`;
    if (!isPlain(c)) throw fail(who, `${at} must be { key, label }, got ${describe(c)}`, EG_COLUMN);
    const { key, label } = /** @type {Column} */ (c);
    if (typeof key !== 'string' || key === '') throw fail(who, `${at}.key must be a non-empty string, got ${describe(key)}`, EG_COLUMN);
    if (keys.has(key)) throw fail(who, `${at}.key must be unique, got ${describe(key)} twice`, EG_COLUMN);
    if (typeof label !== 'string' || label === '') throw fail(who, `${at}.label must be a non-empty string, got ${describe(label)}`, EG_COLUMN);
    keys.add(key);
  });
};

// an id as an error shows it: its text and its type (1 (number), "1" (string))
/** @param {string | number} id */
const shownId = (id) => `${describe(id)} (${typeof id})`;

// the ids an error lists: the first ten, then how many more
/** @param {Array<string | number>} ids */
const listOf = (ids) => {
  const shown = ids.slice(0, LIST_MAX).map(shownId).join(', ');
  return ids.length > LIST_MAX ? `${shown}, … and ${ids.length - LIST_MAX} more` : shown;
};

/**
 * @param {{ columns: Column[], rows: Array<string | number>, rowHead?: (id: string | number) => string | number | Node, className?: string,
 *   head?: boolean, rowHeadLabel?: string, label?: string }} o
 * @returns {{ root: HTMLTableElement, row: (id: string | number) => HTMLTableRowElement,
 *   cell: (id: string | number, key: string) => HTMLTableCellElement, set: (id: string | number, key: string, text: string | number) => void }}
 */
export function table({ columns, rows, rowHead = (id) => String(id), className = '', head = true, rowHeadLabel = '', label = '' }) {
  const who = label ? `table("${label}")` : 'table';
  if (!Array.isArray(columns)) throw fail(who, `columns must be an array, got ${describe(columns)}`, EG_COLUMN);
  checkColumns(who, columns);
  if (!Array.isArray(rows)) throw fail(who, `rows must be an array, got ${describe(rows)}`, "e.g. rows: ['a', 'b']");
  if (rows.length === 0) throw fail(who, 'rows: none, got an empty array', "pass at least one row id, e.g. rows: ['a', 'b']");
  rows.forEach((id, i) => {
    if (typeof id !== 'string' && typeof id !== 'number') throw fail(who, `rows[${i}] must be a string or a number, got ${describe(id)}`, "e.g. rows: ['a', 'b']");
  });
  const cls = (/** @type {Column} */ c) => [c.num ? 'n' : '', c.className ?? ''].filter(Boolean).join(' ') || null;
  const corner = el('th', { scope: 'col' }, rowHeadLabel || el('span', { class: 'vh' }, 'row'));
  const headRow = el('tr', {}, corner, ...columns.map((c) => el('th', { scope: 'col', class: cls(c), title: c.title }, c.label)));
  /** @type {Map<string, { tr: HTMLTableRowElement, cells: Map<string, HTMLTableCellElement> }>} keyed by the id's text */
  const byId = new Map();
  for (const id of rows) {
    if (byId.has(String(id))) throw fail(who, `rows must have unique ids, got ${describe(id)} twice`, "each row needs its own id, e.g. rows: ['a', 'b']");
    const head = rowHead(id);
    if (!(typeof head === 'string' || typeof head === 'number' || isNode(head))) {
      throw fail(who, `rowHead() must return a string, a number or a node, got ${describe(head)}`, 'e.g. rowHead: (id) => `row ${id}`');
    }
    const cells = new Map();
    const tds = columns.map((c) => { const td = el('td', { class: cls(c) }); cells.set(c.key, td); return td; });
    byId.set(String(id), { tr: el('tr', {}, el('th', { scope: 'row' }, head), ...tds), cells });
  }
  const root = el('table', { class: ['ui-table', className].filter(Boolean).join(' '), 'aria-label': label || null },
    head ? el('thead', {}, headRow) : null,
    el('tbody', {}, ...[...byId.values()].map((r) => r.tr)));
  const entry = (/** @type {string | number} */ id) => {
    const r = byId.get(String(id));
    if (!r) throw fail(who, `no row ${shownId(id)}; rows: ${listOf(rows)}`, 'pass one of those ids');
    return r;
  };
  /** the text node set() wrote into each cell (null: an empty text): a cell whose only child is that node is set's own text, not nodes */
  const written = new WeakMap();
  const cell = (/** @type {string | number} */ id, /** @type {string} */ key) => {
    const td = entry(id).cells.get(key);
    if (!td) throw fail(who, `no column ${describe(key)}; columns: ${columns.map((c) => c.key).join(', ')}`, 'pass one of those keys');
    return td;
  };
  return {
    root,
    row: (id) => entry(id).tr,
    cell,
    set(id, key, text) {
      const td = cell(id, key);
      const own = written.has(td) && td.childNodes.length === (written.get(td) ? 1 : 0) && td.firstChild === written.get(td);
      if (td.childNodes.length > 0 && !own) {
        throw fail(who, `cell ${describe(id)} ${describe(key)} holds child nodes, got text ${describe(String(text))}`,
          `a cell with nodes is filled with cell(${describe(id)}, ${describe(key)}).append(...) and not set`);
      }
      put(td, String(text));
      written.set(td, td.firstChild);
    },
  };
}
