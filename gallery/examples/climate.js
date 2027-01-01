// A complete panel on a light card: the air around the machine, its history, and what is rarely wanted folded away.
// Its line in a page's window table: climate: panel('Climate', climatePanel, { kind: 'card' }),
import { fact, large, more } from 'hwc/ui/index.js';
import { plot } from 'hwc/control/chart/plot.js';

export function climatePanel(body, { data }) {
  const air = fact('Air'), damp = fact('Humidity'), dew = fact('Dew point'), since = fact('Read for');
  const chart = plot({ unit: '°C', range: { floor: 40 }, series: [{ get: (s) => s.air, color: '--sky' }] }, { title: 'Air', height: 80 });
  let first = null;
  body.append(air.root, damp.root, large(chart.root), more('More', dew.root, since.root));
  data.subscribe((s) => {
    first ??= s.t;
    air.set(`${s.air.toFixed(1)} °C`, s.air > 35 ? 'warn' : '');
    damp.set(`${Math.round(s.humidity)} %`);
    dew.set(`${(s.air - (100 - s.humidity) / 5).toFixed(1)} °C`);
    since.set(`${Math.round(s.t - first)} s`);
    chart.push({ t: s.t, air: s.air });
  });
}
