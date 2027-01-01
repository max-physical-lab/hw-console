// makeConsole is one card whose rows read one state (acting, why, said, toolSeg); the TIME row
// and its state (the rate, its ceiling, the hold) are console/rate.js, which this file calls only through configure and frame.
// The control page's console (web/look/console.css): one fixed card at the top right, the same size and place whatever
// happens — no control appears, moves or reflows when a lock, a refusal or a load comes; each has its own room. Its rows,
// top to bottom, in the order a person reads a machine before touching it:
//   head      which machine (machinepill.js: SIM blue | REAL red badge, name, its clock or its link)
//   DRIVER    who drives (lease.js), Take control
//   TIME      a sim's: Pause (pause.js), the time scale (console/rate.js)
//   TOOL      a sim's: the tool of a press on the view (the machine's list, pointer.js). E-stop is the Machine window's (pinned: power.js); the modes are Pose control's (modeswitch.js)
//   foot      the status (why the controls wait, else what a press was refused (say, 4 s), else ready: always there, the row's
//             room), then Components (a phone's: library.js), Ghost, View ▾ (viewmenu.js), ⌘K (palette.js)
// (user 11-30: End loads and the status had a row each — two flat strips of equal weight; they share the rows they belong to)
// A phone (body.phone, win/phone.js): across the top, the head, its ⋯ opens the rest under it.
import { setVar } from './style.js';
import { isAbsent, openGate } from './gate/gate.js';
import { el, seg, toggle } from './ui.js';
import { viewMenu } from './viewmenu.js';
import { makeRate } from './console/rate.js';
import { DRAG_TOOL } from './pointer.js';
import { notice } from './notice/index.js';
import { policy } from './policy.js';

const READY = 'ready';
const WAITING = 'waiting for the machine'; // until the page's first lock(): nothing has answered, so nothing is ready

// lease null: no DRIVER row; onGhost null: no Ghost toggle (a page that commands nothing). onRate(k); feed: the charts' (its window); onReset: the layout; show: Show's nodes; pause: Pause;
// icons(name, px): the machine's pictogram fn (null: text-only tools); tools: the router's list (pointer.js)
// (pause.js); machine: machinePill(); lease: its root (lease.js); tabs: the phone's Components button; palette: the ⌘K button.
/** @typedef {{ id: string, label: string, title: string, icon?: string, sim?: string }} Tool */
/** @typedef {{ use: (id: string) => { ok: boolean, reason?: string | null }, tool: () => string, reason: () => string | null | undefined,
 *  onTool: (fn: (id: string, can: boolean) => void) => unknown }} ToolRouter */
/** @param {{ onGhost?: ((on: boolean) => void) | null, onRate: (k: number) => void, feed: import('./viewmenu.js').Feed, onReset: () => void,
 *  show: Node[], extra?: Node[], pause: Node, machine?: { head: HTMLElement } | null, lease?: Node | null, tabs?: Node | null, palette?: Node | null,
 *  gate?: import('./gate/gate.js').Gate, icons?: ((name: string, px: number) => string) | null, tools?: readonly Tool[],
 *  help?: import('./viewmenu.js').HelpGroup[], helpSummary?: string, themeKey?: string }} o */
export function makeConsole({ onGhost = null, onRate, feed, onReset, show, pause, extra,
  machine = null, lease = null, tabs = null, palette = null, gate = openGate(), icons = null, tools = [DRAG_TOOL], help, helpSummary, themeKey }) {
  const row = (/** @type {string} */ cls, /** @type {string | null} */ label, /** @type {import('../ui/dom.js').Child[]} */ ...c) => el('div', { class: `row ${cls}` }, label == null ? null : el('b', {}, label), ...c);

  // ---- TIME (a sim's): the row and its state are console/rate.js ----
  const timing = makeRate({ pause, onRate, gate });
  const time = timing.row;

  // ---- TOOL (a sim's): what a press on the view does ----
  const toolBox = el('div', { class: 'tools' }); // bindTools(router) fills it
  const world = row('world', 'TOOL', toolBox);

  // ---- status: what was refused (say: assertive, policy.notice.say), else the lock's reason, else ready ----
  // a refusal's words hold for their time whatever the lock says (the lock is shown again when they clear): say is never hidden by lock()
  // two nodes, one shown at a time: a role change on a live node is not reliably announced, so the lock's line is always polite and a
  // refusal's words are always assertive (the say line is its own node)
  const lockLine = notice({ tag: 'div', className: 'status' });
  const sayLine = notice({ tag: 'div', className: 'status', level: 'assertive' });
  // a line steps aside by its class, never by `hidden`: a hidden node leaves the accessibility tree, and both live nodes must exist from load
  // (web/look/console.css collapses .collapsed: no box, no footprint)
  const collapse = (/** @type {Element} */ node, /** @type {boolean} */ on) => node.classList.toggle('collapsed', on);
  collapse(sayLine.root, true);
  let why = /** @type {string | null} */ (WAITING), said = false;
  const paintStatus = () => {
    if (said)
      return;
    const t = why ?? READY;
    lockLine.show(t);
    lockLine.root.dataset.tone = why ? 'lock' : 'ready';
    collapse(lockLine.root, false);
    sayLine.clear();
    collapse(sayLine.root, true);
  };
  paintStatus(); // the status line is there from the start

  // ---- foot: the status, (a phone's Components), Ghost, View ▾, ⌘K ----
  const ghost = onGhost ? toggle({ label: 'Ghost', pressed: true, shape: 'pill', title: 'show the target pose (translucent)', onChange: onGhost }) : null;
  const view = viewMenu({ show, extra, feed, onReset, help, helpSummary, themeKey });
  const foot = row('foot', null, lockLine.root, sayLine.root, tabs, ghost?.root, view.button, palette);

  const root = el('nav', { class: 'console sys', 'data-kind': 'sim', 'aria-label': 'machine console' },
    machine?.head, lease && row('driver', null, lease), time, world, foot);
  document.body.append(root, view.pop);
  // where what hangs from the top of the page starts (--bar-bottom: the paused badge): under the
  // console when it runs across the top (a phone), else the page's own top
  const bottom = () => {
    const r = root.getBoundingClientRect();
    setVar(document.documentElement, '--bar-bottom', `${r.left < window.innerWidth / 3 ? r.bottom : 0}px`);
  };
  if (typeof ResizeObserver !== 'undefined')
    new ResizeObserver(bottom).observe(root);

  /** @type {ReturnType<typeof seg> | null} */
  let toolSeg = null; // the tools' choice
  const say = (/** @type {string} */ text) => {
    said = true;
    collapse(lockLine.root, true);
    collapse(sayLine.root, false);
    sayLine.show(text, { ms: policy.notice.say, onEnd: () => {
      said = false;
      paintStatus();
    } });
    sayLine.root.dataset.tone = 'said';
  };
  return {
    root,
    // the machine's tools, lit for the router's; Drag is dim where the target cannot be dragged, its title says why. A press
    // here or a tool's key that the router refuses says why (say)
    tools(/** @type {ToolRouter} */ router) {
      // the pictogram as a node: the machine's icons fn draws an SVG string, parsed here, never written as HTML
      const pic = (/** @type {string} */ name) => document.importNode(new DOMParser().parseFromString(/** @type {NonNullable<typeof icons>} */ (icons)(name, 15), 'image/svg+xml').documentElement, true);
      const tool = (/** @type {Tool} */ t) => el('span', { class: 'tool-l' }, icons ? pic(/** @type {string} */ (t.icon)) : null, el('span', { class: 'lbl' }, t.label));
      const move = tools.find((t) => t.id === 'move'); // a machine may have no drag tool
      // a press asks the router; the router's tool is what the choice shows (a refused press leaves it where it was)
      const s = seg({ options: tools.map((t) => ({ id: t.id, label: tool(t), title: t.title, refire: true })),
        size: 'sm', label: 'Tool', onChange: (id) => {
          const r = router.use(id);
          if (!r.ok && r.reason)
            say(r.reason);
          s.set(router.tool());
        } });
      toolSeg = s;
      toolBox.append(s.root);
      router.onTool((id, can) => {
        s.set(id);
        if (!move)
          return;
        s.button('move').classList.toggle('na', !can); // dim where the target cannot be dragged; still a press that says why
        s.retitle('move', can ? move.title : `Drag: ${router.reason() ?? 'not here'}`);
      });
    },
    // why the controls wait (null: none): the status line (the mode pills are Pose control's: modeswitch.js)
    lock(/** @type {string | null} */ w) {
      why = isAbsent(w) ? null : w; // a control not on this rig is hidden where it is, no lock here
      paintStatus();
    },
    say,
    ghost: () => ghost?.get() ?? false,
    // hello.sim: {kMax, disturb} | null (a real machine: no time, no tool); kind: hello.kind (sim | emu | real)
    configure(/** @type {({ kMax?: number | null } & Record<string, unknown>) | null} */ simInfo, kind = simInfo ? 'sim' : 'real') {
      root.dataset.kind = simInfo ? 'sim' : kind;
      world.hidden = !simInfo || tools.length < 2; // (one tool is no choice)
      for (const t of tools)
        if (toolSeg && t.sim)
          toolSeg.button(t.id).hidden = !simInfo?.[t.sim]; // (a tool the world has not is not offered)
      timing.configure(simInfo);
    },
    // every frame of a simulation (console/rate.js): k the session's timescale, rtMax its ceiling (null: not measured yet)
    frame: timing.frame,
  };
}
