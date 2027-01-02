// The shell's address and machine list, pure: ?m=<machine>&hub=<name>&view=<name> says where a link opens.
/** @typedef {{ name: string, url: string, views: Record<string, string>, up?: boolean, self?: boolean, kind?: string, power?: string | null, sha?: string | null, uptime_s?: number, why?: string, apart?: boolean, speed?: number, idle?: boolean, driver?: string | null }} Hub */
/** @typedef {{ id: string, title: string, self?: boolean, hubs: Hub[] }} Machine */
export const VIEWS = Object.freeze([['control', 'Control'], ['motions', 'Motions'], ['recordings', 'Recordings'], ['system', 'System']]);

const DOWN = /** @type {Record<string, string>} */ ({ refused: 'its service is stopped', unreachable: 'its computer does not answer', timeout: 'its computer does not answer' });

/** Why a hub that is down is, in plain words ('' while it runs). @param {Hub} hub */
export const whyDown = (hub) => (hub.up !== false ? '' : DOWN[hub.why ?? ''] ?? (hub.why?.startsWith('HTTP') ? 'its service answers with an error' : 'not running'));

/** The place the address asks for, made one that exists: the asked machine, else the server's own; the asked hub, else its own, else one
 * that runs; the asked view, else Control. @param {Machine[]} machines @param {{ m?: string | null, hub?: string | null, view?: string | null }} [at] */
export function resolve(machines, at = {}) {
  const machine = machines.find((m) => m.id === at.m) ?? machines.find((m) => m.self) ?? machines[0];
  if (!machine) return null;
  const hub = machine.hubs.find((h) => h.name === at.hub) ?? machine.hubs.find((h) => h.self) ?? machine.hubs.find((h) => h.up) ?? machine.hubs[0];
  if (!hub) return null;
  const view = at.view && (at.view === 'system' || hub.views[at.view]) ? at.view : 'control'; // System is the shell's own
  return { machine, hub, view };
}

/** The address of a place, relative: '?m=…&hub=…&view=…'. @param {string} m @param {string} hub @param {string} view */
export const address = (m, hub, view) => `?${new URLSearchParams({ m, hub, view })}`;

/** What the address asks of the page itself (`play=…` of an old link): all but the shell's own words. @param {string} search */
export const passed = (search) => [...new URLSearchParams(search)].filter(([k]) => !['m', 'hub', 'view', 'embed'].includes(k));

/** An IPv4 address's IPv6 spelling, another site to the browser; '' for a name or an IPv6 address. @param {string} host */
export const mapped = (host) => (/^\d+(\.\d+){3}$/.test(host) ? `[::ffff:${host}]` : '');

/** The frame's address: the hub's view in embed mode. @param {Hub} hub @param {string} view @param {[string, string][]} [extra] */
export function frameUrl(hub, view, extra = [], own = '') {
  const url = new URL(hub.views[view] ?? hub.views.control, hub.url);
  // a hub on the shell's own address is framed by that address's IPv6 spelling: another site to the browser, so another process, and a
  // frame that hangs cannot hang the shell's Stop (ports alone do not separate processes on plain http)
  if (hub.apart && url.hostname === own && mapped(own)) url.hostname = mapped(own);
  for (const [k, v] of extra) url.searchParams.set(k, v);
  url.searchParams.set('embed', '1');
  return url.href;
}
