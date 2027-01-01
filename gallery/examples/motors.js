// A complete panel: two motors' temperatures, their load, the supply and a chart of their current.
// Its line in a page's window table: motors: panel('Motors', motorsPanel),
import { dial, meter, fact, badge, key, row, large } from 'hwc/ui/index.js';
import { plot } from 'hwc/control/chart/plot.js';

export function motorsPanel(body, { data, title }) {
  const dials = ['pan', 'tilt'].map((name) => dial({ label: name, unit: '°C', max: 90, warn: 70, bad: 80 }));
  const load = meter({ label: 'load' });
  const supply = fact('Supply');
  const state = badge();
  const current = plot({ unit: 'A', range: { floor: 1 }, series: [
    { get: (s) => s.pan, color: '--sky' }, { get: (s) => s.tilt, color: '--amber' }] }, { title: 'Current' });
  title.append(state.root);
  body.append(row(...dials.map((d) => d.root)), load.root, supply.root, large(key('--sky', 'pan'), key('--amber', 'tilt'), current.root));
  data.subscribe((s) => {
    dials.forEach((d, i) => d.set(s.temperature[i]));
    load.set(s.load, `${Math.round(100 * s.load)}%`);
    supply.set(`${s.volts.toFixed(1)} V`, s.volts < 12 ? 'warn' : '');
    state.set(s.volts < 12 ? 'low supply' : '', 'warn');
    current.push({ t: s.t, pan: s.current[0], tilt: s.current[1] });
  });
}
