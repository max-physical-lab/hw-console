// The replay page: recorded runs (hwc.run/1, hwc/run.py; the consumer serves them at <runs>index.json and <runs><name>.json)
// played back on the robot. The robot is drawn from the run's q and base by the tree FK, nothing is solved here (no IK in
// a page; the index lists each as {name, label} or, for a file hwc.run.write_index could not read, {…, invalid: why}: shown
// disabled with the reason, and never read); a run is read only when it is picked, and the page holds at most the current one.
// What a run carries beyond that (`extra`) is the consumer's layer: startReplay hands it every blended frame.
// This is an operator-class page (a picker, a transport, an orbit camera); the read-only page is agent.js.
//
// The page's HTML has: #left (a .stack inside it gets the transport card; both are required), #right, #bottom (docks the model
// is centred between), #loading (removed at once: at the first failure too), #sys-status (a failure stays there), optionally #theme.
// startReplay({ ...boot options, ...options }) -> ctx (boot's context plus { player, orbit, ui, open, fail }):
//   boot       a consumer's own boot around hwc's (its context is what the hooks get); a failure of it is reported, then thrown
//   ui         a toolkit (Toolkit below)                       runs, speeds, speed   the directory of run files; the speed menu
//   rerecord   how to record again: the sentence an old file is refused with       themeKey   the stored light/dark key
//   interp     {extra name: 'lin' | 'quat' | 'step'} (player.js)
//   setup(ctx)        before the transport card (build the consumer's own panels; ctx.player exists)
//   controls(ctx) -> [nodes]  appended to the transport card        ready(ctx)   after the layout, before the first run
//   onLoad(run, ctx) -> string?  runs BEFORE the run is accepted: the player then draws its first frame, so what onLoad sets is
//                     there for onFrame. A throw rejects the run; then onLoad(the run still playing) puts the consumer's state back,
//                     a partial load included. With no run before it, a throw leaves the consumer's partial state as it is: there is nothing
//                     to roll back to, so onLoad must not leave partial state behind when it throws.
//   onFrame(state, run, ctx)     after q/base are drawn at every change (player.js: t, i, q, base, extra, ended)
// The transport (Play, Restart, the time, the speed) is locked 'No run is loaded' until a run is accepted. A failed open with no
// run before it leaves none loaded (the pick shows none). A run whose robot_hash is not the build's plays with a warning.
import '../shell/embed.js'; // inside the app shell: its theme, and no drawing while out of sight
import { boot as hwcBoot } from '../shared/boot.js';
import { getTheme, initTheme, setTheme, setThemeKey } from '../shared/theme.js';
import { centerBetweenDocks, orbit } from '../operator/camera.js';
import { makePlayer } from './player.js';
import { runProblem, runWarning } from './run.js';
import { listOf } from './list.js';
import { spanOf, TIME_STEP } from './time.js';
import { withRun } from './url.js';
import * as defaultUi from '../ui/index.js';
import { put } from '../ui/dom.js';
import { fetchJSON } from '../ui/fetchjson.js';
import { fail as kitFail } from '../ui/errors.js';
import { lockNode } from '../ui/lock.js';

// The toolkit startReplay draws with (the `ui` option). hwc/web/ui/index.js has each name; a consumer's own toolkit must too.
// Each entry is the real signature, so a consumer's toolkit is checked against the one the page calls.
/**
 * @typedef {object} Toolkit
 * @property {typeof import('../ui/dom.js').el} el                      el(tag, attrs, ...children) -> the element
 * @property {typeof import('../ui/card.js').card} card                 card(title, ...children) -> section.card
 * @property {typeof import('../ui/controls.js').button} button         button(label, onClick, {variant, shape, size, title, attrs}) -> button
 * @property {typeof import('../ui/controls.js').buttons} buttons       buttons(...nodes) -> div.buttons
 * @property {typeof import('../ui/controls.js').select} select         select(label, [[value, text]], value, onChange) -> {root, get, set, options, lock}
 *   (the page passes a listed value, or undefined when no run is listed; set(null) clears the pick when a run fails to open)
 * @property {typeof import('../ui/slider.js').slider} slider         slider({label, unit, min, max, step, value, onInput, onChange, limit, scale, readout, format, valuetext}) -> {root, range, num, set, get, span, lock}
 * @property {typeof import('../ui/status.js').note} note               note(lines, { live }) -> {root, set(text, tone)} (live: the page announces it)
 * @property {typeof import('../ui/controls.js').checkbox} checkbox     checkbox(label, checked, onChange) -> {root, get, set, lock}
 */

const NO_RUN = 'No run is loaded';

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
  const loading = document.getElementById('loading'), sys = document.getElementById('sys-status');
  // a failure stays on the page (the status line, persistent); the startup overlay goes at the first one
  const fail = (/** @type {string} */ text) => { loading?.remove(); if (sys) { sys.textContent = text; sys.hidden = false; } };
  const clearFail = () => { if (sys) { sys.textContent = ''; sys.hidden = true; } };
  const reported = (/** @type {Error} */ e) => { fail(e.message); return e; };
  if (!left) throw reported(kitFail('startReplay()', 'element #left is missing from the page', 'add <div id="left"> with a <div class="stack"> inside it'));
  const stack = left.querySelector('.stack');
  if (!stack) throw reported(kitFail('startReplay()', 'element .stack is missing inside #left', 'add <div class="stack"></div> inside <div id="left">'));
  const [right, bottom] = ['right', 'bottom'].map((id) => document.getElementById(id));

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

  let app;
  try {
    app = await bootWith(document.body, null, { coalesce: true, ...bootOptions });
  } catch (e) {
    fail(`boot: ${/** @type {Error} */ (e).message}`);
    throw e;
  }
  const { v, drawn, robot, robotHash = null } = app; // robotHash: the build's (a consumer's own boot may not give it: no comparison)
  let raw = null, listed = true;
  try { raw = await fetchJSON(`${runs}index.json`); } catch (e) { listed = false; fail(`run list: ${/** @type {Error} */ (e).message}`); }
  loading?.remove();
  const shape = listed ? listOf(raw) : { list: [], problem: null };
  const list = /** @type {any[]} */ (shape.list);
  const listNote = listed && Array.isArray(raw) && shape.problem ? shape.problem : ''; // entries skipped: said on each opened run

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
  }, { interp, onError: (/** @type {Error} */ e) => { fail(`playback stopped: ${e.message}`); sync(); } });
  const play = ui.button('Play', () => { if (player.playing()) player.pause(); else player.play(); sync(); }, { variant: 'primary' });
  const sync = () => put(play, player.playing() ? 'Pause' : 'Play');
  const restart = ui.button('Restart', () => { if (player.seek(0)) player.play(); sync(); });
  const time = ui.slider({ label: 't', unit: 's', min: 0, max: 1, step: TIME_STEP, value: 0, onInput: (s) => { player.pause(); player.seek(s); sync(); } });
  const ctx = { ...app, player, ui, orbit: null, open: null, fail };

  ctx.orbit = orbit(v);
  setup(ctx);

  // ---- the transport card ----
  const status = ui.note(0, { live: true }); // the run's milestones (opened, refused, failed) are announced
  // an entry the index marks invalid (write_index could not read it) is listed disabled with its reason, and never read
  const byName = new Map(list.map((r) => [r.name, r]));
  const wanted = new URLSearchParams(location.search).get('run');
  const start = (list.find((r) => r.name === wanted && !r.invalid) ?? list.find((r) => !r.invalid))?.name ?? '';
  // a ?run= that is not playable is said, and the first playable run shown instead
  const asked = byName.get(wanted ?? '');
  let notice = wanted && start && wanted !== start
    ? (asked ? `run ${wanted} cannot be replayed (${asked.invalid}); showing ${start}` : `run ${wanted} is not listed; showing ${start}`) : '';
  const pick = ui.select('run', list.map((r) => [r.name, r.label]), start || undefined, (name) => open(String(name)));
  for (const o of pick.root.querySelectorAll('option')) {
    const r = byName.get(o.value);
    if (r?.invalid) { o.disabled = true; o.title = `not a run file: ${r.invalid}`; }
  }
  const menu = ui.select('speed', speeds.map((k) => [k, `${k}×`]), String(speed), (k) => player.speed(/** @type {number} */ (k)));
  stack.append(ui.card('Recorded run', pick.root, ui.buttons(play, restart), time.root, menu.root, ...controls(ctx), status.root));
  centerBetweenDocks(v, left, right, bottom);
  // the transport: nothing to play, seek or pace until a run is accepted
  const lockTransport = (/** @type {string | false} */ why) => { lockNode(play, why); lockNode(restart, why); time.lock(why); menu.lock(why); };
  lockTransport(NO_RUN);
  ready(ctx);

  // no run is loaded: the player holds none, the pick shows none (so picking the same run again is a change), the transport is locked
  const drop = () => {
    try { player.unload(); } catch (e) { fail(`unloading the run failed: ${/** @type {Error} */ (e).message}`); } // reported; the rest still follows
    run = null; shown = ''; pick.set(null); lockTransport(NO_RUN); sync();
  };

  // a refusal or a failure says its reason; the ?run= notice (the first run only) stays in front of it
  const bad = (/** @type {string} */ text) => status.set(notice ? `${notice} · ${text}` : text, 'bad');

  async function open(/** @type {string} */ name) {
    if (!name) return;
    const mine = ++latest;
    status.set('loading…');
    let got;
    try {
      got = await read(name);
    } catch (e) {
      if (mine !== latest) return; // a later pick has the say
      fail(`${name}: ${/** @type {Error} */ (e).message}`);
      bad(`${name} did not load`);
      if (run) pick.set(shown); else drop(); // the run still playing is shown again
      return;
    }
    if (mine !== latest) return;
    if (got.problem) { // refused, and why: the run still playing keeps playing
      bad(`${name} cannot be replayed: ${got.problem}`);
      if (run) pick.set(shown); else drop();
      return;
    }
    clearFail();
    // one playing rule: a run that plays keeps playing across a switch (the new one plays after it is accepted). A failure at any
    // step puts back what was there: the run, its time and its state
    const prev = { run, name: shown, at: player.now(), wasPlaying: player.playing() };
    let loaded = false, accepted = false;
    try {
      const next = got.run;
      const more = onLoad(next, ctx); // before the run is accepted (see the header); a partial onLoad is put back by the rollback too
      time.span(...spanOf(next));
      run = next;
      shown = name;
      loaded = true;
      player.load(next); // stops the player; the frame it draws is the new run's first
      player.speed(/** @type {number} */ (menu.get()));
      if (prev.wasPlaying) player.play();
      lockTransport(false);
      const warn = runWarning(next, robotHash); // not a refusal: the run plays, the status says it may not match
      const parts = [`${next.t.length} samples`, more, notice, listNote, warn];
      status.set(parts.filter(Boolean).join(' · '), warn || notice || listNote ? 'warn' : '');
      accepted = true;
    } catch (e) {
      run = prev.run;
      shown = prev.name;
      fail(`${name}: ${/** @type {Error} */ (e).message}`);
      bad(`${name} cannot be opened: ${/** @type {Error} */ (e).message}`);
      if (prev.run) {
        // the consumer's state goes back to the run still playing (onLoad ran for the new one: the try is above); a restore that throws is
        // reported, the rest still follows
        try { onLoad(prev.run, ctx); } catch (e2) { fail(`${prev.name}: restoring its state failed: ${/** @type {Error} */ (e2).message}`); }
        try { // a rollback that throws is reported; the pick and the play button are put right in finally, whatever happened
          time.span(...spanOf(prev.run));
          if (loaded) { player.load(prev.run); player.seek(prev.at); if (prev.wasPlaying) player.play(); }
        } catch (e3) {
          fail(`${prev.name}: putting the run back failed: ${/** @type {Error} */ (e3).message}`);
        } finally {
          pick.set(prev.name);
          sync();
        }
      } else {
        drop();
      }
    }
    sync();
    // the address names the run after the commit; a history that refuses it (a SecurityError) keeps the address as it is
    if (accepted) {
      try { history.replaceState(null, '', withRun(location.href, name)); } catch { /* the URL stays */ }
    }
  }
  ctx.open = open;

  if (!listed) {
    status.set('The run list did not load (see above).', 'bad');
  } else if (!Array.isArray(raw)) {
    status.set(shape.problem ?? 'The run list is not an array.', 'bad');
  } else if (!list.length) {
    status.set(shape.problem ?? 'No recorded runs yet.', shape.problem ? 'bad' : ''); // (an empty list is no fault)
  } else if (!start) {
    const why = list.find((r) => r.invalid)?.invalid;
    status.set(`No recorded run can be replayed${why ? `: ${why}` : ''}`, 'bad');
  } else {
    await open(start); // a refused or unread start: the pick shows none, and the status says why
  }
  notice = ''; // the ?run= notice belongs to the first run only
  return ctx;
}
