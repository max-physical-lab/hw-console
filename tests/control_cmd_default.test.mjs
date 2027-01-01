// The refusal path of every page command (hwc/web/control/proto/cmd.js run). A refusal this page decides (a row this machine does not have, a value its
// bounds refuse) goes to the page's sink (refusals.js: the same route as the host's own refusal) when the call gives no onRefused, so no
// command is refused silently. A call may give its own onRefused. Table-driven over the call sites.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import ts from 'typescript';
import { install } from '../hwc/web/test-dom.mjs';
import { VERB_ROWS, WINDOWS, laneFor } from './toy.mjs';
import { cmd } from '../hwc/web/control/proto/cmd.js';
import { makeRefusals } from '../hwc/web/control/refusals.js';
import { ownerIndex, routeIn } from '../hwc/web/control/window/defineWindow.js';
const route = (re, action, widget) => routeIn(ownerIndex(WINDOWS), re, action, widget); // the page's routing (refusals.js, over WINDOWS)
import { setVerbs } from '../hwc/web/control/verbmsg.js';

install();
const { scriptCard } = await import('../hwc/web/control/scriptcard.js');
const CONTROL = fileURLToPath(new URL('../hwc/web/control/', import.meta.url));
const without = (type, action = null) => VERB_ROWS.filter((r) => !(r.type === type && (r.action ?? null) === action));

test('a refusal with no onRefused goes to the page sink in the host\'s shape: nothing is sent, and the route is the card\'s', () => {
  setVerbs(without('stopScript'));
  const got = [], sent = [];
  cmd.setRefusalSink((r) => got.push(r));
  assert.equal(cmd.run((m) => sent.push(m), 'stopScript'), false);
  assert.equal(sent.length, 0);
  assert.equal(got.length, 1);
  assert.deepEqual(Object.keys(got[0]).sort(), ['code', 'message', 're']); // no widget: the row is missing
  assert.equal(got[0].re, 'stopScript');
  assert.equal(route(got[0].re, got[0].action, got[0].widget), 'target');
  cmd.setRefusalSink(null);
});

test('with no sink and no onRefused a refused command throws: the page never drops one silently', () => {
  setVerbs(without('stopScript'));
  cmd.setRefusalSink(null);
  assert.throws(() => cmd.run(() => assert.fail('must not send'), 'stopScript'), RangeError);
});

test('a call\'s own onRefused takes the refusal instead of the page sink', () => {
  setVerbs(without('stopScript'));
  const own = [], page = [];
  cmd.setRefusalSink((r) => page.push(r));
  cmd.run(() => assert.fail('must not send'), 'stopScript', null, {}, (r) => own.push(r));
  assert.equal(own.length, 1);
  assert.equal(page.length, 0);
  cmd.setRefusalSink(null);
});

// The call sites of cmd.run with no onRefused of their own (Phase 1 review): the command each sends, and the place its
// refusal shows on (refusals.js route; null is the page fallback). A machine without the row refuses it: the refusal must reach that place.
const SITES = [
  ['lease.js', 'claim', null, { who: 'x' }, 'console'],
  ['scriptcard.js (Run)', 'script', null, { name: 'routine', routine: 'sway' }, 'target'],
  ['scriptcard.js (Stop)', 'stopScript', null, {}, 'target'],
  ['scriptcard.js (loop)', 'script', null, { name: 'routine', routine: 'sway' }, 'target'],
  ['sync.js (ranges)', 'ranges', null, { pose: [0, 0], box: null }, 'target'],
  ['the page (stream)', 'stream', null, { target: [0, 0] }, 'target'],
  ['power.js', 'power', 'enable', {}, 'power'],
  ['the calibration panel (×)', 'calrun', 'dismiss', {}, 'power'],
  ['the calibration panel (Calibrate)', 'calrun', 'recalibrate', {}, 'power'],
];

for (const [site, type, action, values, place] of SITES) {
  test(`${site}: a machine without the row shows the refusal on its route (${place ?? 'the page fallback'})`, () => {
    setVerbs(without(type, action));
    const got = [];
    cmd.setRefusalSink((r) => got.push(r));
    assert.equal(cmd.run(() => assert.fail('must not send'), type, action, values), false);
    assert.equal(got.length, 1);
    assert.equal(got[0].re, type);
    assert.equal(got[0].action ?? null, action);
    assert.equal(route(got[0].re, got[0].action, got[0].widget), place);
    cmd.setRefusalSink(null);
    setVerbs(VERB_ROWS);
  });
}

test('the Script card\'s Stop, end to end: the host-less refusal lands in the card (refusals.js → scriptCard.failed)', () => {
  setVerbs(without('stopScript'));
  const alerts = [];
  const card = scriptCard(() => assert.fail('must not send'), undefined, laneFor());
  // the target window owns Stop (the window registry): its refused hands a script command to the Script part (the page)
  makeRefusals({ registry: WINDOWS, windows: new Map([['target', { refused: (t, a) => card.failed(t, a) }]]), fallback: (t) => alerts.push(t), mode: () => 'stream' });
  // (makeRefusals installs the page sink: no setRefusalSink here)
  const stop = card.root.querySelectorAll('button').find((b) => b.textContent === 'Stop');
  stop.dispatchEvent(new Event('click'));
  assert.match(card.root.textContent, /Not available/); // the page's words for a control this machine does not have (plain.js, not_on_kind)
  assert.deepEqual(alerts, []); // the Script card shows it: not the page fallback
  cmd.setRefusalSink(null);
  setVerbs(VERB_ROWS);
});

// Static: no cmd.run call hides its refusal. A fifth argument that is an empty function is the silent form this guard forbids.
function silentRuns(src) {
  const hits = [];
  const ast = ts.createSourceFile('m.js', src, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  (function visit(node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.expression.getText() === 'cmd'
      && node.expression.name.text === 'run' && node.arguments.length >= 5) {
      const f = node.arguments[4];
      if ((ts.isArrowFunction(f) || ts.isFunctionExpression(f)) && ts.isBlock(f.body) && f.body.statements.length === 0)
        hits.push(ast.getLineAndCharacterOfPosition(f.getStart()).line + 1);
    }
    ts.forEachChild(node, visit);
  })(ast);
  return hits;
}
function modules(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? modules(p) : p.endsWith('.js') ? [p] : [];
  }).sort();
}

test('the guard reads an empty-function refusal as silent, and not an explicit sink', () => {
  assert.deepEqual(silentRuns('cmd.run(s, \'cal\', \'x\', {}, () => {});'), [1]);
  assert.deepEqual(silentRuns('cmd.run(s, \'cal\', \'x\', {}, (r) => say(r.message));'), []);
  assert.deepEqual(silentRuns('cmd.run(s, \'cal\', \'x\');'), []); // no fifth argument: the page sink
});

test('no cmd.run under hwc/web/control hides a refusal with an empty function', () => {
  assert.deepEqual(modules(CONTROL).flatMap((p) => silentRuns(readFileSync(p, 'utf8')).map((l) => `${relative(CONTROL, p)}:${l}`)), []);
});
