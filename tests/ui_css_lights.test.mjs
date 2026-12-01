// The window-head lights and the kit's button rules. A light is a button in .lights, whatever class it carries (a kit .btn included).
// The phone rule (phone.css) skips the lights and still sizes other window buttons; the kit's .btn hover (components.css) leaves the
// lights out, so a light keeps its own hover (desk.css); the lights have no :disabled rule (the kit locks by aria-disabled, and the
// lights never lock). happy-dom 21 evaluates a complex :not(...) wrongly (a light matches .btn:not(.lights > *)), so the exemption is
// pinned by its selector text; the simple parts of each selector are matched against the markup.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const LOOK = new URL('../hwc/web/look/', import.meta.url);
const css = (/** @type {string} */ f) => readFileSync(new URL(f, LOOK), 'utf8');

// the selectors of the rules whose body has the declaration text (each comma-separated part, comments removed)
/** @param {string} source @param {string} declaration @returns {string[]} */
const selectorsWith = (source, declaration) => {
  const out = [];
  for (const m of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!m[2].includes(declaration)) continue;
    const sel = m[1].replace(/\/\*[\s\S]*?\*\//g, '').trim();
    for (const part of sel.split(/,\s*(?![^(]*\))/)) out.push(part.trim());
  }
  return out;
};

const dom = () => {
  document.body.className = 'phone';
  document.body.innerHTML = '<div class="win"><div class="head"><div class="lights"><button class="btn">−</button><button>+</button>'
    + '<button class="btn grow">g</button></div><button class="btn" id="own">own</button></div><div class="body">'
    + '<button class="btn" id="plain">Go</button><select id="sel"></select></div></div>';
  return /** @type {HTMLElement} */ (document.querySelector('.win'));
};

test('the phone rule skips the lights by their place (any class) and still sizes the other window buttons and selects', () => {
  dom();
  const sels = selectorsWith(css('phone.css'), 'min-height: 40px');
  assert.ok(sels.some((s) => s.includes(':not(.lights *)')), 'the lights are excluded structurally, not by a class name');
  assert.ok(!sels.some((s) => /\.(min|max|grow|close)\b/.test(s)), 'no consumer class names in the phone rule');
  const plain = sels.find((s) => s.includes('select')) ?? '';
  assert.ok(document.getElementById('sel')?.matches(plain), 'a window select is still sized');
  const body = sels.find((s) => s.includes('button')) ?? '';
  assert.ok(document.getElementById('plain')?.matches(body.replace(/:not\([^)]*\)/g, '')), 'a window body button is still sized (its exemption aside)');
});

test('the kit .btn hover leaves the lights out (.lights > * in its :not), so a light with class btn gets no kit hover background', () => {
  dom();
  const hover = selectorsWith(css('components.css'), 'background: var(--hover)').filter((s) => s.includes('.btn:not('));
  assert.equal(hover.length, 1, 'one kit .btn hover rule');
  assert.ok(hover[0].includes(', .lights > *):hover'), 'the lights are in its :not list');
  const plainBtn = document.getElementById('plain');
  assert.ok(plainBtn?.matches(hover[0].replace(/:hover/g, '').replace(/:not\(\.primary[^)]*\)/, '')), 'an ordinary kit button is still matched');
});

test('the lights have no :disabled rule and no :not(:disabled) hover (desk.css)', () => {
  const desk = css('desk.css');
  assert.doesNotMatch(desk, /\.lights button:disabled/);
  assert.doesNotMatch(desk, /\.lights button:not\(:disabled\)/);
  assert.match(desk, /\.lights button:hover \{ color: var\(--ink\); \}/);
  assert.match(desk, /\.win\.panel \.lights button:hover \{ color: var\(--panel-ink\); \}/);
});

test('the panel lights hover is the one hover rule of a panel light: its selector has the panel and the lights, not the kit class', () => {
  dom().classList.add('panel');
  const panelHover = selectorsWith(css('desk.css'), 'color: var(--panel-ink)');
  assert.deepEqual(panelHover.filter((s) => s.includes('.lights')), ['.win.panel .lights button:hover']);
  const light = /** @type {Element} */ (document.querySelector('.lights .btn'));
  assert.ok(light.matches('.win.panel .lights button'), 'the panel light rule matches a light with class btn');
});

// round 13 (item 5): a light locked with aria-disabled (the kit's lock) dims at the shared locked opacity, with the default cursor; the
// shared aria-disabled rule does not list a light, so desk.css carries it.
test('a light locked with aria-disabled dims at --disabled-opacity with the default cursor (desk.css), and matches the rule', () => {
  const desk = css('desk.css');
  const rule = desk.match(/\.lights button\[aria-disabled="true"\] \{([^}]*)\}/);
  assert.ok(rule, 'the locked light rule exists');
  assert.match(rule[1], /opacity: var\(--disabled-opacity\)/, 'the shared locked opacity');
  assert.match(rule[1], /cursor: default/, 'the default cursor, not the pointer');
  assert.match(css('components.css'), /opacity: var\(--disabled-opacity\)/, 'the shared opacity token the rule reuses');
  document.body.innerHTML = '<div class="lights"><button aria-disabled="true">−</button></div>';
  assert.equal(/** @type {Element} */ (document.querySelector('.lights button')).matches('.lights button[aria-disabled="true"]'), true);
});
