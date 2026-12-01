// A small data table (look/components.css .ui-table): one row per id, one column per key. The first column is the row head
// (th scope=row, rowHead(id)); a num column is right-aligned (.n). Options: head: false (no thead, the body alone); rowHeadLabel
// (the corner cell's text; empty: a visually-hidden 'row', class vh); className (the table's, and a column's on its th and td);
// caption (a <caption>) or label (the table's aria-label). set(id, key, text) writes through put: only a changed text touches
// the DOM. A cell that holds nodes is filled with cell(id, key).append(...), never set: set would replace them.
import { el, put, describe } from './dom.js';

/** @typedef {{ key: string, label: string, title?: string, num?: boolean, className?: string }} Column */

/**
 * @param {{ columns: Column[], rows: Array<string | number>, rowHead?: (id: string | number) => string, className?: string,
 *   head?: boolean, rowHeadLabel?: string, caption?: string, label?: string }} o
 * @returns {{ root: HTMLTableElement, row: (id: string | number) => HTMLTableRowElement,
 *   cell: (id: string | number, key: string) => HTMLTableCellElement, set: (id: string | number, key: string, text: string | number) => void }}
 */
export function table({ columns, rows, rowHead = (id) => String(id), className = '', head = true, rowHeadLabel = '', caption = '', label = '' }) {
  const cls = (/** @type {Column} */ c) => [c.num ? 'n' : '', c.className ?? ''].filter(Boolean).join(' ') || null;
  const corner = el('th', { scope: 'col' }, rowHeadLabel || el('span', { class: 'vh' }, 'row'));
  const headRow = el('tr', {}, corner, ...columns.map((c) => el('th', { scope: 'col', class: cls(c), title: c.title }, c.label)));
  /** @type {Map<string | number, { tr: HTMLTableRowElement, cells: Map<string, HTMLTableCellElement> }>} */
  const byId = new Map();
  for (const id of rows) {
    if (byId.has(id)) throw new Error(`table: rows has duplicate id ${describe(id)}; each row needs its own id, e.g. rows: ['a', 'b']`);
    const cells = new Map();
    const tds = columns.map((c) => { const td = el('td', { class: cls(c) }); cells.set(c.key, td); return td; });
    byId.set(id, { tr: el('tr', {}, el('th', { scope: 'row' }, rowHead(id)), ...tds), cells });
  }
  const root = el('table', { class: ['ui-table', className].filter(Boolean).join(' '), 'aria-label': label || null },
    caption ? el('caption', {}, caption) : null,
    head ? el('thead', {}, headRow) : null,
    el('tbody', {}, ...[...byId.values()].map((r) => r.tr)));
  const entry = (/** @type {string | number} */ id) => {
    const r = byId.get(id);
    if (!r) throw new Error(`table: no row ${id} (rows: ${rows.join(', ')})`);
    return r;
  };
  const cell = (/** @type {string | number} */ id, /** @type {string} */ key) => {
    const td = entry(id).cells.get(key);
    if (!td) throw new Error(`table: no column ${key} (columns: ${columns.map((c) => c.key).join(', ')})`);
    return td;
  };
  return {
    root,
    row: (id) => entry(id).tr,
    cell,
    set: (id, key, text) => put(cell(id, key), String(text)),
  };
}
