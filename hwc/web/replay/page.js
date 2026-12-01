// The replay page: recorded runs (hwc.run/1, hwc/run.py; the consumer serves them at <runs>index.json and <runs><name>.json)
// played back on the robot. The robot is drawn from the run's q and base by the tree FK, nothing is solved here (no IK in
// a page; the index lists each as {name, label} or, for a file hwc.run.write_index could not read, {…, invalid: why}: shown
// disabled with the reason, and never read); a run is read only when it is picked, and the page holds at most the current one.
// What a run carries beyond that (`extra`) is the consumer's layer: startReplay hands it every blended frame.
// This is an operator-class page (a picker, a transport, an orbit camera); the read-only page is agent.js.
//
// The page's HTML has: #left (a .stack inside it gets the transport card; both are required), #right, #bottom (docks the model
// is centred between), #loading (removed once the list is in), #sys-status (a failure stays there), optionally #theme (a button).
// startReplay({ ...boot options, ...options }) -> ctx (boot's context plus { player, orbit, ui, open, fail }):
//   boot       a consumer's own boot around hwc's (its context is what the hooks get)      ui         a toolkit (Toolkit below)
//   runs       the directory of run files (default ./runs/)       speeds, speed   the speed menu and its first choice
//   rerecord   how to record again: the sentence an old file is refused with            themeKey   the stored light/dark key
//   interp     {extra name: 'lin' | 'quat' | 'step'} (player.js)
//   setup(ctx)        before the transport card (build the consumer's own panels; ctx.player exists)
//   controls(ctx) -> [nodes]  appended to the transport card        ready(ctx)   after the layout, before the first run
//   onLoad(run, ctx) -> string?  a run is chosen and valid (a returned sentence joins the status)
//   onFrame(state, run, ctx)     after q/base are drawn at every change (player.js: t, i, q, base, extra, ended)
// A run whose robot_hash is not the build's (boot's robotHash, from provenance.json) plays with a warning in the status line.
import { boot as hwcBoot } from '../shared/boot.js';
import { getTheme, initTheme, setTheme, setThemeKey } from '../shared/theme.js';
import { centerBetweenDocks, orbit } from '../operator/camera.js';
import { makePlayer } from './player.js';
import { runProblem, runWarning } from './run.js';
import { withRun } from './url.js';
import * as defaultUi from '../ui/index.js';
import { fetchJSON, put } from '../ui/dom.js';
import { fail as kitFail } from '../ui/errors.js';

// The toolkit startReplay draws with (the `ui` option). hwc/web/ui/index.js has each name; a consumer's own toolkit must too.
// Each entry is the real signature, so a consumer's toolkit is checked against the one the page calls.
/**
 * @typedef {object} Toolkit
 * @property {typeof import('../ui/dom.js').el} el                      el(tag, attrs, ...children) -> the element
 * @property {typeof import('../ui/card.js').card} card                 card(title, ...children) -> section.card
 * @property {typeof import('../ui/controls.js').button} button         button(label, onClick, {variant, shape, size, title, attrs}) -> button
 * @property {typeof import('../ui/controls.js').buttons} buttons       buttons(...nodes) -> div.buttons
 * @property {typeof import('../ui/controls.js').select} select         select(label, [[value, text]], value, onChange) -> {root, get, set, options, lock}
 *   (the page passes a listed value, or undefined when no run is listed; it never passes or sets null)
 * @property {typeof import('../ui/slider.js').slider} slider         slider({label, unit, min, max, step, value, onInput, onChange, limit, scale, readout, format, valuetext}) -> {root, range, num, set, get, span, lock}
 * @property {typeof import('../ui/status.js').note} note               note(lines) -> {root, set(text, tone)}
 * @property {typeof import('../ui/controls.js').checkbox} checkbox     checkbox(label, checked, onChange) -> {root, get, set, lock}
 */

// the time slider's step, and the shortest span a run can have (a single sample at t = 0 spans one step)
const TIME_STEP = 0.005;
// a run's time span: from min(0, its first sample) to its last sample, and at least one step past its first sample
/** @param {any} r @returns {[number, number]} */
const spanOf = (r) => [Math.min(0, r.t[0]), Math.max(r.t[r.t.length - 1], r.t[0] + TIME_STEP)];

/**
 * @param {{ boot?: (...a: any[]) => Promise<any>, ui?: Toolkit, runs?: string, speeds?: number[], speed?: number,
 *   rerecord?: string | null, themeKey?: string, interp?: Record<string, string>, setup?: (ctx: any) => void,
 *   controls?: (ctx: any) => any[], ready?: (ctx: any) => void, onLoad?: (run: any, ctx: any) => string | undefined,
 *   onFrame?: (state: any, run: any, ctx: any) => void, [option: string]: any }} [o]
 */
export async function startReplay({ boot: bootWith = hwcBoot, ui = defaultUi, runs = './runs/', speeds = [0.1, 0.25, 0.5, 1], speed = 0.25,
  rerecord = null, themeKey = undefined, interp = {}, setup = (..._a) => {}, controls = (..._a) => [], ready = (..._a) => {},
  onLoad = (..._a) => undefined, onFrame = (..._a) => {}, ...bootOptions } = {}) {
  const left = document.getElementById('left');
  if (!left) throw kitFail('startReplay()', 'element #left is missing from the page', 'add <div id="left"> with a <div class="stack"> inside it');
  const stack = left.querySelector('.stack');
  if (!stack) throw kitFail('startReplay()', 'element .stack is missing inside #left', 'add <div class="stack"></div> inside <div id="left">');
  const [right, bottom] = ['right', 'bottom'].map((id) => document.getElementById(id));
  const loading = document.getElementById('loading'), sys = document.getElementById('sys-status');

  // the look: the stored choice before the page is drawn; the Dark button shows the look in effect
  const themeBtn = document.getElementById('theme');
  const paintTheme = () => {
    const dark = getTheme() === 'dark';
    themeBtn?.classList.toggle('primary', dark);
    themeBtn?.setAttribute('aria-pressed', String(dark));
  };
  themeBtn?.addEventListener('click', () => { setTheme(getTheme() === 'dark' ? 'light' : 'dark'); paintTheme(); });
  if (themeKey) setThemeKey(themeKey);
  initTheme(paintTheme);

  // a failure stays on the page (the status line, persistent); the startup overlay goes at the first one
  const fail = (text) => { loading?.remove(); if (sys) { sys.textContent = text; sys.hidden = false; } };
  const clearFail = () => { if (sys) { sys.textContent = ''; sys.hidden = true; } };

  const app = await bootWith(document.body, null, { coalesce: true, ...bootOptions });
  const { v, drawn, robot, robotHash = null } = app; // robotHash: the build's (a consumer's own boot may not give it: no comparison)
  let list = [], listed = true;
  try { list = await fetchJSON(`${runs}index.json`); } catch (e) { listed = false; fail(`run list: ${e.message}`); }
  loading?.remove();

  let run = /** @type {any} */ (null), shown = '', latest = 0; // run: the run playing; shown: its name in the pick; latest: the newest pick (an older answer is dropped)
  let held = /** @type {{ name: string, got: any } | null} */ (null); // the one run the page holds: a pick reads it, another pick replaces it
  const read = async (/** @type {string} */ name) => {
    if (held?.name === name) return held.got;
    const got = await fetchJSON(`${runs}${encodeURIComponent(name)}.json`).then((r) => ({ run: r, problem: runProblem(r, robot, { rerecord }) }));
    held = { name, got };
    return got;
  };

  const player = makePlayer((s) => {
    drawn.place(s.q, s.base);
    time.set(+s.t.toFixed(3));
    sync(); // the play label follows the player: on play and pause, and on each frame it reports (its end too)
    onFrame(s, run, ctx);
  }, { interp });
  const play = ui.button('Play', () => { if (player.playing()) player.pause(); else player.play(); sync(); }, { variant: 'primary' });
  const sync = () => put(play, player.playing() ? 'Pause' : 'Play');
  const restart = ui.button('Restart', () => { player.seek(0); player.play(); sync(); });
  const time = ui.slider({ label: 't', unit: 's', min: 0, max: 1, step: TIME_STEP, value: 0, onInput: (s) => { player.pause(); player.seek(s); sync(); } });
  const ctx = { ...app, player, ui, orbit: null, open: null, fail };

  ctx.orbit = orbit(v);
  setup(ctx);

  // ---- the transport card ----
  const status = ui.note();
  // an entry the index marks invalid (write_index could not read it) is listed disabled with its reason, and never read
  const byName = new Map(list.map((r) => [r.name, r]));
  const wanted = new URLSearchParams(location.search).get('run');
  const start = (list.find((r) => r.name === wanted && !r.invalid) ?? list.find((r) => !r.invalid))?.name ?? '';
  const pick = ui.select('run', list.map((r) => [r.name, r.label]), start || undefined, (name) => open(String(name)));
  for (const o of pick.root.querySelectorAll('option')) {
    const r = byName.get(o.value);
    if (r?.invalid) { o.disabled = true; o.title = `not a run file: ${r.invalid}`; }
  }
  const menu = ui.select('speed', speeds.map((k) => [k, `${k}×`]), String(speed), (k) => player.speed(k));
  stack.append(ui.card('Recorded run', pick.root, ui.buttons(play, restart), time.root, menu.root, ...controls(ctx), status.root));
  centerBetweenDocks(v, left, right, bottom);
  ready(ctx);

  async function open(/** @type {string} */ name) {
    if (!name) return;
    const mine = ++latest;
    status.set('loading…');
    let got;
    try {
      got = await read(name);
    } catch (e) {
      if (mine !== latest) return; // a later pick has the say
      fail(`${name}: ${e.message}`);
      status.set(`${name} did not load`, 'bad');
      if (shown) pick.set(shown); // the run still playing is shown again; with none, the pick stays and the status says why
      return;
    }
    if (mine !== latest) return;
    if (got.problem) { // refused, and why: the run still shown keeps playing
      status.set(`${name} cannot be replayed: ${got.problem}`, 'bad');
      if (shown) pick.set(shown);
      return;
    }
    clearFail();
    // the run that plays keeps playing until the new one is accepted (onLoad, the span, then the player's load): a failure at any
    // step puts back what was there, the run and its time, and plays it again if it was playing
    const prev = { run, name: shown, at: player.now(), wasPlaying: player.playing() };
    let loaded = false;
    try {
      const next = got.run;
      const more = onLoad(next, ctx);
      time.span(...spanOf(next));
      run = next;
      shown = name;
      player.pause(); // accepted: the new run replaces the one that played
      loaded = true;
      player.load(next);
      player.speed(menu.get());
      const warn = runWarning(next, robotHash); // not a refusal: the run plays, the status says it may not match
      status.set(`${next.t.length} samples${more ? ` · ${more}` : ''}${warn ? ` · ${warn}` : ''}`, warn ? 'warn' : '');
      history.replaceState(null, '', withRun(location.href, name));
    } catch (e) {
      // back to the run that was playing. With none before, a player that already loaded this one keeps it (run and name say so)
      if (prev.run || !loaded) { run = prev.run; shown = prev.name; }
      fail(`${name}: ${e.message}`);
      status.set(`${name} cannot be opened: ${e.message}`, 'bad');
      if (prev.run) {
        time.span(...spanOf(prev.run));
        if (loaded) { player.load(prev.run); player.seek(prev.at); if (prev.wasPlaying) player.play(); }
        pick.set(prev.name);
      }
      sync();
    }
    sync();
  }
  ctx.open = open;

  if (!list.length) {
    status.set(listed ? 'No recorded runs yet.' : 'The run list did not load (see above).', 'bad');
  } else if (!start) {
    const why = list.find((r) => r.invalid)?.invalid;
    status.set(`No recorded run can be replayed${why ? `: ${why}` : ''}`, 'bad');
  } else {
    await open(start); // a refused or unread start stays in the select; the status says why
  }
  return ctx;
}
