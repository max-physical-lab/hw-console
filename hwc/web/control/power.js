// The Machine window (id `power`; pinned: the page's one E-stop, never off the desk): what the machine is doing, what is wrong with it and the
// commands that change that. Top to bottom: its state in one word, one line of progress (or how far it is from its target), a cell per
// actuator, the alarm, the commands, then what a press was refused. Which commands may run is the host's (frame.power_can,
// host/safety/powerrules.py; the gate); the page decides none of it.
// - E-stop is never disabled (DV8). With the line down it is refused here and nothing is queued; an unanswered one stays said (stopcue.js).
// - Release and Motor off let the machine go, so they take two presses within ARM_MS.
// - `frame` is always the live machine's; `update` is the frame on show, which is a recording's while one plays.
import { offerStop, report } from '../shell/embed.js';
import { policy } from './policy.js';
import { words } from './hostwords.js';
import { setVar } from './style.js';
import { ARM_MS, arming, busyAnnounce, button, el, lockNode, put, retitle, tag } from './ui.js';
import { notice, progress, reasonLine, stateWord } from './notice.js';
import { has } from './verbmsg.js';
import { sayWhy } from '../ui/why.js';
import { cmd } from './proto/cmd.js';
import { WHY, openGate } from './gate/gate.js';
import { bindLock, relock } from './gate/bind.js';
import { endWord, inflight } from './proto/inflight.js';
import { stopCues } from './stopcue.js';
import { BOOTING, CLEARING, ENABLING, ON } from './gate/powerstate.js';
import { stillOn } from './power/view.js';
// The motor supply's switch on the Machine window (`power motor on|off`), shown while the host says how it stands (frame.host.power.motor).
// Off cuts a holding machine's supply, so it takes two presses, as Release does.
const MOTOR_KEY = 'power.motor';
const MOTOR_TITLE = { off: 'Give the motors power' }; // the on title is the machine's (its supply drops what it holds), given by the card

/** act: the card's command sender; twice, live: its two-press arming; busy: its busy label; titles: {on} the machine's on-title. */
/** @param {{ act: (action: string, extra?: Record<string, unknown>) => void, twice: (what: string, go: () => void) => void, live: (what: string) => boolean,
 *  busy: (node: HTMLElement, key: string, busyText: string, label: string, name: string) => void, titles?: { on?: string } }} o */
function makeMotor({ act, twice, live, busy, titles = /** @type {{ on?: string }} */ ({}) }) {
  let at = /** @type {string | null | undefined} */ (null);
  const press = () => (at === 'off' ? act('motor', { state: 'on' }) : twice('motor', () => act('motor', { state: 'off' })));
  const node = tag(button('Motor on', () => {
    if (!inflight.asking(MOTOR_KEY))
      press();
  }), 'power.motor', 'power.motor');
  node.hidden = true;
  return {
    node,
    /** p: host.power or null; has: the host has the verb; why: what holds it (null: none) */
    paint(/** @type {{ motor?: string } | null} */ p, /** @type {boolean} */ has, /** @type {string | null} */ why) {
      at = p?.motor;
      node.hidden = !has || (at !== 'on' && at !== 'off');
      if (node.hidden)
        return;
      lockNode(node, why || null);
      node.classList.toggle('primary', at === 'off' && !why);
      retitle(node, at === 'on' ? titles.on ?? 'Cut the motors\' power' : MOTOR_TITLE[/** @type {'off'} */ (at)]);
      busy(node, MOTOR_KEY, 'Switching…', at === 'off' ? 'Motor on' : live('motor') ? 'Sure?' : 'Motor off', 'Motor');
    },
  };
}

/** The machine's calibration panel (its own module, given by the page): buttons and the frame readers the card calls. The
 *  default is no panel: hidden buttons, nothing calibrating, no trouble - a machine with no calibration to offer. */
const NO_RECOVERY = {
  calibrateButton: () => ({ start: el('span', { hidden: '' }), stop: el('span', { hidden: '' }), show() {}, paint() {} }),
  dismissButton: () => el('span', { hidden: '' }),
  restartButton: () => ({ node: el('span', { hidden: '' }), show() {} }),
  calibrating: () => false, trouble: () => null, failureOf: () => null, offered: () => false, slidOf: () => [], stepOf: () => null, lost: () => [],
};

export { ARM_MS };
/** @typedef {{ state: string, drives: string[], fault?: unknown, motor?: string }} Power frame.host.power */
/** @typedef {{ host: { power?: Power | null, recalibrate?: { result?: { ok?: boolean } } }, power_can?: Record<string, string | null> | null }} Frame */
/** @typedef {{ status: { text: string, tone: string }, progress: { f: number, label: string } | null, dist: number | null, deg: number | null }} Seen */
const NOT_NOW = 'Not possible now';
const NO_FRAME = 'Waiting for the machine';
const CONFIRM = 'Sure?';
// CHECKING (the line while the drives come on) is the machine's words, given by the page (options.checking)
const NO_ANSWER = 'No answer';
const DRIVE = Object.freeze({ on: 'on', off: 'off', tripped: 'safety stop', clearing: 'clearing' });
// why Enable waits, when another line of the window says it already: the state's word, or Clear standing in Enable's place
const SAID = Object.freeze(['no_report', 'already_on', 'state_not_allowed', 'link_down', 'host_dead', 'tripped']);
const PASSING = Object.freeze([BOOTING, ENABLING, CLEARING]); // the state's word is the whole story: it ends by itself

const driveWord = (/** @type {string} */ drive, /** @type {number} */ i, /** @type {number[]} */ lost) => (lost.includes(i) ? 'position lost' : DRIVE[/** @type {keyof typeof DRIVE} */ (drive)] ?? 'not responding');

/** `actuators`: their names in the host's order (`drives`); `offTarget(seen)`: the line saying how far the machine is from its target, ''
 *  when it is there (seen: what update() got).
 *  @param {any} desk @param {(m: object) => any} send @param {{ clock?: () => number, later?: (fn: () => void, ms: number) => any,
 *  gate?: import('./gate/gate.js').Gate, recovery?: any, checking?: string, titles?: { enable?: string, release?: string, motorOn?: string },
 *  actuators?: string[], offTarget?: (seen: any) => string }} [o] */
export function powerCard(desk, send, { clock = () => performance.now(), later = policy.after, gate = openGate(), recovery = NO_RECOVERY,
  checking = 'Checking…', titles = {}, actuators = [], offTarget = () => '' } = {}) {
  const name = (/** @type {number} */ i) => actuators[i] ?? String(i);
  const { calibrateButton, calibrating, dismissButton, failureOf, offered, restartButton, slidOf, stepOf, trouble, lost } = recovery;
  const word = el('span', { class: 'pword', 'data-c': 'also' }, '–');
  const dots = el('span', { class: 'actdots', 'data-only': 's', 'data-c': 'also' });
  const bar = progress(), off = el('span', { class: 'off' }, '');
  const line = el('div', { class: 'machine-line' }, off, bar.root, dots);
  const cells = el('div', { class: 'cells acts', 'data-min': 'm' });
  const alarm = notice({ level: 'assertive', className: 'note bad machine-alarm' });
  const failure = notice({ level: 'assertive', className: 'note bad' });
  const lockLine = reasonLine();
  const stopCue = notice({ level: 'assertive', className: 'note warn' });
  const said = notice({ level: 'assertive', className: 'note bad' });
  let stuck = false;

  const say = (/** @type {string} */ text, { sticky = false, tone = 'bad' } = {}) => {
    stuck = sticky && text !== '';
    said.root.className = `note ${tone}`;
    if (text === '')
      said.clear();
    else
      said.show(text, { sticky, ms: policy.notice.alarm, level: tone === 'bad' ? 'assertive' : 'polite', onEnd: () => {
        stuck = false;
      } });
  };
  const showCues = (/** @type {string[]} */ texts) => {
    if (texts.length)
      stopCue.show(texts.join(' · '), { sticky: true });
    else
      stopCue.clear();
  };
  stopCues.on(showCues);
  showCues(stopCues.list());

  const refuse = (/** @type {{ message: string }} */ r) => say(r.message);
  const act = (/** @type {string} */ action, extra = {}) => {
    say('');
    cmd.run(send, 'power', action, extra, refuse);
  };
  const arm = arming(clock);
  const live = (/** @type {string} */ what) => arm.live(what);
  const twice = (/** @type {string} */ what, /** @type {() => void} */ go) => {
    const done = arm.press(what);
    if (done)
      go();
    paint();
    if (!done)
      later(paint, policy.notice.arm);
  };
  const busyOr = (/** @type {HTMLElement} */ node, /** @type {string} */ key, /** @type {string} */ busyText, /** @type {string} */ label, /** @type {string} */ name) => {
    if (inflight.asking(key))
      busyAnnounce(node, busyText, name);
    else {
      busyAnnounce(node, null, name, endWord(key));
      node.textContent = label;
    }
  };

  const enable = tag(button('Enable', () => act('enable'), { title: titles.enable ?? 'Hold here with the motors on' }), 'power.enable', 'power.enable');
  const clear = tag(button('Clear', () => act('clear'), { title: 'Clear the safety stop' }), 'power.clear', 'power.clear');
  const release = tag(button('Release', () => {
    if (!inflight.asking('power.release'))
      twice('release', () => act('release'));
  }, { title: titles.release ?? 'Let go' }), 'power.release', 'power.release');
  const stop = tag(button('E-stop', () => act('stop'), { variant: 'danger', title: 'Stop now and hold', attrs: { 'data-stop': '' } }), 'power.stop', 'power.stop');
  const park = tag(button('Park', () => {
    say('');
    cmd.run(send, 'park', null, {}, refuse);
  }, { title: 'Go to the rest pose, then let go' }), 'park', 'power.park'); // locked below, once the card's facts are declared
  const calibrate = calibrateButton({ send, gate, refuse });
  const dismiss = dismissButton({ send, gate, refuse });
  const restart = restartButton({ send, gate, refuse });
  const motor = makeMotor({ act, twice, live, busy: busyOr, titles: { on: titles.motorOn } });

  const w = desk.add({ id: 'power', kind: 'card', title: 'Machine', sizes: ['s', 'm'], widths: { s: 248, m: 284 }, pinned: true,
    head: [word], body: [line, cells, el('div', { class: 'machine-warn' }, alarm.root, dismiss), failure.root,
      el('div', { class: 'cells three' }, enable, clear, release, stop, park, calibrate.start, calibrate.stop, restart.node, motor.node),
      lockLine.root, stopCue.root, said.root] });
  w.root.classList.add('machine');
  offerStop(() => stop.click()); // the app shell's Stop is this one

  let last = '', why = /** @type {string | null} */ (null), held = /** @type {string | null} */ (null), p0 = /** @type {Power | null} */ (null), can = /** @type {Record<string, string | null> | null} */ (null), switches = false;
  let seen = /** @type {Seen} */ ({ status: { text: '–', tone: '' }, progress: null, dist: null, deg: null });
  let movedAt = -Infinity; // the last frame that refused a release because an actuator moved
  let step = /** @type {string | null} */ (null), wasRunning = false, fix = false, warned = false; // warned: the × is the next press, not Enable
  let alarmText = '';

  const no = (/** @type {string} */ action) => (can ? can[action] : 'no_report'); // null: may
  const noRelease = () => no('release') ?? (clock() - movedAt < policy.release.rest ? 'moving' : null);
  const sayNo = (/** @type {string | null} */ code) => (code == null ? null : code === 'no_report' ? NO_FRAME : words.power[code] ?? NOT_NOW);
  // Park is a move: it waits for a machine a frame says is on (no line, no motors and no report all hold it, gate or not)
  const parkWait = () => (p0?.state === ON ? null : sayNo(no('enable')) || WHY.off); // (|| : a host word may be empty)
  bindLock(park, gate, 'park', parkWait);

  function paintLine() {
    const p = seen.progress;
    if (step)
      bar.show({ value: p ? Math.min(1, Math.max(0, p.f)) : null, text: step });
    else
      bar.show(p ? { value: Math.min(1, Math.max(0, p.f)), text: p.label } : null);
    put(off, step || p ? '' : offTarget(seen));
  }
  function show(/** @type {Seen} */ s) {
    seen = s;
    stateWord(word, s.status.text);
    report({ state: s.status.text, tone: s.status.tone });
    word.className = `pword ${s.status.tone}`;
    paintLine();
  }
  function showDrives(/** @type {string[]} */ drives, /** @type {number[]} */ lost) {
    const cls = (/** @type {string} */ d, /** @type {number} */ i) => (lost.includes(i) ? `${d} lost` : d);
    setVar(cells, '--acts', drives.length);
    if (cells.children.length !== drives.length) // (kept across frames: a tap on a node replaced under the finger is lost)
      cells.replaceChildren(...drives.map((_, i) => {
        const cell = el('span', { onclick: () => sayWhy(`${name(i)} ${cell.title}`) }, name(i));
        return cell;
      }));
    drives.forEach((d, i) => {
      const cell = /** @type {HTMLElement} */ (cells.children[i]);
      cell.className = `actcell ${cls(d, i)}`;
      cell.title = driveWord(d, i, lost); // touch has no hover: a tap says it (onclick)
    });
    dots.replaceChildren(...drives.map((d, i) => el('i', { class: cls(d, i), title: `${name(i)} ${driveWord(d, i, lost)}` })));
  }
  // the one visible reason a command waits (a locked button's own is its title, which touch and most eyes never meet): what holds every
  // command, else what holds Enable, unless the alarm above already names the way out or the state's word says it (offline)
  function whyLocked() {
    if (held === WHY.down)
      return null;
    const code = no('enable');
    if (!held && !fix && !why && p0?.state === ENABLING)
      return checking;
    if (held || fix || why || code === null || SAID.includes(code) || PASSING.includes(/** @type {string} */ (p0?.state)))
      return held;
    const text = sayNo(code);
    return text === alarmText ? null : text;
  }
  function paint() {
    lockLine.set(whyLocked());
    const clearing = !!can && can.clear === null;
    enable.hidden = clearing;
    clear.hidden = !clearing;
    const enBlock = no('enable') !== null || !!why;
    lockNode(enable, enBlock ? why || sayNo(no('enable')) || NOT_NOW : null);
    enable.classList.toggle('primary', !enBlock && !fix && !warned);
    busyOr(enable, 'power.enable', 'Enabling…', stillOn(p0) ? 'Resume' : 'Enable', 'Enable');
    lockNode(clear, why || null);
    const relNo = noRelease();
    lockNode(release, relNo !== null || held ? held || sayNo(relNo) || NOT_NOW : null);
    busyOr(release, 'power.release', 'Releasing…', live('release') ? CONFIRM : 'Release', 'Release');
    relock(park);
    busyOr(park, 'park', 'Parking…', 'Park', 'Park');
    calibrate.paint();
    motor.paint(p0, switches, held);
  }
  // a standing line: written only when its words change, so it is announced once
  const stand = (/** @type {ReturnType<typeof notice>} */ line_, /** @type {string} */ text) => {
    if (line_.root.textContent !== text)
      line_.show(text, { sticky: true });
  };
  // what is wrong and how the calibration goes, from the live frame
  function showTrouble(/** @type {Frame} */ f) {
    const running = calibrating(f), wrong = running ? null : trouble(f), failed = running ? null : failureOf(f);
    step = stepOf(f);
    fix = wrong !== null && wrong.fix;
    alarmText = wrong === null ? '' : wrong.text;
    stand(alarm, alarmText);
    warned = wrong?.dismiss === true;
    dismiss.hidden = !warned;
    stand(failure, fix && failed ? failed : '');
    if (wasRunning && !running && !fix)
      sayEnd(f, failed);
    wasRunning = running;
    calibrate.show({ running, failed: fix && failed !== null, primary: fix, here: offered(f) });
    restart.show(fix && !offered(f));
  }
  function sayEnd(/** @type {Frame} */ f, /** @type {string | null | undefined} */ failed) {
    if (failed)
      say(failed);
    else if (f.host.recalibrate?.result?.ok)
      say(['Calibrated', ...slidOf(f)].join('. '), { tone: 'ok', sticky: slidOf(f).length > 0 });
  }

  inflight.on((key, entry) => {
    if (!key.startsWith('power.') && key !== 'park' && key !== 'calrun.recalibrate')
      return;
    paint();
    if (entry?.state === 'timeout' && key !== 'power.stop') // (a Stop's silence is its cue's)
      say(NO_ANSWER);
  });

  return {
    root: w.root,
    /** w_: what holds Enable and Clear; held_: what holds Release and the motor switch (a calibration does not: they end it) */
    gate(/** @type {string | null | undefined} */ w_, /** @type {string | null} */ held_ = null) {
      why = w_ ?? null;
      held = held_;
      paint();
    },
    hello() {
      switches = !!has('power', 'motor');
      park.hidden = !has('park'); // (a machine that never lets go by itself has no such verb)
      paint();
    },
    /** the last session's machine goes: nothing is shown until a frame says it (#245) */
    forget() {
      last = '';
      p0 = can = null;
      movedAt = -Infinity;
      step = null;
      fix = wasRunning = warned = false;
      say('');
      alarm.clear();
      dismiss.hidden = true;
      restart.show(false);
      failure.clear();
      showDrives([], []);
      show({ status: { text: '–', tone: '' }, progress: null, dist: null, deg: null });
      calibrate.show({ running: false, failed: false, primary: false });
      paint();
    },
    /** a live frame: the drives, what may run, the trouble */
    frame(/** @type {Frame} */ f) {
      const p = f.host.power ?? null;
      p0 = p;
      can = f.power_can ?? null;
      if (no('release') === 'moving')
        movedAt = clock();
      const key = p ? `${p.state}|${p.drives.join()}|${p.fault}|${p.motor}|${JSON.stringify(can)}` : '';
      if (key !== last && !stuck && last !== '')
        say(''); // the state moved on: why it would not take a command is old news
      last = key;
      showTrouble(f);
      showDrives(p?.drives ?? [], lost(f));
      paint();
    },
    /** the frame on show: {status: {text, tone}, progress: {f, label} | null, dist mm | null, deg} */
    update: show,
    /** no frame to show: a new run or mode, or the line down */
    reset(text = '–') {
      show({ status: { text, tone: '' }, progress: null, dist: null, deg: null });
    },
    alert: (/** @type {string} */ text, sticky = false) => say(text, { sticky }),
    sticky: () => stuck,
    status: { set: (/** @type {string | null | undefined} */ t) => say(t ?? ''), clear: () => say('') },
    failed: (/** @type {string} */ msg) => say(msg),
  };
}
