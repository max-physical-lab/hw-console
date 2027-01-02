// The shell's address and machine list, pure: ?m=<machine>&hub=<name>&view=<name> says where a link opens.
/** @typedef {{ name: string, url: string, views: Record<string, string>, up?: boolean, self?: boolean, kind?: string, power?: string | null }} Hub */
/** @typedef {{ id: string, title: string, self?: boolean, hubs: Hub[] }} Machine */
export const VIEWS = Object.freeze([['control', 'Control'], ['motions', 'Motions'], ['recordings', 'Recordings'], ['system', 'System']]);

/** The place the address asks for, made one that exists: the asked machine, else the server's own; the asked hub, else its own, else one
 * that runs; the asked view, else Control. @param {Machine[]} machines @param {{ m?: string | null, hub?: string | null, view?: string | null }} [at] */
export function resolve(machines, at = {}) {
  const machine = machines.find((m) => m.id === at.m) ?? machines.find((m) => m.self) ?? machines[0];
  if (!machine) return null;
  const hub = machine.hubs.find((h) => h.name === at.hub) ?? machine.hubs.find((h) => h.self) ?? machine.hubs.find((h) => h.up) ?? machine.hubs[0];
  if (!hub) return null;
  const view = at.view && hub.views[at.view] ? at.view : 'control';
  return { machine, hub, view };
}

/** The address of a place, relative: '?m=…&hub=…&view=…'. @param {string} m @param {string} hub @param {string} view */
export const address = (m, hub, view) => `?${new URLSearchParams({ m, hub, view })}`;

/** The frame's address: the hub's view in embed mode. @param {Hub} hub @param {string} view */
export function frameUrl(hub, view) {
  const url = new URL(hub.views[view] ?? hub.views.control, hub.url);
  url.searchParams.set('embed', '1');
  return url.href;
}
