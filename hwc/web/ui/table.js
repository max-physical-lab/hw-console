// A small data table (look/components.css .ui-table): one row per id, one column per key. The first column is the row head
// (th scope=row, rowHead(id)); a num column is right-aligned (.n). Options: head: false (no thead, the body alone); rowHeadLabel
// (the corner cell's text; empty: a visually-hidden 'row', class vh); className (the table's, and a column's on its th and td);
// label (the table's aria-label). Row ids are compared as text: 1 and "1" are one row. set(id, key, text) writes through put:
// only a changed text touches the DOM. A cell that holds nodes is filled with cell(id, key).append(...), never set: set
// would replace them.
import { el, put } from './dom.js';
import { describe, fail } from './errors.js';

/** @typedef {{ key: string, label: string, title?: string, num?: boolean, className?: string }} Column */

// an id as an error shows it: its text and its type (1 (number), "1" (string))
/** @param {string | number} id */
const shownId = (id) => `${describe(id)} (${typeof id})`;

/**
 * @param {{ columns: Column[], rows: Array<string | number>, rowHead?: (id: string | number) => string, className?: string,
 *   head?: boolean, rowHeadLabel?: string, label?: string }} o
 * @returns {{ root: HTMLTableElement, row: (id: string | number) => HTMLTableRowElement,
 *   cell: (id: string | number, key: string) => HTMLTableCellElement, set: (id: string | number, key: string, text: string | number) => void }}
 */
export function table({ columns, rows, rowHead = (id) => String(id), className = '', head = true, rowHeadLabel = '', label = '' }) {
  const who = label ? `table("${label}")` : 'table';
  const cls = (/** @type {Column} */ c) => [c.num ? 'n' : '', c.className ?? ''].filter(Boolean).join(' ') || null;
  const corner = el('th', { scope: 'col' }, rowHeadLabel || el('span', { class: 'vh' }, 'row'));
  const headRow = el('tr', {}, corner, ...columns.map((c) => el('th', { scope: 'col', class: cls(c), title: c.title }, c.label)));
  /** @type {Map<string, { tr: HTMLTableRowElement, cells: Map<string, HTMLTableCellElement> }>} keyed by the id's text */
  const byId = new Map();
  for (const id of rows) {
    if (byId.has(String(id))) throw fail(who, `rows must have unique ids, got ${describe(id)} twice`, "each row needs its own id, e.g. rows: ['a', 'b']");
    const cells = new Map();
    const tds = columns.map((c) => { const td = el('td', { class: cls(c) }); cells.set(c.key, td); return td; });
    byId.set(String(id), { tr: el('tr', {}, el('th', { scope: 'row' }, rowHead(id)), ...tds), cells });
  }
  const root = el('table', { class: ['ui-table', className].filter(Boolean).join(' '), 'aria-label': label || null },
    head ? el('thead', {}, headRow) : null,
    el('tbody', {}, ...[...byId.values()].map((r) => r.tr)));
  const entry = (/** @type {string | number} */ id) => {
    const r = byId.get(String(id));
    if (!r) throw fail(who, `no row ${shownId(id)}; rows: ${rows.map(shownId).join(', ')}`, 'pass one of those ids');
    return r;
  };
  const cell = (/** @type {string | number} */ id, /** @type {string} */ key) => {
    const td = entry(id).cells.get(key);
    if (!td) throw fail(who, `no column ${describe(key)}; columns: ${columns.map((c) => c.key).join(', ')}`, 'pass one of those keys');
    return td;
  };
  return {
    root,
    row: (id) => entry(id).tr,
    cell,
    set: (id, key, text) => put(cell(id, key), String(text)),
  };
}
