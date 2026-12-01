// The ui kit: one builder per components.css class. A page imports it as hwc/ui/index.js, as pages write it through the
// importmap (hwc/ → hwc/web/): import { button, seg, num } from 'hwc/ui/index.js'.
// The API shape: a simple builder is positional, label first: button(label, onClick, opts), select(label, list, value, onChange),
// checkbox(label, checked, onChange), card(title, ...children). A builder with many settings takes one options object: slider({...}),
// numberField({...}), seg({...}), table({...}), toggle({...}). progressRow({ live }) and note(lines, { live }) take an opt-in live flag.
// Helpers, not builders: logScale(lo, hi) (the scale a log slider takes) and arming() (the two presses a destructive command waits
// for) return plain objects with no root; ARM_MS is the arming window in ms.
// Returns: every builder except button, buttons and card returns { root, … } (its element and its methods); button returns the
// bare element, buttons a div, card the section.
// Every error the kit throws reads "<who>: <what>; fix: <example>", where what is "<field> <problem>, got <value>" (errors.js).
export { el, put, svg, store, fetchJSON } from './dom.js';
export { button, buttons, toggle, select, checkbox, numberField, slider, logScale } from './controls.js';
export { seg } from './seg.js';
export { note, progressRow, arming, ARM_MS } from './status.js';
export { UNKNOWN, num, signed, int, length, show } from './format.js';
export { table } from './table.js';
export { card } from './card.js';
export { lockNode, retitleNode as retitle } from './lock.js';
