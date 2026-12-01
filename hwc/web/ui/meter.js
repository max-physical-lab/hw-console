// A meter: a labelled bar for a fraction (hwc/web/ui/meter.js), the markup components.css .meter styles: label | .track > .fill | .val.
// It is role=meter (aria-label = label, aria-valuemin 0, aria-valuemax 1, aria-valuenow = the clamped fraction, aria-valuetext = the
// text). meter({ label, tone }): label a non-empty string; tone '' (the default), 'ok', 'warn' or 'bad' (checked).
// set(frac, text, tone): frac is a number; it is clamped to [0, 1] (the fill's width, aria-valuenow). A non-finite frac (NaN, Infinity)
// is an empty fill with no aria-valuenow: the text still shows. text (a string) is the value cell and the aria-valuetext. tone, when
// given, is checked and kept; left out, the tone in effect stays. The tones: 'ok' is the cool fill (.fill.cool), 'bad' the alarm fill
// (.fill.alarm), '' and 'warn' the default fill. Writes are put-style: a text or a width that is the same is not written again.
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

/**
 * @param {{ label: string, tone?: '' | 'ok' | 'warn' | 'bad' }} o
 * @returns {{ root: HTMLDivElement, set: (frac: number, text: string, tone?: '' | 'ok' | 'warn' | 'bad') => void }}
 */
export function meter({ label, tone = '' }) {
  const who = `meter("${label}")`;
  if (typeof label !== 'string' || label === '') throw fail('meter()', `label must be a non-empty string, got ${describe(label)}`, EG);
  checkTone(who, tone);
  const fill = el('div', { class: 'fill' });
  const val = el('span', { class: 'val' });
  const root = el('div', { class: 'meter', role: 'meter', 'aria-label': label, 'aria-valuemin': '0', 'aria-valuemax': '1', 'aria-valuenow': '0' },
    el('span', {}, label), el('div', { class: 'track' }, fill), val);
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
      if (root.getAttribute('aria-valuetext') !== text) root.setAttribute('aria-valuetext', text);
      put(val, text);
    },
  };
}
