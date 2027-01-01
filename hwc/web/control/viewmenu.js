// The console's View ▾ (console.js): what the 3D view draws and how the page looks, the things set once and left —
// Show (showparts.js's part controls), Dark, the charts' window (chart/timeaxis.js), Reset layout, and the help (mouse,
// keys, Disturb). One popover under its button, right-aligned with it; a press outside or Escape shuts it. The theme is
// pinned on <html data-theme> only while it differs from the system's, and remembered in this browser (a convenience).
import { setVar } from './style.js';
import { getTheme, initTheme, setTheme, setThemeKey } from '../shared/theme.js';
import { sliderOf, spanOf, spanText } from './chart/timeaxis.js';
import { ESC, onEscape } from './pointer.js';
import { slider } from '../ui/index.js';
import { button, el, put, seg, toggle } from './ui.js';
// the help: groups of items (a heading and a list each)
// The machine's own help (its tools, its keys) is given by the page (options.help); the default is the generic view's.
/** @typedef {{ span: () => number, setSpan: (s: number) => void, onSpan: (fn: (s: number) => void) => unknown }} Feed */
/** @typedef {{ title: string, items: (string | Node)[] }} HelpGroup */
const HELP = [
  { title: 'Time', items: ['simulated ÷ real time (log); past what this computer runs (max, hatched) it runs flat out, behind'] },
  { title: 'Mouse', items: ['drag ⠿ (top right) to move a panel, hold Shift to snap', '− / + (top left) resize it',
    'drag the view to rotate, right-drag to pan, scroll to zoom', 'click a part for its name'] },
  { title: 'Keys', items: ['P pause or resume', 'Space resume (paused)', 'Esc cancels a press or a pending Go', '⌘K / Ctrl K commands'] },
];

/** show: Show's nodes; feed: the charts' (span, setSpan, onSpan); onReset: the layout's -> {button, pop}. The View ▾ button is a
 *  disclosure (aria-expanded, aria-controls the popover); its items are the kit's buttons and controls. */
/** @param {{ show: Node[], extra?: Node[], feed: Feed, onReset: () => void, help?: HelpGroup[], helpSummary?: string, themeKey?: string }} o */
export function viewMenu({ show, extra = [], feed, onReset, help = HELP, helpSummary = 'Help: mouse, keys', themeKey = 'hwc-control-theme' }) {
  const POP = 'view-pop';
  // the look is hwc's (hwc/web/shared/theme.js): the pin, the stored choice, the system's change and another tab's storage event;
  // Light | Dark is one seg (the kit's), as every choice on the page is
  const look = seg({ options: [{ id: 'light', label: 'Light', title: 'the light look' }, { id: 'dark', label: 'Dark', title: 'the dark look' }],
    onChange: (id) => setTheme(id), size: 'sm', label: 'Look' });
  const paint = () => look.set(getTheme() === 'dark' ? 'dark' : 'light');
  setThemeKey(themeKey); // where the look is remembered (the machine gives its key: its saved choice survives)
  initTheme(paint); // applies the stored choice and paints once

  // the chart window: the kit's slider (readout none; spanOut shows the span's text beside it, as before)
  const sp = slider({ label: { text: 'chart window', hidden: true }, min: 0, max: 1, value: sliderOf(feed.span()), readout: 'none',
    valuetext: (x) => spanText(spanOf(x)), attrs: { id: 'span' }, onInput: (x) => feed.setSpan(spanOf(x)) });
  const span = sp.range;
  const spanOut = el('output', { id: 'span-out' }, spanText(feed.span()));
  feed.onSpan((s) => put(spanOut, spanText(s)));

  const line = (/** @type {string} */ label, /** @type {Node[]} */ ...c) => el('div', { class: 'vline' }, el('b', {}, label), ...c);
  const reset = button('Reset layout', () => onReset(), { shape: 'pill', title: 'put every panel back where it started' });
  const pop = el('div', { class: 'sys showpop viewpop', id: POP, hidden: '' },
    line('Parts', ...show),
    ...extra,
    line('Look', look.root, reset),
    line('Charts', span, spanOut),
    el('details', { class: 'help' }, el('summary', {}, helpSummary), ...help.flatMap(({ title, items }) => [el('h3', {}, title), el('ul', {}, ...items.map((t) => el('li', {}, t)))])));
  const disclose = toggle({ label: 'View ▾', state: 'expanded', controls: POP, shape: 'pill', title: 'what the view draws, the look, the charts, help',
    onChange: (on) => open(on) });
  const open = (/** @type {boolean} */ on) => {
    pop.hidden = !on;
    disclose.set(on);
    if (!on)
      return;
    const r = disclose.root.getBoundingClientRect();
    setVar(pop, '--view-r', `${Math.max(8, window.innerWidth - r.right)}px`);
    setVar(pop, '--view-y', `${r.bottom + 8}px`);
  };
  document.addEventListener('pointerdown', (e) => {
    if (!pop.hidden && !pop.contains(/** @type {Node} */ (e.target)) && !disclose.root.contains(/** @type {Node} */ (e.target)))
    open(false);
  });
  onEscape(() => {
    open(false);
    return false;
  }, ESC.dismiss);
  return { button: disclose.root, pop };
}
