// The recorded runs of every hub, read for the data view (rundata.js). Which hubs there are is /api/hubs (hwc.serve.hubs: the plain views, each as
// it answers now). This page reads only its own hub: its runs at /api/runs ({kind, runs}) and their documents at /runs/<name>.json, and another
// hub's at the same two addresses with ?hub=NAME, which this hub asks for it (hwc.serve.runs: the other may run on another computer, which a page
// may not read). `kind` (emu | real) is the label every run of that hub carries: it appears only here, as a label on data. A page loaded by a
// name /api/hubs does not list (a local hub) is its own hub's only.

import { getJson } from '../../shared/fetch.js';

/** @typedef {{name: string, origin: string, self: boolean, kind: string | null, runs: any[], error: string | null}} HubData */

/** @typedef {{ name: string, url: string, view?: boolean, up?: boolean, self?: boolean, kind?: string | null }} HubRow  one of /api/hubs' `hubs` */

const json = (/** @type {string} */ url) => getJson(url);

/** the hubs to list: /api/hubs' plain views (this page's own first), or this hub alone when /api/hubs lists none of them as this page's.
 * `origin`: where the hub's own pages are ('' = this one) */
/** @param {{ hubs?: HubRow[] } | null} [doc] */
export function hubsToRead(doc) {
  const rows = (doc?.hubs ?? []).filter((/** @type {HubRow} */ h) => !h.view);
  const own = rows.find((/** @type {HubRow} */ h) => h.self);
  const mine = { name: own?.name ?? 'this hub', origin: '', self: true, kind: own?.kind ?? null, up: true };
  return own ? [mine, ...rows.filter((/** @type {HubRow} */ h) => !h.self)
    .map((/** @type {HubRow} */ h) => ({ name: h.name, origin: new URL(h.url).origin, self: false, kind: h.kind ?? null, up: !!h.up }))] : [mine];
}

const via = (/** @type {{ name?: string, self?: boolean }} */ hub) => (hub.self === false ? `?hub=${encodeURIComponent(hub.name ?? '')}` : '');

/** where this page reads a run's document (hwc.run/1), whichever hub recorded it */
export const docUrl = (/** @type {{ name?: string, self?: boolean }} */ hub, /** @type {string} */ name) => `/runs/${encodeURIComponent(name)}.json${via(hub)}`;

/** every hub's catalogue. A hub that does not answer: its row says so; /api/hubs itself not answering is an error row of its own, and this hub
 * alone is still read. This hub's own runs do not wait for the others': `early` gets them first. @returns {Promise<HubData[]>} */
export async function readHubs({ get = json, early = (/** @type {HubData[]} */ _rows) => {} } = {}) {
  const catalogue = async (/** @type {{ name: string, origin: string, self: boolean, kind: string | null, up: boolean }} */ { up, ...h }) => {
    try {
      if (!up)
        throw new Error('down');
      const d = await get(`/api/runs${via(h)}`);
      return { ...h, kind: d.kind ?? h.kind, runs: d.runs ?? [], error: null };
    } catch (e) {
      return { ...h, runs: [], error: `No runs from ${h.name}` };
    }
  };
  const own = catalogue(hubsToRead(null)[0]);
  const listed = get('/api/hubs').then((doc) => ({ doc, error: null }), () => ({ doc: null, error: 'Couldn\'t list the machines' }));
  const first = await own;
  early([first]);
  const { doc, error } = await listed;
  const [mine, ...others] = hubsToRead(doc);
  const rows = [{ ...first, name: mine.name, kind: first.kind ?? mine.kind, error: first.error && `No runs from ${mine.name}` }, ...await Promise.all(others.map(catalogue))];
  return error ? [{ name: 'hubs', origin: '', self: false, kind: null, runs: [], error }, ...rows] : rows;
}

/** a run's document, through this page's own hub */
export const readRun = (/** @type {{ name?: string, self?: boolean }} */ hub, /** @type {string} */ name, { get = json } = {}) => get(docUrl(hub, name));
