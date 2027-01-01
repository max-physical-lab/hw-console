// A meter: a labelled bar for a fraction (hwc/web/ui/meter.js), the markup components.css .meter styles: label | .track > .fill, .tick | .val.
// It is role=meter (aria-label = label, aria-valuemin 0, aria-valuemax 1, aria-valuenow = the clamped fraction, aria-valuetext = the
// text); without a finite value it is role=img (a meter must have one) named "label: text". meter({ label, tone, tick }): label a non-empty string; tone '' (the default), 'ok', 'warn' or 'bad' (checked); tick a
// fraction or null, the first tick position: omitted it is null (hidden), a non-finite number hides it, anything else but a number or null throws.
// set(frac, text, tone): frac is a number; it is clamped to [0, 1] (the fill's width, aria-valuenow). A non-finite frac (NaN, Infinity)
// is an empty fill with no aria-valuenow: the text still shows. text (a string) is the value cell and the aria-valuetext. tone, when
// given, is checked and kept; left out, the tone in effect stays. The tones: 'ok' is the cool fill (.fill.cool), 'bad' the alarm fill
// (.fill.alarm), '' and 'warn' the default fill.
// setTick(frac | null): the tick is a thin marker on the track (a limit, a target) at left: frac * 100 %, clamped to [0, 1]. null hides
// it, and so does a non-finite frac (NaN, Infinity); a value that is not a number or null throws (setTick(undefined) too: it is not
// omitted-means-null, pass null to hide). The tick is decorative (aria-hidden):
// the text is the only accessible value. Writes are put-style: a text, width, tone or tick position that is the same is not written again.
import { el, put } from './dom.js';
import { describe, fail } from './errors.js';

const TONE_CLASS = { '': '', ok: 'cool', warn: '', bad: 'alarm' };
const EG = "e.g. meter({ label: 'CPU' })";

/** @param {string} who @param {unknown} tone */
const checkTone = (who, tone) => {
  if (!Object.prototype.hasOwnProperty.call(TONE_CLASS, /** @type {string} */ (tone))) {
    throw fail(who, `tone must be '', 'ok', 'warn' or 'bad', got ${describe(tone)}`, "e.g. set(0.4, '40 %', 'ok')");
  }
};

/** @param {string} who @param {string} name @param {unknown} f a fraction or null (a number is any number: non-finite hides) @param {string} fix */
const checkTick = (who, name, f, fix) => {
  if (f !== null && typeof f !== 'number') throw fail(who, `${name} must be a number or null, got ${describe(f)}`, fix);
};

/**
 * @param {{ label: string, tone?: '' | 'ok' | 'warn' | 'bad', tick?: number | null }} o
 * @returns {{ root: HTMLDivElement, set: (frac: number, text: string, tone?: '' | 'ok' | 'warn' | 'bad') => void, setTick: (frac: number | null) => void }}
 */
export function meter({ label, tone = '', tick = null }) {
  const who = `meter("${label}")`;
  if (typeof label !== 'string' || label === '') throw fail('meter()', `label must be a non-empty string, got ${describe(label)}`, EG);
  checkTone(who, tone);
  checkTick(who, 'tick', tick, 'e.g. meter({ label: \'Torque\', tick: 0.6 })');
  const fill = el('div', { class: 'fill' });
  const mark = el('div', { class: 'tick', 'aria-hidden': 'true' });
  const val = el('span', { class: 'val' });
  const root = el('div', { class: 'meter', role: 'meter', 'aria-label': label, 'aria-valuemin': '0', 'aria-valuemax': '1', 'aria-valuenow': '0' },
    el('span', {}, label), el('div', { class: 'track' }, fill, mark), val);
  /** @param {number | null} f */
  const placeTick = (f) => {
    const show = typeof f === 'number' && Number.isFinite(f);
    if (show) {
      const left = `${Math.round(Math.min(1, Math.max(0, f)) * 10000) / 100}%`;
      if (mark.style.left !== left) mark.style.left = left;
    }
    if (mark.hidden !== !show) mark.hidden = !show;
  };
  placeTick(tick);
  let cur = tone;
  return {
    root,
    /** @param {number} frac @param {string} text @param {'' | 'ok' | 'warn' | 'bad'} [t] */
    set(frac, text, t) {
      const w = `meter("${label}").set()`;
      if (typeof frac !== 'number') throw fail(w, `frac must be a number, got ${describe(frac)}`, 'e.g. set(0.4, "40 %")');
      if (typeof text !== 'string') throw fail(w, `text must be a string, got ${describe(text)}`, "e.g. set(0.4, '40 %')");
      if (t !== undefined) { checkTone(w, t); cur = t; }
      const finite = Number.isFinite(frac);
      const clamped = finite ? Math.min(1, Math.max(0, frac)) : 0;
      const width = `${Math.round(clamped * 10000) / 100}%`; // hundredths of a percent: 0.07 is 7%, not 7.000000000000001%
      if (fill.style.width !== width) fill.style.width = width;
      const cls = ['fill', TONE_CLASS[cur]].filter(Boolean).join(' ');
      if (fill.className !== cls) fill.className = cls;
      if (finite) {
        if (root.getAttribute('aria-valuenow') !== String(clamped)) root.setAttribute('aria-valuenow', String(clamped));
      } else {
        root.removeAttribute('aria-valuenow');
      }
      for (const [a, v] of /** @type {const} */ ([['aria-valuemin', '0'], ['aria-valuemax', '1'], ['aria-valuetext', text]])) {
        if (finite) { if (root.getAttribute(a) !== v) root.setAttribute(a, v); } else root.removeAttribute(a);
      }
      root.setAttribute('role', finite ? 'meter' : 'img');
      root.setAttribute('aria-label', finite ? label : `${label}: ${text}`);
      put(val, text);
    },
    /** @param {number | null} frac */
    setTick(frac) {
      const w = `meter("${label}").setTick()`;
      checkTick(w, 'frac', frac, 'e.g. setTick(0.5), or setTick(null) to hide it');
      placeTick(frac);
    },
  };
}
