// The ui kit: one builder per components.css class. A page imports it as hwc/ui/index.js, as pages write it through the
// importmap (hwc/ → hwc/web/): import { button, seg, num } from 'hwc/ui/index.js'.
// The API shape: a simple builder is positional, label first: button(label, onClick, opts), select(label, list, value, onChange, opts),
// checkbox(label, checked, onChange, opts), card(title, ...children). A builder with many settings takes one options object: slider({...}),
// numberField({...}), textField({...}), meter({...}), seg({...}), table({...}), toggle({...}). progressRow({ live }) and note(lines, { live })
// take an opt-in live flag. A label is a string (a wrapper), or { text, hidden: true } for no visible label: a bare control, no wrapper (fields.js, number.js).
// Helpers, not builders: logScale(lo, hi) (the scale a log slider takes) and arming() (the two presses a destructive command waits
// for) return plain objects with no root; ARM_MS is the arming window in ms. round(v, d), sig(v, n) (format.js) and svgFrom(markup)
// (dom.js) return a number, a string or a node, not a builder.
// Returns: every builder except button, buttons and card returns { root, … } (its element and its methods); button returns the
// bare element, buttons a div, card the section, and key, row, large and more (readout.js) their element.
// Every error the kit throws reads "<who>: <what>; fix: <example>", where what is "<field> <problem>, got <value>" (errors.js).
// busy(node, text), isBusy(node) and busyAnnounce(node, text, name) (busy.js): a button in flight (aria-busy, a progress label, its clicks
// swallowed until release). busy writes no live region: busyAnnounce says the start and the end, once each, through the page's one status region.
// The page announces the start and the end through a live region (progressRow or note with { live: true }), not per update.
export { el, put, svg } from './dom.js';
export { svgFrom } from './svg.js';
export { store } from './store.js';
export { fetchJSON } from './fetchjson.js';
export { button, buttons, toggle, select, checkbox, textField, numberField, slider, logScale } from './controls.js';
export { meter } from './meter.js';
export { dial } from './dial.js';
export { stick } from './stick.js';
export { turnDial } from './turndial.js';
export { seg } from './seg.js';
export { note, progressRow, arming, ARM_MS } from './status.js';
export { UNKNOWN, num, signed, int, length, show, round, sig } from './format.js';
export { table } from './table.js';
export { card } from './card.js';
export { fact, badge, key, row, large, more } from './readout.js';
export { lockNode, retitleNode as retitle } from './lock.js';
export { busy, isBusy } from './busy.js';
export { busyAnnounce } from './busy_announce.js';
