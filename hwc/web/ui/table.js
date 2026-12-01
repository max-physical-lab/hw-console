// A small data table (look/components.css .ui-table): one row per id, one column per key. The first column is the row head
// (th scope=row, rowHead(id)); a num column is right-aligned (.n). set(id, key, text) writes through put: only a changed
// text touches the DOM.
import { el, put } from './dom.js';

/** @typedef {{ key: string, label: string, title?: string, num?: boolean }} Column */

/**
 * @param {{ columns: Column[], rows: Array<string | number>, rowHead?: (id: string | number) => string, className?: string }} o
 * @returns {{ root: HTMLTableElement, row: (id: string | number) => HTMLTableRowElement,
 *   cell: (id: string | number, key: string) => HTMLTableCellElement, set: (id: string | number, key: string, text: string | number) => void }}
 */
export function table({ columns, rows, rowHead = (id) => String(id), className = '' }) {
  const cls = (/** @type {Column} */ c) => (c.num ? 'n' : null);
  const head = el('tr', {}, el('th', { scope: 'col' }), ...columns.map((c) => el('th', { scope: 'col', class: cls(c), title: c.title }, c.label)));
  /** @type {Map<string | number, { tr: HTMLTableRowElement, cells: Map<string, HTMLTableCellElement> }>} */
  const byId = new Map();
  for (const id of rows) {
    if (byId.has(id)) throw new Error(`table: duplicate row id ${id} (each row needs its own id)`);
    const cells = new Map();
    const tds = columns.map((c) => { const td = el('td', { class: cls(c) }); cells.set(c.key, td); return td; });
    byId.set(id, { tr: el('tr', {}, el('th', { scope: 'row' }, rowHead(id)), ...tds), cells });
  }
  const root = el('table', { class: ['ui-table', className].filter(Boolean).join(' ') },
    el('thead', {}, head), el('tbody', {}, ...[...byId.values()].map((r) => r.tr)));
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
