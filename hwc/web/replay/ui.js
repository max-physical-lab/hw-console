// The replay page's controls when the consumer brings none: small DOM builders in the look of look/components.css (.card,
// .btn, .row, .field, .note). A consumer with a toolkit of its own passes it to startReplay({ ui }) as long as it has
// el, card, button, buttons, select, slider and note with these signatures.
export function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  e.append(...children.filter((c) => c != null));
  return e;
}

export const card = (title, ...children) => el('section', { class: 'card' }, el('h2', {}, title), ...children);
export const button = (label, onclick, primary = false) => el('button', { class: primary ? 'btn primary' : 'btn', onclick }, label);
export const buttons = (...bs) => el('div', { class: 'buttons' }, ...bs);

// a range and a number box kept in sync; onInput(value) while dragging or typing; span(min, max): the ends anew
export function slider({ label, unit, min, max, step, value = 0, onInput }) {
  const range = el('input', { type: 'range', min, max, step, value });
  const num = el('input', { type: 'number', min, max, step, value, title: unit });
  const set = (x) => { range.value = x; num.value = x; };
  range.addEventListener('input', () => { num.value = range.value; onInput(+range.value); });
  num.addEventListener('input', () => {
    if (num.value === '' || !Number.isFinite(+num.value)) return;
    range.value = num.value;
    onInput(+num.value);
  });
  return { root: el('div', { class: 'row' }, el('label', { title: unit }, label), range, num), set,
    span(lo, hi) { for (const e of [range, num]) { e.min = lo; e.max = hi; } set(Math.min(hi, Math.max(+range.value, lo))); } };
}

export function select(label, options, value, onchange) {
  const s = el('select', { onchange: () => onchange(s.value) }, ...options.map(([v, text]) => el('option', { value: v }, text)));
  s.value = value;
  return { root: el('label', { class: 'field' }, el('span', {}, label), s), get: () => s.value, set: (v) => { s.value = v; } };
}

// a status line whose tone (ok / bad / warn / '') can change
export function note() {
  const p = el('p', { class: 'note' });
  return { root: p, set: (text, tone = '') => { p.textContent = text; p.className = `note ${tone}`; } };
}
