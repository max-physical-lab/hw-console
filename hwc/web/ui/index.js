// The ui kit: one builder per components.css class. A page imports it as hwc/ui/index.js, as pages write it through the
// importmap (hwc/ → hwc/web/): import { button, seg, num } from 'hwc/ui/index.js'.
export { el, put, svg, store, fetchJSON } from './dom.js';
export { button, buttons, select, checkbox, numberField, slider, logScale } from './controls.js';
export { seg } from './seg.js';
export { note, progressRow, arming, ARM_MS } from './status.js';
export { UNKNOWN, num, signed, int, length, show } from './format.js';
export { table } from './table.js';
export { card } from './card.js';
export { lockNode, retitleNode as retitle } from './lock.js';
