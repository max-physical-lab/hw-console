// The routines page: two jobs and no machine. (1) Motion generation: a generator and its parameters, compiled by the host (its motion
// space and limit check) into the table a machine plays, saved by name, loaded back into the editor or deleted. (2) Data: the runs the hubs recorded,
// each labelled with its machine: listed, inspected, downloaded, deleted (rundata.js). This page never drives a machine or the simulator: a saved routine is run from
// the control page's Script card (scriptcard.js), which picks it from the same catalogue, and played back from its Recorder. So it takes no lease, has
// no Run or Stop, and reads no power state: the verbs it sends (routines compile, get, save, delete; runs list, delete) are free of both.
// A page of the host like the control page, with its own small start: no 3D model and no desk, so it does not use start.js or loader.js; the
// line, the gate, the in-flight commands and the refusal path are the control page's own modules. This file only joins them.
import { makeLink } from '../link.js';
import { unbindLock } from '../gate/bind.js';
import { createGate, openFacts } from '../gate/gate.js';
import { createPageState } from '../state/pageState.js';
import { inlineNote } from '../notice.js';
import { errorWords, log } from '../plain.js';
import { cmd } from '../proto/cmd.js';
import { inflight } from '../proto/inflight.js';
import { rowOf, setVerbs } from '../verbmsg.js';
import { el } from '../ui.js';
import '../../shell/embed.js'; // inside the app shell: its bar names the view, its theme
import { makeEditor } from './editor.js';
import { makePlan } from './compileloop.js';
import { makeRunData } from './rundata.js';
import { makeShelf } from './shelf.js';

/** Builds the page into document.body and opens its line. draft: the key the editor's form is kept under; runs: this machine records its runs (the
 * Recorded runs card, and the catalogue arrives with it; without, `routines list` is asked); run: where a saved routine is run from.
 * recorded: how this machine's runs are plotted and where they play (rundata.js; by default the base's pose and the Playground).
 * @param {{ draft?: string, runs?: boolean, run?: { href: string, text: string }, recorded?: { poseOf?: import('./rundata.js').PoseOf, play?: import('./rundata.js').PlayPath } }} [o] */
export function startRoutinesPage({ draft, runs = true, run = { href: '/control.html', text: 'Run a routine on the Playground →' }, recorded = {} } = {}) {
  const store = createPageState();
  // the page's gate: the link and the verb rows are its only facts (openFacts: nothing else holds), so a control waits for the
  // line and for whatever its row requires (today the rows it sends require nothing: free of the lease, a pause and a power state)
  const gate = createGate(openFacts(() => ({ up: store.get().link, row: rowOf })));
  // the page's own line (the connection), and each card's, under its buttons: the answer to a press is where the press was
  const note = () => {
    const n = inlineNote(1);
    n.root.classList.add('rsay');
    return n;
  };
  const say = note(), says = { plan: note(), shelf: note(), runs: note() };

  /** @typedef {import('../plain.js').Refusal} Refusal */
  /** @typedef {import('./compileloop.js').RoutinesMessage} RoutinesMessage */
  const app = /** @type {{ link: ReturnType<typeof makeLink> | null, editor: ReturnType<typeof makeEditor> | null, gens: string }} */ ({ link: null, editor: null, gens: '' }); // the line (made below) and the editor (made at the first hello that has generators)
  const send = (/** @type {Parameters<ReturnType<typeof makeLink>['send']>[0]} */ m, /** @type {{ report?: boolean }} */ o) => /** @type {NonNullable<typeof app.link>} */ (app.link).send(m, o);
  const refuse = (/** @type {Refusal} */ r) => cardOf(r.re, r.action).set(r.message, 'bad');
  /** the line of the card a verb's button is on @param {string} [type] @param {string | null} [action] */
  const cardOf = (type, action) => (type === 'runs' ? says.runs : type !== 'routines' ? say : action === 'delete' || action === 'deleted' ? says.shelf : says.plan);

  const plan = makePlan({ send, refused: refuse, changed: () => app.editor?.paint() });
  const shelf = makeShelf({ send, gate, say: says.shelf, load: (r) => app.editor?.load(r) });
  const data = runs ? makeRunData({ send, gate, say: says.runs, ...recorded }) : null;
  const lock = () => gate.changed();
  function listRuns() {
    cmd.run(send, runs ? 'runs' : 'routines', 'list', {}, refuse);
  } // the routines catalogue, told to this page (the runs are read over HTTP: rundata.js)
  store.subscribe((/** @type {{ link: boolean }} */ s) => s.link, lock);

  // the page's refusal path (proto/cmd.js: a command with no handler of its own): the ask it names ends, and the words are said on the page's line
  // (a refusal the host sent, or one this page shaped before sending: both come here)
  /** @param {Refusal} r */
  function refused(r) {
    const ended = inflight.refuse(r.re, r.action, r.ask, String(r.message ?? ''));
    if (ended && r.re === 'routines' && r.action === 'compile')
      plan.refusal(String(r.message ?? '')); // (only the live ask's: an older ask's late refusal must not fail the newer compile)
    cardOf(r.re, r.action).set(String(r.message ?? ''), 'bad');
  }
  cmd.setRefusalSink(refused);

  /** @param {{ verbs?: any, generators?: any[] }} m the hello (the whole message goes to the store) */
  function onHello(m) {
    inflight.clear();
    plan.forget();
    setVerbs(m.verbs);
    store.setLink(true);
    store.setHello(m);
    const ok = rowOf('routines', 'compile') && (m.generators ?? []).length > 0;
    if (ok)
      intro.clear(); else
      intro.set('Routines aren\'t available here', 'warn');
    main.hidden = !ok;
    if (!ok)
      return;
    const key = JSON.stringify(m.generators);
    if (!app.editor || app.gens !== key) { // the first hello, or a host of another build: the forms are that host's schema
      app.gens = key;
      for (const b of app.editor?.root.querySelectorAll('button') ?? [])
        unbindLock(b); // (the old forms' gate subscriptions go with them)
      app.editor = makeEditor({ generators: /** @type {any[]} */ (m.generators), plan, send, gate, say: says.plan, draft });
      editorSlot.replaceChildren(app.editor.root);
    }
    app.editor.ask();
    listRuns(); // the routines come with the list
    data?.refresh();
  }

  const FAILED = Object.freeze({ got: 'Couldn\'t open it', saved: 'Couldn\'t save it', deleted: 'Couldn\'t delete it' });
  /** @param {RoutinesMessage} m */
  function fail(m) {
    log(`routines ${m.action}`, m.error);
    cardOf('routines', m.action).set(/** @type {Readonly<Record<string, string>>} */ (FAILED)[m.action] ?? 'Couldn\'t do that', 'bad');
  }

  /** @param {RoutinesMessage} m */
  function onRoutines(m) {
    plan.message(m);
    if (m.action === 'saved' && m.ok) {
      says.plan.set('Saved', 'ok');
      shelf.choose(m.data.name);
    }
    else if (m.action === 'listed' && m.ok !== false)
      shelf.runs(m.data);
    else if (m.action === 'deleted' && m.ok)
      says.shelf.set('Moved to the trash', 'ok');
    else if (m.ok === false && !['compiled', 'superseded', 'interrupted'].includes(m.action))
      fail(m);
  }

  /** @param {string} text */
  function down(text) {
    plan.forget();
    data?.forget();
    inflight.clear();
    for (const n of Object.values(says))
      n.clear();
    store.setLink(false);
    say.set(text, 'warn');
  }

  app.link = makeLink({
    onOpen: () => say.clear(),
    onHello,
    onFrame: (f) => inflight.frame(f), // (the host's frames confirm the asks in flight: nothing else of them is drawn here)
    onRoutines,
    onRuns: (m) => {
      shelf.runs(m);
      if (m.deleted) {
      says.runs.set('Moved to the trash', 'ok');
      data?.refresh();
    }
    }, // a run deleted on this hub (any page): the data again
    onRecorded: () => data?.refresh(), // a run's files are written: it is data now
    onRefused: refused,
    onError: (e) => {
      log('host', e.message);
      say.set(errorWords(e), e.fatal ? 'bad' : 'warn');
    },
    onDown: down,
    onWarming: (m) => intro.set('Starting'),
  });
  globalThis.addEventListener?.('focus', () => {
    if (store.get().link) {
    listRuns();
    data?.refresh();
  }
  }); // (what another page or another hub saved or recorded meanwhile)

  const intro = inlineNote(1); // before the first hello: the connection's words; after it: why there is nothing to plan, if so
  intro.set('Connecting');
  const editorSlot = el('div');
  const main = el('div', { class: 'rgrid', hidden: '' },
    el('section', { class: 'card rpane' }, el('h2', {}, 'Plan'), editorSlot, says.plan.root),
    el('section', { class: 'card rpane' }, el('h2', {}, 'Routines'), shelf.root),
    ...(data ? [el('section', { class: 'card rpane rwide' }, el('h2', {}, 'Recorded runs'), data.root)] : []));
  document.body.append(
    el('header', { class: 'topbar sys' }, el('h1', {}, 'Routines'), el('a', { class: 'rto muted', href: run.href }, run.text)),
    el('main', { class: 'rpage' }, intro.root, say.root, main));
}
