// The shell's entry (index.html, served at `/`): the machines as this server lists them. A server with no list shows its own page
// (<meta name="home">) as the one machine.
import { getJson } from '../shared/fetch.js';
import { startShell } from './shell.js';

/** Starts the shell on this page (index.html). */
export function main() {
  const home = document.querySelector('meta[name="home"]')?.getAttribute('content') || '/control.html';
  const alone = { machines: [{ id: 'here', title: location.hostname, self: true, hubs: [{ name: 'sim', url: location.origin, views: { control: home }, self: true, up: true }] }] };

  startShell({
    get: async () => {
      const doc = await getJson('/api/hubs', { signal: AbortSignal.timeout(1900) });
      return doc.machines?.length ? doc : alone;
    },
  });
}
