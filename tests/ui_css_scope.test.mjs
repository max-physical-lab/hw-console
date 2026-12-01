// Round 15's CSS outcomes, read from the rules themselves (a cascade over the selectors that match the markup). desk.css's .win .line
// paints a readout's label muted and its value (b) ink; a kit slider's output.line inside a .row (in a .win) keeps --ink and the kit's
// clip (height 1lh, overflow hidden), because .row > output.line outranks .win .line. .cells > button is one nowrap rule for every
// count (two, three, four): .cells is the kit's generic grid helper, and the count classes carry no column template of their own.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const LOOK = new URL('../hwc/web/look/', import.meta.url);
const css = (/** @type {string} */ f) => readFileSync(new URL(f, LOOK), 'utf8');
const SHEETS = css('components.css') + '\n' + css('desk.css');

// (ids, classes and attributes or pseudo-classes, types): the specificity of a simple selector list part, no :not/:where inside
/** @param {string} s @returns {number[]} */
const specificity = (s) => {
  const ids = (s.match(/#[\w-]+/g) ?? []).length;
  const classes = (s.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g) ?? []).length;
  const types = s.split(/[\s>+~]+/).filter(Boolean).map((t) => t.split(/[.#[:]/)[0]).filter((x) => /^[a-z]/i.test(x)).length;
  return [ids, classes, types];
};
const cmp = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

// the declared value of prop that wins on el: the matching rule of highest specificity, the later one on a tie (comments removed)
/** @param {string} sheet @param {Element} el @param {string} prop */
const winner = (sheet, el, prop) => {
  let best = null;
  for (const m of sheet.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decl = [...m[2].matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].filter((d) => d[1] === prop);
    if (decl.length === 0) continue;
    for (const part of m[1].split(/,(?![^(]*\))/)) {
      const sel = part.trim();
      if (!sel || sel.startsWith('@')) continue;
      let hit = false;
      try { hit = el.matches(sel); } catch { hit = false; }
      if (!hit) continue;
      const sp = specificity(sel);
      if (best === null || cmp(sp, best.sp) >= 0) best = { sp, value: decl[decl.length - 1][2].trim() };
    }
  }
  return best?.value ?? null;
};

/** @param {string} html */
const mount = (html) => { document.body.innerHTML = html; return document.body; };

test('the slider readout in a window (.win .row > output.line) is ink, and keeps the kit clip: height 1lh, overflow hidden', () => {
  mount('<section class="win card"><div class="body"><div class="row"><label>Gain</label><input type="range"><output class="line">3</output></div></div></section>');
  const out = /** @type {Element} */ (document.querySelector('output'));
  assert.equal(winner(SHEETS, out, 'color'), 'var(--ink)');
  assert.equal(winner(SHEETS, out, 'height'), '1lh');
  assert.equal(winner(SHEETS, out, 'overflow'), 'hidden');
  assert.match(css('desk.css'), /\.win \.row > output\.line \{ color: var\(--ink\); height: 1lh; \}/);
});

test('the desk readout keeps its muted label and ink value: .win .line still paints the label muted, b ink', () => {
  mount('<div class="win"><div class="line">Gain <b>3</b></div></div>');
  assert.equal(winner(SHEETS, /** @type {Element} */ (document.querySelector('.line')), 'color'), 'var(--panel-muted)');
  assert.equal(winner(SHEETS, /** @type {Element} */ (document.querySelector('b')), 'color'), 'var(--panel-ink)');
  assert.equal(winner(SHEETS, /** @type {Element} */ (document.querySelector('.line')), 'height'), 'auto');
});

test('.cells > button is the one nowrap rule: it reaches a button of .cells two, three and four alike', () => {
  const components = css('components.css');
  assert.match(components, /\.cells > button \{ white-space: nowrap;/);
  assert.doesNotMatch(components, /\.cells\.three > button \{ white-space/);
  for (const n of ['two', 'three', 'four']) {
    mount(`<div class="cells ${n}"><button>Go</button></div>`);
    assert.equal(winner(SHEETS, /** @type {Element} */ (document.querySelector('button')), 'white-space'), 'nowrap', `.cells.${n} buttons do not wrap`);
  }
});

test('the .cells small-size padding for three stays (only the nowrap rule moved to every count)', () => {
  assert.match(css('components.css'), /\.win\[data-size="s"\] \.cells\.three > button \{ padding-inline: var\(--space-1\); \}/);
});
