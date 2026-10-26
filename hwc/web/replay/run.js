// Is this run file playable on this robot? The page's twin of hwc/run.py `check` (the Python side also checks robot_hash:
// the page does not hash robot.json, a secure-context-only call and a canonical form it would have to reproduce digit
// for digit; it checks id, scene, widths and base kind, which is what drawing needs). -> null, or one sentence naming the
// field, the value and a fix.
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
