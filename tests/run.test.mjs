// The page's check of a run file (hwc/web/replay/run.js) agrees with the schema (ajv) and with hwc/run.py on the golden, and
// refuses what cannot be drawn with a sentence that names the field.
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
  assert.match(why, /"schema" is missing \(it has joints, pose: recorded before hwc\.run\/1\)/);
  assert.match(why, /Record the run again: uv run python -m host\.record$/);
  assert.match(runProblem({ ...old, schema: 'hwc.run/0' }, robot()), /"schema" is "hwc\.run\/0"/);
});

test('what cannot be drawn is refused naming the field', () => {
  const bad = (mutate) => { const r = run(); mutate(r); return runProblem(r, robot()); };
  assert.match(bad((r) => { r.robot = 'other'; }), /"robot" is "other"/);
  assert.match(bad((r) => { r.scene = 'garden'; }), /"scene" "garden"/);
  assert.match(bad((r) => { r.t[2] = r.t[1]; }), /"t" must be finite and strictly increasing/);
  assert.match(bad((r) => { r.q[1].pop(); }), /"q\[1\]" is not 4 finite numbers/);
  assert.match(bad((r) => { r.extra.contacts.pop(); }), /"extra\.contacts" has 3 entries, "t" has 4/);
  assert.match(bad((r) => { delete r.base; }), /"base" is missing: the robot has a free base/);
  assert.match(bad((r) => { delete r.base[2].quat; }), /"base\[2\]" needs p and quat/);
  assert.equal(bad((r) => { r.t = r.t.map((x) => x - r.t.at(-1)); }), null, "a run whose last frame is at 0 s is playable (hwc/run.py accepts it)");
  assert.equal(bad((r) => { r.t = [0]; r.q = [r.q[0]]; if (r.base) r.base = [r.base[0]]; for (const k of Object.keys(r.extra ?? {})) r.extra[k] = [r.extra[k][0]]; }), null, "a single sample at t = [0] is playable");
  const fixed = robot();
  fixed.kin.base.kind = 'fixed';
  assert.match(runProblem(run(), fixed), /"base" must be omitted/);
});

test('a run recorded on another build of the robot plays, with a warning (strings compared; nothing to compare, nothing said)', () => {
  const r = run();
  assert.equal(runProblem({ ...r, robot_hash: 'f'.repeat(64) }, robot()), null); // not a refusal
  assert.equal(runWarning(r, r.robot_hash), null);
  assert.match(runWarning(r, 'f'.repeat(64)), /^recorded against a different robot build \(run 509bf46f, loaded ffffffff\)/);
  assert.equal(runWarning(r, null), null); // the build gave no hash (a v1 rig)
  assert.equal(runWarning({ ...r, robot_hash: undefined }, r.robot_hash), null);
});
