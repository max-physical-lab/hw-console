// The range and its readout, kept in sync (hwc/web/ui/slider.js). A value takes the one path (value.js): quantized to the step
// grid anchored at min, clamped to the grid's end under max (with overflow: true, not clamped to the track). Every value that
// enters goes through it: the constructor's value, set(x), a drag, a typed box value, span(), relimit(). A value whose grid point
// is not finite throws (set, span, the constructor); a typed one reverts the box and fires nothing.
// A user's value (a drag, a typed box value) goes through limit(x) first: limit's result is clamped into [min, max] (±Infinity is an
// end; NaN or a non-number throws) and rounded to the grid from the value limit was given (down when limit lowered it, up when it
// raised it, the nearest point when it kept it; one call, no search), then clamped under the grid's end. A wall is never crossed.
// - limit runs on user values only. relimit() is the only non-input path that runs it: it re-applies limit to get() when a
//   consumer's wall moved, repaints only when the value moved, and fires nothing. committed (below) is not touched by it.
// - A grid coarser than the range's positions (a log scale, step 1 over 1..1000): a key press moves the value one grid step in its
//   direction when the position quantizes to the value in effect (slider_step.js). A pointer drag (pointerdown to release) takes
//   the grid point nearest the pointer's value at each position: the positions of one grid point (its plateau) hold it, with no
//   step. The thumb shows get()'s position again on change, blur and the release of a drag (a drag also ends on blur or a cancel).
// - The text a value shows (slider_text.js) is computed before the value commits. A text function that throws, or returns no
//   string, throws naming it. A drag or a typed value then leaves the slider on its last good value, text and state (onInput is not
//   called) and the error reaches the listener's caller (the browser reports it). The constructor checks the initial text; set() and
//   span() change nothing on a refusal.
// - A refused value (limit moved it, or threw) leaves the slider showing the value in effect: the range shows get() at once (the
//   box too, unless the user is typing in it), then the error goes on (a throw), or the limit's result is what get() is.
// - onInput(x) on each drag or typed value; onChange(x) on change (enter, or leaving the box), and on a range release, only when
//   the committed value differs from the last committed one (the constructor's value, or the one set(), span() gave, or the last
//   onChange's). set() inside onInput makes the value committed, so that gesture's onChange finds nothing new and does not fire.
//   onInput and onChange may be null or absent (no listener); anything else that is not a function throws. blur only settles the box.
// - overflow: true keeps a value beyond the track: get(), the box, aria-valuetext, onInput and onChange show it, and the thumb sits
//   at the nearer end. The grid still applies (anchored at min), and limit still runs, its result not clamped to the track.
//   Without overflow (the default) a value is clamped to the track.
// - min === max is a zero-width track: the range is fixed there, and no scale is built for it. span(lo, hi) may make one; lo above
//   hi throws. span() validates everything before anything changes.
// - lock(why): disables the range and the box (lock.js). A locked value cannot change; set() still paints it. lock rewrites the box
//   to get(); it does not undo values already applied via onInput, and fires nothing.
// - While the user drags the range, the thumb stays where the user put it: paint does not rewrite range.value. A drag that limit
//   refused rewrites it (the wall shows). The range is rewritten on set, span, relimit (when the value moved), change, blur of the
//   range, the release of a drag (on the window), a typed box value, and after a refused value.
// - precision: d (an integer 0..20, default none): the value is rounded to d decimals after the grid (round, format.js), at absolute
//   decimals, not anchored at min. Drag, key press, typed value, set, limit's result and the constructor all take it. It never moves
//   a value past an end: where the rounding would cross min or the grid's end under max (or the track end, with overflow: no clamp),
//   that end is kept. Rounding after the grid means a step finer than 10^-d is shown at d decimals.
// - attrs: the range's own attributes (class, id, aria-*, data-*; the kit's own keys win; no on* listeners). The box and the output
//   take none. A drag ends on its release, a pointercancel, a blur or a lost capture: a key press after it steps as on a fresh slider.
// - The label is the range's name: its <label for> points at the range's id (a unique id per slider, or attrs.id), and the range takes
//   no aria-label. A label { text, hidden: true } leaves no <label> (an empty aria-hidden cell keeps the row's columns) and names the
//   range with aria-label = text instead. aria-valuetext on the range is the shown text of get(), trimmed: format() for readout 'output', valuetext(x) for
//   readout 'none' when given, else the number and its unit ("3 s"). It follows every change of the value. The <output> is aria-live off.
// - readout 'number' (the default): a number box shows get() at once, except while the user types in it: the typed text stays
//   through input, set() and span(), until the entry settles (change or blur); then the box is rewritten to get().
// - readout 'output': an <output class="line"> shows format(get()) and then the unit ("2 Hz": format(x) + " " + unit) in place of
//   the box; nothing is typed; components.css keeps it on one line. For a value shown, not typed: a log slider of physical quantities.
//   format with any other readout throws.
// - readout 'none': the range alone, its row (.row.no-readout) spans the value column too. valuetext(x) names the value for a screen
//   reader.
// - scale: (lo, hi) => {to(x) -> 0..1, from(p) -> x}, evaluated for min and max at construction and again on span(lo, hi). The
//   range is then always 0..1000 (step 1) through it; logScale(lo, hi) is the log one (lo > 0; scale.js). A scale whose positions
//   at the ends are not finite throws. The value is exact (get() and onInput give it, on the step grid); the thumb sits at the
//   nearest of the 1000 positions.
// - log -> linear (or back) without rebuilding: the scale reads a host state; change it and call span(lo, hi) (the ends stay).
// - retitle(title): the own title of the range and of the box (lock.js); the box's unit title is replaced by it. The output's
//   title (readout 'output') is set to it too.
import { el, ownAttrs, put, fitChars, checkAttrs } from './dom.js';
import { describe, fail } from './errors.js';
import { checkTitle, lockArg, lockNode, retitleNode } from './lock.js';
import { mapOf } from './scale.js';
import { touchGuard } from './touchguard.js';
import { checkEnds, checkFn, checkNumber, checkStep, clampTo, fitTo, gridEnd, quantize, roundFrom } from './value.js';
import { labelOf } from './fields.js';
import { round } from './format.js';

export { logScale } from './scale.js';

// The slider's argument checks beyond its ends and step (slider.js): readout, format, valuetext, overflow, precision and attrs. Each
// check names the slider and the field, the value it got and a fix (errors.js). A check that passes changes nothing.
/**
 * @param {string} who the slider, named in an error
 * @param {{ readout: unknown, format: unknown, valuetext: unknown, overflow: unknown, precision: unknown, attrs: unknown }} o
 */
function checkSliderShape(who, { readout, format, valuetext, overflow, precision, attrs }) {
  if (readout !== 'number' && readout !== 'output' && readout !== 'none') {
    throw fail(who, `readout must be 'number', 'output' or 'none', got ${describe(readout)}`, "e.g. readout: 'output'");
  }
  if (format != null && readout !== 'output') {
    throw fail(who, `format is shown by readout 'output' only, got readout '${readout}'`, "readout: 'output', or leave format out");
  }
  if (format != null && typeof format !== 'function') {
    throw fail(who, `format must be a function or null, got ${describe(format)}`, 'e.g. format: (x) => x.toFixed(2)');
  }
  if (valuetext != null && readout !== 'none') {
    throw fail(who, `valuetext is shown by readout 'none' only, got readout '${readout}'`, "readout: 'none', or leave valuetext out");
  }
  if (valuetext != null && typeof valuetext !== 'function') {
    throw fail(who, `valuetext must be a function or null, got ${describe(valuetext)}`, 'e.g. valuetext: (x) => `${x} of ten`');
  }
  if (typeof overflow !== 'boolean') throw fail(who, `overflow must be true or false, got ${describe(overflow)}`, 'e.g. overflow: true');
  if (precision != null && !(Number.isInteger(precision) && /** @type {number} */ (precision) >= 0 && /** @type {number} */ (precision) <= 20)) {
    throw fail(who, `precision must be an integer from 0 to 20, got ${describe(precision)}`, 'e.g. precision: 2');
  }
  if (attrs != null) checkAttrs(who, attrs, 'onInput');
}

// The step a key press adds to a user's value (slider.js), for a grid coarser than the range's positions (a log scale with step 1
// over 1..1000: one position moves the value by about 0.7%, so many positions share one grid point). Without it a key press never
// leaves that point. Pointer drags do not use it: their positions take the nearest grid point (slider.js). dir is the sign of the
// position's move since the last input (-1, 0, 1);
// y is the value the position quantizes to. dir 0: y. y is the value in effect and the position moved: one grid step in the move's
// direction. y lies behind the move (a drag's later positions, still on the plateau of the value it has just stepped to): the value
// in effect holds. Otherwise y. The caller quantizes the result (a step is on the grid, a hold is the value in effect).
/** @param {number} cur the value in effect @param {number} y @param {number} dir @param {number} step @returns {number} */
function stepOrHold(cur, y, dir, step) {
  if (dir === 0) return y;
  if (y === cur) return cur + dir * step;
  return Math.sign(y - cur) === -dir ? cur : y;
}

// The text a slider's value shows (slider.js, textOf). readout 'number': the valuetext is "3 s" (the value and its unit), the box
// shows the bare value. readout 'output': format(x), with the unit after it: format(x) + " " + unit ("2 Hz"), or String(x) with a unit
// ("2 Hz"); no unit, no space. readout 'none': valuetext(x), which the slider never adds a unit to. A text function that throws, or
// returns no string, throws naming it (format(x) threw …, valuetext(x) must return a string …). The result is what the slider shows.
/** @type {Record<'format' | 'valuetext', string>} */
const TEXT_FIX = {
  format: "e.g. format: (x) => x.toFixed(2)",
  valuetext: 'e.g. valuetext: (x) => `${x} of ten`',
};

/**
 * @param {string} who the slider's name in an error
 * @param {{ readout: string, unit: string, format: ((x: number) => string) | null, valuetext: ((x: number) => string) | null }} o
 * @returns {(x: number) => string}
 */
function textOf(who, { readout, unit, format, valuetext }) {
  const fn = readout === 'output' ? format : readout === 'none' ? valuetext : null;
  const suffix = readout === 'output' && unit ? ` ${unit}` : '';
  if (!fn) return (x) => (readout === 'output' ? `${x}${suffix}` : unit ? `${x} ${unit}` : String(x));
  const name = readout === 'output' ? 'format' : 'valuetext';
  return (x) => {
    let t;
    try {
      t = fn(x);
    } catch (e) {
      throw Object.assign(fail(who, `${name}(${x}) threw ${describe(/** @type {Error} */ (e)?.message ?? e)}`,
        `${name} returns a string for every value the slider takes, ${TEXT_FIX[name]}`), { cause: e });
    }
    if (typeof t !== 'string') throw fail(who, `${name}(${x}) must return a string, got ${describe(t)}`, `${name} returns a string, ${TEXT_FIX[name]}`);
    return readout === 'output' ? `${t}${suffix}` : t;
  };
}

let sliderSeq = 0; // the ids of the ranges the labels point at

// the scale of a track: none; a zero-width track (lo === hi) builds none, its one position is 0; else the consumer's scale
/** @param {string} who @param {any} scale @param {number} lo @param {number} hi */
const mapFor = (who, scale, lo, hi) => {
  if (!scale) return null;
  return lo === hi ? { to: () => 0, from: () => lo } : mapOf(who, scale, lo, hi);
};

/**
 * @typedef {object} SliderOpts
 * @property {string | { text: string, hidden: boolean }} label a string (visible), or { text, hidden: true } (no visible label)
 * @property {string} [unit] shown after the value by readout 'output' (and in the valuetext of readout 'number')
 * @property {number} min
 * @property {number} max
 * @property {number} [step]
 * @property {number} [value]
 * @property {((x: number) => void) | null} [onInput]
 * @property {((x: number) => void) | null} [onChange]
 * @property {((x: number) => number) | null} [limit]
 * @property {((lo: number, hi: number) => { to: (x: number) => number, from: (p: number) => number }) | null} [scale]
 * @property {'number' | 'output' | 'none'} [readout]
 * @property {((x: number) => string) | null} [format] readout 'output' only: the text of x, the unit added after it; null: String
 * @property {((x: number) => string) | null} [valuetext] readout 'none' only: the text a screen reader reads for x
 * @property {boolean} [overflow] keep a value beyond the track (see the header)
 * @property {number | null} [precision] an integer from 0 to 20: the value rounded to that many decimals (see the header)
 * @property {Record<string, any> | null} [attrs] the range's attrs (class, id, aria-*, data-*; no on* listeners)
 */
/**
 * @param {SliderOpts} o
 * @returns {{ root: HTMLDivElement, range: HTMLInputElement, num: HTMLInputElement | HTMLOutputElement | null, set: (x: number) => void,
 *   get: () => number, span: (lo: number, hi: number) => void, relimit: () => void, lock: (...args: any[]) => void, retitle: (title: string) => void }}
 */
export function slider({ label, unit = '', min, max, step, value = 0, onInput = null, onChange = null, limit = null, scale = null,
  readout = 'number', format = null, valuetext = null, overflow = false, precision = null, attrs = null }) {
  const lab = labelOf('slider()', label);
  const who = `slider("${lab.text}")`;
  checkEnds(who, min, max, ['min', 'max'], 'e.g. min: 0, max: 100', true);
  checkStep(who, step);
  checkSliderShape(who, { readout, format, valuetext, overflow, precision, attrs });
  checkFn(who, 'onInput', onInput, 'e.g. slider({ label: "x", min: 0, max: 1, onInput: (x) => preview(x) })');
  checkFn(who, 'onChange', onChange, 'e.g. slider({ label: "x", min: 0, max: 1, onChange: (x) => save(x) })');
  checkFn(who, 'limit', limit, 'e.g. limit: (x) => Math.min(x, 10)');
  checkFn(who, 'scale', scale, 'e.g. scale: logScale');
  checkNumber(who, 'value', value, 'e.g. value: 0');
  let lo = min, hi = max;
  let map = mapFor(who, scale, lo, hi);
  // a value on the grid, and on the track unless overflow: the one path of a host's value and of a user's
  // precision: the value rounded to precision decimals, after the grid, never past the track's ends (or the grid's end)
  const precise = (/** @type {number} */ v, /** @type {number} */ a, /** @type {number} */ b) => {
    if (precision == null || !Number.isFinite(v)) return v;
    const r = round(v, precision);
    return overflow ? r : clampTo(r, a, step == null ? b : gridEnd(a, b, step));
  };
  const fit = (/** @type {number} */ x, a = lo, b = hi) => precise(overflow ? quantize(x, a, step) : fitTo(x, a, b, step), a, b);
  // a host's value (set, the constructor) must have a finite grid point: a value past the float range is refused, naming the field
  const fitOrThrow = (/** @type {string} */ w, /** @type {string} */ what, /** @type {number} */ x, a = lo, b = hi) => {
    const v = fit(x, a, b);
    if (!Number.isFinite(v)) throw fail(w, `${what} must quantize to a finite grid value, got ${describe(x)}`, 'a larger step, or a value on the track');
    return v;
  };
  const textFor = textOf(who, { readout, unit, format, valuetext });
  let cur = fitOrThrow(who, 'value', value);
  let text = textFor(cur); // the initial value's text is checked here, at construction
  let committed = cur; // the value the host last heard as settled: the constructor's, set()'s, span()'s, or onChange's
  /** the value in effect, with its text: both are made first, so a text that throws leaves the slider as it was */
  const apply = (/** @type {number} */ v) => { const t = textFor(v); cur = v; text = t; };
  /** the one path for a user's value: the grid (and the track, unless overflow), the step a key press adds (dir: the sign of its move,
   *  0 for a typed value and for a drag), then limit. [value, refused]: refused when limit moved the value. Nothing is committed here. */
  const settle = (/** @type {number} */ x, /** @type {number} */ dir = 0) => {
    let y = fit(x);
    if (dir && step != null) { const h = stepOrHold(cur, y, dir, step); if (h !== y) y = fit(h); }
    if (!limit) return /** @type {const} */ ([y, false]);
    const z = limit(y);
    if (typeof z !== 'number' || Number.isNaN(z)) {
      throw fail(who, `the limit(x) result must be a number, got ${describe(z)}`, 'limit returns a number (Infinity is clamped to the ends), e.g. limit: (x) => Math.min(x, 10)');
    }
    if (overflow && !Number.isFinite(z)) throw fail(who, `the limit(x) result must be finite with overflow: true, got ${z}`, 'e.g. limit: (x) => Math.min(x, 15)');
    const inTrack = overflow ? z : clampTo(z, lo, hi);
    let v = step == null ? inTrack : roundFrom(inTrack, y, lo, step);
    if (!overflow) v = clampTo(v, lo, gridEnd(lo, hi, step));
    v = precise(v, lo, hi);
    return /** @type {const} */ ([v, v !== y]);
  };
  // the range's position: 0..1000 through the scale; else x clamped to the track (the thumb sits at the nearer end)
  const pos = (/** @type {number} */ x) => {
    if (!map) return String(clampTo(x, lo, hi));
    const p = map.to(x);
    return String(Number.isNaN(p) ? 0 : clampTo(Math.round(p * 1000), 0, 1000));
  };
  const id = attrs?.id || `hwc-slider-${++sliderSeq}`; // the page's id (attrs) names the range; the visible label points at it
  const hide = lab.hidden ? lab.text : null; // a hidden label names the range (aria-label) instead
  const range = el('input', ownAttrs(attrs, map
    ? { id, type: 'range', min: 0, max: 1000, step: 1, value: pos(cur), 'aria-valuetext': text.trim(), 'aria-label': hide }
    : { id, type: 'range', min, max, step: step ?? 'any', value: pos(cur), 'aria-valuetext': text.trim(), 'aria-label': hide }));
  let seen = +range.value; // the position at the last input (or the last paint): the direction of the next move
  let dragging = false; // a pointer drag is under way (pointerdown to release): its positions take the nearest grid point, no step
  const box = readout === 'number'
    ? el('input', { type: 'number', min, max, step: step ?? 'any', value: String(cur), title: unit || null, 'aria-label': lab.text ? `${lab.text} value` : null })
    : null;
  const out = readout === 'output'
    ? el('output', { class: 'line', title: unit || null, 'aria-label': lab.text ? `${lab.text} value` : null, 'aria-live': 'off' }, text)
    : null;
  const num = box ?? out;
  let typing = false; // the box holds text the user is typing: a repaint leaves it until the entry settles
  /** the box and the <output> show the value in effect; the range's text follows */
  const showNum = () => {
    if (box && !typing) { box.value = String(cur); fitChars(box, box.value); }
    if (out) { put(out, text); fitChars(out, text); }
    range.setAttribute('aria-valuetext', text.trim());
  };
  for (const end of [box && min, box && max]) if (typeof end === 'number') fitChars(/** @type {HTMLElement} */ (box), String(end));
  if (num) fitChars(num, box ? String(cur) : text);
  const paintRange = () => { range.value = pos(cur); seen = +range.value; };
  const paint = () => { paintRange(); showNum(); };
  const commitChange = () => { if (cur !== committed) { committed = cur; onChange?.(cur); } };
  const report = () => {
    typing = false;
    const p = +range.value, dir = dragging ? 0 : Math.sign(p - seen);
    seen = p;
    let settled = false;
    try {
      const [v, refused] = settle(map ? map.from(p / 1000) : p, dir);
      apply(v);
      settled = !refused;
    } finally {
      if (!settled) paintRange(); // a refused value (limit moved it, or a text refused): the range shows the value in effect
      showNum();
    }
    onInput?.(cur);
  };
  const guard = touchGuard(range, report, () => paintRange());
  range.addEventListener('input', guard.input);
  range.addEventListener('change', () => { guard.change(); paintRange(); commitChange(); });
  // a drag ends with its release, which may be outside the range: the window hears it (the listeners go after it), and the thumb
  // goes to get(). Pointerdown adds them; the same function is added once.
  const endDrag = () => {
    dragging = false;
    window.removeEventListener('pointerup', endDrag);
    window.removeEventListener('pointercancel', endDrag);
    paintRange();
  };
  range.addEventListener('pointerdown', () => {
    dragging = true;
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
  });
  // a drag ends on its release, a cancel, a blur or a lost capture: the flag resets, so the keys after it step
  for (const type of ['pointerup', 'pointercancel', 'blur', 'lostpointercapture']) range.addEventListener(type, endDrag);
  if (box) {
    const settleBox = () => { typing = false; showNum(); };
    box.addEventListener('input', () => {
      typing = true;
      const raw = box.value.trim();
      const x = raw === '' ? NaN : Number(raw);
      if (!Number.isFinite(x)) return; // an empty or half-typed box is no value yet
      if (!Number.isFinite(fit(x))) { settleBox(); return; } // a typed value past the float range: the box reverts, nothing fires
      try {
        apply(settle(x)[0]);
      } finally { paintRange(); showNum(); } // the box keeps the text the user typed
      onInput?.(cur);
    });
    box.addEventListener('change', () => { settleBox(); paintRange(); commitChange(); });
    box.addEventListener('blur', settleBox);
  }
  return {
    root: el('div', { class: readout === 'none' ? 'row no-readout' : 'row' },
      lab.hidden ? el('span', { 'aria-hidden': 'true' }) : el('label', { title: unit || null, for: lab.text ? id : null }, lab.text), range, num),
    range,
    num,
    /** @param {number} x */
    set(x) { checkNumber(who, 'set(value)', x, 'e.g. set(0.5)'); apply(fitOrThrow(`${who}.set()`, 'set(value)', x)); committed = cur; paint(); },
    get: () => cur,
    /** re-applies limit to the value in effect (a consumer's wall moved): repaints only a value that moved, fires nothing, and
     *  leaves committed alone (a value changed here is still reported on the next change) */
    relimit() { const before = cur; const [v] = settle(cur); if (v !== before) { apply(v); paint(); } },
    /** @param {number} a @param {number} b */
    span(a, b) {
      const w = `${who}.span`;
      checkEnds(w, a, b, ['lo', 'hi'], 'e.g. span(0, 100)', true);
      const nextMap = mapFor(w, scale, a, b); // everything is made before anything changes: a throw leaves the slider as it was
      const v = fitOrThrow(w, 'value', cur, a, b);
      const t = textFor(v);
      lo = a;
      hi = b;
      map = nextMap;
      cur = v;
      text = t;
      committed = v;
      if (!scale) { range.setAttribute('min', String(a)); range.setAttribute('max', String(b)); }
      if (box) { box.setAttribute('min', String(a)); box.setAttribute('max', String(b)); }
      paint();
    },
    /** @param {...any} args */
    lock(...args) {
      const why = lockArg(who, args);
      typing = false; // a box typed in is rewritten with get(); a later repaint writes it too
      if (box) box.value = String(cur);
      lockNode(range, why, `${who}.lock()`);
      if (box) lockNode(box, why, `${who}.lock()`);
    },
    /** @param {string} title */
    retitle(title) {
      checkTitle(`${who}.retitle()`, title);
      retitleNode(range, title, `${who}.retitle()`);
      if (box) retitleNode(box, title, `${who}.retitle()`);
      if (out) { if (title === '') out.removeAttribute('title'); else out.setAttribute('title', title); }
    },
  };
}
