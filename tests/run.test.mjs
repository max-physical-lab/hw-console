// The page's check of a run file (hwc/web/replay/run.js) agrees with the schema (ajv) and with hwc/run.py on the golden, and
// refuses what cannot be drawn with a message in the kit's format: runProblem: "<field>" …, got <value>; fix: …
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import { runProblem, runWarning } from '../hwc/web/replay/run.js';

const read = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
const run = () => read('tests/golden/run_biped_lite.json');
const robot = () => read('tests/golden/robot_biped_lite.json');
const ok = new Ajv2020({ allErrors: true, strict: false }).compile(read('hwc/schema/run.schema.json'));

test('the golden run validates (ajv) and the page accepts it for the biped', () => {
  assert.ok(ok(run()), JSON.stringify(ok.errors));
  assert.equal(runProblem(run(), robot()), null);
});

test('an old-format file (joints, pose, no schema) is refused with a fix, a named producer when told', () => {
  const old = /** @type {any} */ ({ name: 'golf-flick', t: [0, 0.005], pose: [[0]], joints: [[[0]]] }); // (ajv's ok() narrows a checked value)
  assert.ok(!ok(old));
  const why = runProblem(old, robot(), { rerecord: 'uv run python -m host.record' });
  assert.match(why, /^runProblem: "schema" must be "hwc\.run\/1", got nothing \(it has joints, pose: recorded before hwc\.run\/1\); fix: /);
  assert.match(why, /; fix: record the run again: uv run python -m host\.record$/);
  assert.match(runProblem({ ...old, schema: 'hwc.run/0' }, robot()), /"schema" must be "hwc\.run\/1", got "hwc\.run\/0"/);
});

test('what cannot be drawn is refused naming the field, in the kit format (runProblem: "<field>" …, got <value>; fix: …)', () => {
  const bad = (/** @type {(r: any) => void} */ mutate) => { const r = run(); mutate(r); return runProblem(r, robot()); };
  assert.match(bad((r) => { r.robot = 'other'; }), /^runProblem: "robot" must be "[^"]+", got "other"; fix: /);
  assert.match(bad((r) => { r.scene = 'garden'; }), /^runProblem: "scene" must be one of .*, got "garden"; fix: /);
  assert.match(bad((r) => { r.t[2] = r.t[1]; }), /^runProblem: "t\[2\]" must be finite and strictly above "t\[1\]", got [0-9.e-]+; fix: /);
  assert.match(bad((r) => { r.q[1].pop(); }), /^runProblem: "q\[1\]" must be 4 finite numbers, got \[/);
  assert.match(bad((r) => { r.extra.contacts.pop(); }), /^runProblem: "extra\.contacts" must have one entry per frame \(4 for "t"\), got 3 entries; fix: /);
  assert.match(bad((r) => { delete r.base; }), /^runProblem: "base" must have one entry per frame: the robot has a free base, got nothing; fix: /);
  assert.match(bad((r) => { delete r.base[2].quat; }), /^runProblem: "base\[2\]" must have p and quat as finite numbers, got \{/);
  assert.equal(bad((r) => { r.t = r.t.map((x) => x - r.t.at(-1)); }), null, 'a run whose last frame is at 0 s is playable (hwc/run.py accepts it)');
  assert.equal(bad((r) => { r.t = [0]; r.q = [r.q[0]]; if (r.base) r.base = [r.base[0]]; for (const k of Object.keys(r.extra ?? {})) r.extra[k] = [r.extra[k][0]]; }), null, 'a single sample at t = [0] is playable');
  const fixed = robot();
  fixed.kin.base.kind = 'fixed';
  assert.match(runProblem(run(), fixed), /^runProblem: "base" must be omitted: the robot has a fixed base, got \[/);
});

test('a non-object run and a missing list are refused in the same format', () => {
  assert.match(/** @type {string} */ (runProblem(/** @type {any} */ ([]), robot())), /^runProblem: the run is a JSON object, got \[\]; fix: /);
  assert.match(/** @type {string} */ (runProblem({ ...run(), t: 'soon' }, robot())), /^runProblem: "t" must be a non-empty array, one entry per frame, got "soon"; fix: /);
});

test('a run recorded on another build of the robot plays, with a warning (strings compared; nothing to compare, nothing said)', () => {
  const r = run();
  assert.equal(runProblem({ ...r, robot_hash: 'f'.repeat(64) }, robot()), null); // not a refusal
  assert.equal(runWarning(r, r.robot_hash), null);
  assert.match(runWarning(r, 'f'.repeat(64)), /^recorded against a different robot build \(run 509bf46f, loaded ffffffff\)/);
  assert.equal(runWarning(r, null), null); // the build gave no hash (a v1 rig)
  assert.equal(runWarning({ ...r, robot_hash: undefined }, r.robot_hash), null);
});
