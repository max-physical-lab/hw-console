// The position page: a machine's position drives in the simulator on the shared desk page.
import { startDeskPage } from '../deskpage.js';
import { positionPanels } from './panels.js';

// column, menu group; a squeezed window's body scrolls
const WINDOWS = {
  now: { column: 'left', group: 'Monitor' },
  targets: { column: 'left', group: 'Control', squeeze: 160 },
  tracking: { column: 'right', group: 'Monitor', squeeze: 160 },
};

export async function startPositionOperator() {
  const config = await (await fetch('/operator.json')).json();
  document.title = '[SIM] ' + config.title;
  return startDeskPage({ title: config.title, windows: WINDOWS, shown: config.panels, floor: config.floor, view: config.view,
    panels: positionPanels,
    onMessage(m) { if (m.type === 'error') throw new Error(m.message); } });
}
