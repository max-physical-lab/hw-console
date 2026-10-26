// The schema files are the contract the pages read too: ajv (a second implementation) must agree with
// jsonschema on the goldens Python wrote (tests/golden/, from hwc.wire and the toy robots).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';

const read = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
const schema = (kind) => read(`hwc/schema/${kind}.schema.json`);
const ajv = () => new Ajv2020({ allErrors: true, strict: false });
const golden = (name) => read(`tests/golden/${name}`);

test('the three schemas compile', () => {
  for (const kind of ['robot', 'wire', 'run']) assert.equal(typeof ajv().compile(schema(kind)), 'function', kind);
});

test('wire goldens validate', () => {
  const ok = ajv().compile(schema('wire'));
  for (const name of ['wire_hello.json', 'wire_frame.json', 'wire_targets.json']) {
    assert.ok(ok(golden(name)), `${name}: ${JSON.stringify(ok.errors)}`);
  }
});

test('wire: consumer-defined types pass, known types are checked', () => {
  const ok = ajv().compile(schema('wire'));
  for (const msg of [{ type: 'cmd', vx: 1 }, { type: 'reset' }, { type: 'anything', x: [1] }]) assert.ok(ok(msg), JSON.stringify(msg));
  for (const msg of [{ type: 'timescale', k: 0 }, { type: 'mode' }, { type: 'targets', q: 'x' }, { type: 'hello' }]) {
    assert.ok(!ok(msg), JSON.stringify(msg));
  }
});

test('robot goldens validate, and a typo is rejected', () => {
  const ok = ajv().compile(schema('robot'));
  for (const name of ['robot_arm2.json', 'robot_biped_lite.json']) assert.ok(ok(golden(name)), `${name}: ${JSON.stringify(ok.errors)}`);
  const bad = golden('robot_biped_lite.json');
  bad.kin.bodies[1].parent = -2;
  assert.ok(!ok(bad));
  assert.ok(ok.errors.some((e) => e.instancePath === '/kin/bodies/1/parent'));
});

test('the hello joints are the robot joints, in order (what the viewer refuses a mismatch on)', () => {
  const hello = golden('wire_hello.json');
  const robot = golden('robot_biped_lite.json');
  assert.deepEqual(hello.joints, robot.joints.map((j) => j.name));
  assert.equal(hello.q_home.length, robot.joints.length);
});
