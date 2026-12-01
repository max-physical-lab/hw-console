// Is this run file playable on this robot? The page's twin of hwc/run.py `check` (the Python side also checks robot_hash:
// the page does not hash robot.json, a secure-context-only call and a canonical form it would have to reproduce digit
// for digit; it checks id, scene, widths and base kind, which is what drawing needs; a different robot_hash is runWarning's,
// compared as strings with the hash the build wrote into provenance.json). -> null, or one sentence naming the field, the
// value and a fix.
const SCHEMA = 'hwc.run/1';
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

export function runProblem(run, robot, { rerecord = null } = {}) {
  if (!run || typeof run !== 'object' || Array.isArray(run)) return 'not a run file (a JSON object is expected)';
  if (run.schema !== SCHEMA) {
    const old = ['joints', 'pose', 'setpoint'].filter((k) => k in run);
    return `"schema" is ${run.schema === undefined ? 'missing' : JSON.stringify(run.schema)}${old.length ? ` (it has ${old.join(', ')}: recorded before ${SCHEMA})` : ''}; `
      + `the replay page plays ${SCHEMA} only. Record the run again${rerecord ? `: ${rerecord}` : ' with the producer'}`;
  }
  const { t, q } = run, n = t?.length;
  if (!Array.isArray(t) || !n || !Array.isArray(q)) return '"t" and "q" must be non-empty arrays, one entry per frame';
  if (t.some((x, k) => !isNum(x) || (k && x <= t[k - 1]))) return '"t" must be finite and strictly increasing';
  if (!(t[n - 1] > 0)) return `"t" must end above 0 (its last frame is at ${t[n - 1]} s): a run that lasts no time has nothing to play`;
  const arrays = { q, ...(run.base ? { base: run.base } : {}), ...Object.fromEntries(Object.entries(run.extra ?? {}).map(([k, v]) => [`extra.${k}`, v])) };
  for (const [key, rows] of Object.entries(arrays)) {
    if (!Array.isArray(rows) || rows.length !== n) return `"${key}" has ${rows?.length} entries, "t" has ${n}: one entry per frame`;
  }
  if (run.robot !== robot.id) return `"robot" is ${JSON.stringify(run.robot)}, this page shows ${JSON.stringify(robot.id)}`;
  if (!(run.scene in robot.scenes)) return `"scene" ${JSON.stringify(run.scene)} is not a scene of the robot: ${Object.keys(robot.scenes).join(', ')}`;
  const joints = robot.joints.length;
  const bad = q.findIndex((r) => !Array.isArray(r) || r.length !== joints || !r.every(isNum));
  if (bad >= 0) return `"q[${bad}]" is not ${joints} finite numbers (one rad per joint, robot.json joints order)`;
  const kind = robot.kin.base.kind, key = { free: ['p', 'quat'], euler6: ['pose'] }[kind] ?? [];
  if (kind === 'fixed' ? 'base' in run : !run.base) {
    return kind === 'fixed' ? '"base" must be omitted: the robot has a fixed base' : `"base" is missing: the robot has a ${kind} base, one entry per frame`;
  }
  const b = (run.base ?? []).findIndex((x) => !key.every((k) => Array.isArray(x?.[k]) && x[k].every(isNum)));
  if (b >= 0) return `"base[${b}]" needs ${key.join(' and ')} (the robot has a ${kind} base)`;
  return null;
}

// Not a refusal: the run is playable (runProblem is null) but was recorded on another build of the robot, so the motion may not
// match the model drawn. The hashes are compared as strings: the run's own robot_hash against the build's (shared/boot.js
// `robotHash`, from provenance.json). -> null, or a sentence. No hash on either side: nothing to compare, no warning.
export function runWarning(run, robotHash) {
  if (typeof robotHash !== 'string' || typeof run?.robot_hash !== 'string' || run.robot_hash === robotHash) return null;
  return `recorded against a different robot build (run ${run.robot_hash.slice(0, 8)}, loaded ${robotHash.slice(0, 8)}): the motion may not match this model; record it again after \`hwc build\``;
}
