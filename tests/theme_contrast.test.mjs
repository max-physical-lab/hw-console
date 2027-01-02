// The theme tokens (hwc/web/look/tokens.css) as a contract, in BOTH themes (light = the bare :root; dark = :root[data-theme="dark"], which the
// prefers-color-scheme block repeats): (1) no colour is defined for one theme only: the dark block names every colour token whose value is
// not meant to be the light one (SAME_IN_BOTH is the whole list of those that are meant to), and the two dark blocks (the system's and the pin)
// are one set; (2) every ink the pages put on a surface reads at WCAG 2.x AA (4.5:1) on that surface, in each theme, against the page's
// ground at both ends of its gradient; (3) a fill that carries its own ink (a chosen pill, the accent, a danger) reads against it.
// A surface is an rgba token laid on the ground, as the browser composes it. A new token pair is one line in PAIRS.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const css = readFileSync(fileURLToPath(new URL('../hwc/web/look/tokens.css', import.meta.url)), 'utf8');
const block = (/** @type {string} */ head) => {
  const i = css.indexOf(head);
  assert.ok(i >= 0, `no ${head} in tokens.css`);
  const body = css.slice(css.indexOf('{', i) + 1, css.indexOf('\n}', i));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
};
const LIGHT = block(':root {');
const DARK_PIN = block(':root[data-theme="dark"] {');
const DARK_SYSTEM = block(':root:not([data-theme="light"]) {');
const DARK = { ...LIGHT, ...DARK_PIN };
// a token may name another (the panel's names are the card's): read through, in that theme
const through = (/** @type {Record<string, string>} */ t) => {
  const value = (/** @type {string} */ v) => { const m = v.match(/^var\((--[\w-]+)\)$/); return m ? value(t[m[1]]) : v; };
  return Object.fromEntries(Object.entries(t).map(([k, v]) => [k, value(v)]));
};
const THEMES = { light: through(LIGHT), dark: through(DARK) };

// colour tokens the dark block does not redefine, each on purpose: the recessed strip, the series hues, the guides, the heat map, the pose-ink
// hues (the light theme's pose hues, and what the light-pinned monitor page reads) and the shadows
const SAME_IN_BOTH = new Set(['--well', '--pose-x-ink', '--pose-y-ink', '--pose-z-ink', '--pose-roll-ink', '--pose-pitch-ink', '--pose-yaw-ink',
  '--series0', '--series1', '--series2', '--series3', '--series4', '--series5', '--guide',
  '--heat-in', '--heat-hot', '--heat-warm', '--heat-cool', '--heat-line', '--float-shadow', '--float-shadow-drag']);

const isColor = (/** @type {string} */ v) => /^(#[0-9a-f]{3,8}|rgba?\(|color-mix\()/i.test(v);
const rgba = (/** @type {string} */ v) => {
  const h = v.match(/^#([0-9a-f]{6})$/i);
  if (h) return [0, 2, 4].map((i) => parseInt(h[1].slice(i, i + 2), 16)).concat(1);
  const m = v.match(/^rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\s*\)$/);
  assert.ok(m, `not a colour this test reads: ${v}`);
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
};
const over = (/** @type {number[]} */ top, /** @type {number[]} */ under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
const lin = (/** @type {number} */ c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const lum = (/** @type {number[]} */ c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
const ratio = (/** @type {number[]} */ a, /** @type {number[]} */ b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

// a surface in a theme, over each end of the page's ground (the worst case is judged); a token name, or a name over another surface
const grounds = (/** @type {Record<string, string>} */ t) => [rgba(t['--bg-center']), rgba(t['--bg-edge'])];
const surface = (/** @type {Record<string, string>} */ t, /** @type {string} */ name) => {
  const [base, ...on] = name.split('@');
  const under = on.length ? surface(t, on[0]) : grounds(t);
  return under.map((g) => over(rgba(t[base]), g));
};
// text token -> the surfaces it is read on (the notation: surface@under: the first laid on the second)
const CARD = ['--card', '--field', '--soft', '--well@--card', '--hover@--card'];
/** @type {[string, string[]][]} */
const PAIRS = [
  ['--ink', [...CARD, '--sys', '--hover@--sys', '--cube-face']],
  ['--ink-muted', [...CARD, '--sys', '--hover@--sys', '--cube-face']],
  ['--ok-ink', ['--card', '--field', '--sys']], ['--bad-ink', ['--card', '--field', '--sys']], ['--warn-ink', ['--card', '--field', '--sys', '--hover@--sys']],
  ['--soft-ink', ['--card', '--field', '--soft', '--sys']],
  ['--accent', ['--card', '--field', '--sys']], // as text: the capped rate, a hovered list row
  ['--panel-ink', ['--panel', '--panel-line@--panel']],
  ['--panel-muted', ['--panel', '--panel-line@--panel', '--hover@--panel']],
  ['--amber', ['--panel']], ['--sky', ['--panel']], ['--red', ['--panel']], ['--green', ['--panel']],
];
// a fill and the ink it carries (the ink is the second)
/** @type {[string, string][]} */
const FILLS = [['--pill-on', '--pill-on-ink'], ['--accent', '--accent-ink'], ['--danger', '--danger-ink'], ['--amber', '--panel'], ['--sky', '--panel'],
  ['--red', '--panel']];

test('no colour is defined for one theme only: the dark block redefines every colour token except the listed same-in-both ones', () => {
  const missing = Object.keys(LIGHT).filter((k) => isColor(LIGHT[k]) && !(k in DARK_PIN) && !SAME_IN_BOTH.has(k));
  assert.deepEqual(missing, [], 'a colour token with only a light value: give it a dark value, or list it in SAME_IN_BOTH if it is meant to be the same');
  const darkOnly = Object.keys(DARK_PIN).filter((k) => !(k in LIGHT));
  assert.deepEqual(darkOnly, [], 'a token defined in the dark block only has no value in the light theme');
  const listed = [...SAME_IN_BOTH].filter((k) => !(k in LIGHT) || k in DARK_PIN);
  assert.deepEqual(listed, [], 'SAME_IN_BOTH names a token that is absent or is redefined for dark');
});

test('the system dark (prefers-color-scheme) and the dark pin (data-theme) are one set of values', () => {
  assert.deepEqual(DARK_SYSTEM, DARK_PIN);
});

test('every ink reads at 4.5:1 on each surface it is put on, in both themes', () => {
  const bad = [];
  for (const [theme, t] of Object.entries(THEMES)) {
    for (const [ink, surfaces] of PAIRS) {
      for (const s of surfaces) {
        const seen = surface(t, s).map((bg) => ratio(over(rgba(t[ink]), bg), bg));
        const worst = Math.min(...seen);
        if (worst < 4.5) bad.push(`${theme}: ${ink} on ${s} ${worst.toFixed(2)}:1`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

test('a fill reads against the ink it carries at 4.5:1, in both themes', () => {
  const bad = [];
  for (const [theme, t] of Object.entries(THEMES)) {
    for (const [fill, ink] of FILLS) {
      const f = over(rgba(t[fill]), grounds(t)[0]);
      const q = ratio(over(rgba(t[ink]), f), f);
      if (q < 4.5) bad.push(`${theme}: ${ink} on ${fill} ${q.toFixed(2)}:1`);
    }
  }
  assert.deepEqual(bad, []);
});

test('a control boundary reads at 3:1 on its card and on a panel, in both themes (WCAG 1.4.11)', () => {
  for (const [theme, t] of Object.entries(THEMES)) {
    for (const s of ['--card', '--panel']) {
      const worst = Math.min(...surface(t, s).map((bg) => ratio(rgba(t['--control-line']), bg)));
      assert.ok(worst >= 3, `${theme}: --control-line on ${s} ${worst.toFixed(2)}:1`);
    }
  }
});
