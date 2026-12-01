// Is this run file playable on this robot? The page's twin of hwc/run.py `check` (the Python side also checks robot_hash:
// the page does not hash robot.json, a secure-context-only call and a canonical form it would have to reproduce digit
// for digit; it checks id, scene, widths and base kind, which is what drawing needs; a different robot_hash is runWarning's,
// compared as strings with the hash the build wrote into provenance.json). -> null, or one message in the kit's format:
// runProblem: "<field>" …, got <value>; fix: … (errors.js).
import { describe, fail } from '../ui/errors.js';

const SCHEMA = 'hwc.run/1';
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const bad = (/** @type {string} */ what, /** @type {string} */ fix) => fail('runProblem', what, fix).message;

/** @param {any} run @param {any} robot @param {{ rerecord?: string | null }} [o] */
export function runProblem(run, robot, { rerecord = null } = {}) {
  if (!run || typeof run !== 'object' || Array.isArray(run)) {
    return bad(`the run is a JSON object, got ${describe(run)}`, 'record it with hwc.run/1 (hwc/run.py), a JSON object');
  }
  if (run.schema !== SCHEMA) {
    const old = ['joints', 'pose', 'setpoint'].filter((k) => k in run);
    const got = run.schema === undefined ? 'nothing' : describe(run.schema);
    return bad(`"schema" must be "${SCHEMA}", got ${got}${old.length ? ` (it has ${old.join(', ')}: recorded before ${SCHEMA})` : ''}`,
      `record the run again${rerecord ? `: ${rerecord}` : ' with the producer'}`);
  }
  const { t, q } = run, n = t?.length;
  if (!Array.isArray(t) || !n || !Array.isArray(q)) {
    const field = !Array.isArray(t) || !n ? 't' : 'q';
    return bad(`"${field}" must be a non-empty array, one entry per frame, got ${describe(field === 't' ? t : q)}`,
      't: [0, 0.005, …] (seconds, ascending) and q: [[…], …] (one row per frame)');
  }
  const k = t.findIndex((x, i) => !isNum(x) || (i && x <= t[i - 1]));
  if (k >= 0) {
    return isNum(t[k])
      ? bad(`"t[${k}]" must be finite and strictly above "t[${k - 1}]", got ${t[k]}`, 'times in seconds, strictly increasing, e.g. t: [0, 0.005, 0.01]')
      : bad(`"t[${k}]" must be a finite number, got ${describe(t[k])}`, 'times in seconds, e.g. t: [0, 0.005, 0.01]');
  }
  const arrays = { q, ...(run.base ? { base: run.base } : {}), ...Object.fromEntries(Object.entries(run.extra ?? {}).map(([key, v]) => [`extra.${key}`, v])) };
  for (const [key, rows] of Object.entries(arrays)) {
    if (!Array.isArray(rows) || rows.length !== n) {
      return bad(`"${key}" must have one entry per frame (${n} for "t"), got ${Array.isArray(rows) ? `${rows.length} entries` : describe(rows)}`,
        `one entry for each of the ${n} times in "t"`);
    }
  }
  if (run.robot !== robot.id) return bad(`"robot" must be ${JSON.stringify(robot.id)}, got ${describe(run.robot)}`, 'replay the run on the robot it was recorded for');
  if (!(run.scene in robot.scenes)) {
    const names = Object.keys(robot.scenes);
    return bad(`"scene" must be one of ${names.map((s) => JSON.stringify(s)).join(', ')}, got ${describe(run.scene)}`, `"scene": ${JSON.stringify(names[0])}`);
  }
  const joints = robot.joints.length;
  const badQ = q.findIndex((r) => !Array.isArray(r) || r.length !== joints || !r.every(isNum));
  if (badQ >= 0) return bad(`"q[${badQ}]" must be ${joints} finite numbers, got ${describe(q[badQ])}`, 'one rad per joint, in robot.json joints order');
  const kind = robot.kin.base.kind, key = { free: ['p', 'quat'], euler6: ['pose'] }[kind] ?? [];
  if (kind === 'fixed' ? 'base' in run : !run.base) {
    return kind === 'fixed'
      ? bad(`"base" must be omitted: the robot has a fixed base, got ${describe(run.base)}`, 'drop "base" from the run')
      : bad(`"base" must have one entry per frame: the robot has a ${kind} base, got nothing`, `one entry per frame, each with ${key.join(' and ')}`);
  }
  const b = (run.base ?? []).findIndex((x) => !key.every((kk) => Array.isArray(x?.[kk]) && x[kk].every(isNum)));
  if (b >= 0) return bad(`"base[${b}]" must have ${key.join(' and ')} as finite numbers, got ${describe(run.base[b])}`, `one entry per frame, each with ${key.join(' and ')}`);
  return null;
}

// Not a refusal: the run is playable (runProblem is null) but was recorded on another build of the robot, so the motion may not
// match the model drawn. The hashes are compared as strings: the run's own robot_hash against the build's (shared/boot.js
// `robotHash`, from provenance.json). -> null, or a sentence. No hash on either side: nothing to compare, no warning.
export function runWarning(run, robotHash) {
  if (typeof robotHash !== 'string' || typeof run?.robot_hash !== 'string' || run.robot_hash === robotHash) return null;
  return `recorded against a different robot build (run ${run.robot_hash.slice(0, 8)}, loaded ${robotHash.slice(0, 8)}): the motion may not match this model; record it again after \`hwc build\``;
}
