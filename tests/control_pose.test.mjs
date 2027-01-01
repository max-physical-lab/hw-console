// The Target window (hwc/web/control/pose.js) on happy-dom: one home. The target
// starts at the host's home, the sliders read from it, an adopted target is
// not the user's to send, and the target itself stays absolute (about pose 0).
// Reachability (hwc/web/control/target.js): the host's answer (host -> Promise), or at
// once inside the dragged slider's fresh wall (wall.js).
import assert from 'node:assert/strict';
import test from 'node:test';
import { EXTENT, HOME, J, WALLS, Z, drag, panel, tick } from './control_pose_fixture.mjs';

test('the target starts at the host home, and the sliders read 0 there (not pose 0)', () => {
  const { p, boxes, calls } = panel();
  assert.deepEqual(p.pose(), HOME);
  assert.deepEqual(boxes.map((b) => +b.value), [0, 0]);
  assert.match(p.root.textContent, /home/); // collapsed: home, not "1 axis off home"
  assert.equal(calls.pose.length, 0); // nothing driven, nothing to send, before a mode wants it
});

test('a slider moves the target from home; Home puts it back', async () => {
  const { p, ranges, calls, rest } = panel();
  ranges[1].value = '10.25'; // on the tilt step grid (-62.75 + k·0.25): a browser snaps to it, as the fake does
  ranges[1].dispatchEvent(new Event('input'));
  await tick(); // no walls yet: the host's answer decides
  assert.deepEqual(p.pose(), [0, Z + 10.25]); // absolute: home + 10.25
  assert.deepEqual(calls.pose.at(-1), [[0, Z + 10.25], false]); // the user's
  rest.dispatchEvent(new Event('click'));
  await tick();
  assert.deepEqual(p.pose(), HOME);
  assert.deepEqual(calls.settle.at(-1), HOME);
});

test("an adopted target is shown from home and marked the host's (not sent), once", async () => {
  const { p, boxes, calls } = panel();
  p.adopt([1e-9, 25.000000012]);
  await tick();
  assert.deepEqual(calls.pose.at(-1)[1], true);
  assert.deepEqual(boxes.map((b) => +b.value), [0, +(25 - Z).toFixed(2)]); // to 0.01, no float noise
  const n = calls.pose.length;
  p.adopt([1e-9, 25.000000012]);
  await tick();
  assert.equal(calls.pose.length, n); // the same target: nothing
  assert.equal(calls.settle.length, 0); // no collision check per adopted frame
});

test('a new home keeps the target where it is and reads it from the new home', () => {
  const { p, boxes } = panel();
  p.home([0, 20]);
  assert.deepEqual(p.pose(), HOME);
  assert.deepEqual(boxes.map((b) => +b.value), [0, +(Z - 20).toFixed(2)]);
});

test('each track spans the machine\'s reach from home (hello.space), not a constant; a new reach respans it', () => {
  const { p, ranges } = panel();
  const end = (r, k) => +(r[k] ?? r.getAttribute(k));
  assert.deepEqual(ranges.map((r) => [end(r, 'min'), end(r, 'max')]),
    [[-125, 123.71], [Math.ceil((EXTENT[0][1] - Z) * 100) / 100, Math.floor((EXTENT[1][1] - Z) * 100) / 100]]); // inward to 0.01
  p.home(HOME, [EXTENT[0], EXTENT[1].map((x, k) => (k === 1 ? 70 : x))]);
  assert.equal(end(ranges[1], 'max'), 70 - Z);
});

test("a refused target: the host's own rest is outside the space (its way out), the user's is past the wall", async () => {
  const { p, ranges } = panel();
  await tick();
  const held = [32.1367, -30.5726]; // where Enable held a fallen mount
  const why = 'tilt limit 25.7° − 1.5° error';
  p.adopt(held);
  await tick(); // the host closes it: the target, the host's
  assert.deepEqual(p.pose(), held);
  p.ask();
  p.ranges({ pose: held, refused: why });
  assert.doesNotMatch(p.root.textContent, /Out of reach/, 'where the machine itself stands is no mistake of the operator');
  assert.doesNotMatch(p.root.textContent, /past the wall/);
  ranges[0].value = '33';
  ranges[0].dispatchEvent(new Event('input')); // no walls: the host's answer decides
  ranges[0].dispatchEvent(new Event('change'));
  await tick(); // closed: the user's target now, settled and asked anew
  p.ranges({ pose: p.pose(), refused: why });
  assert.match(p.root.textContent, /Out of reach/);
});

test("a slider's band holds only while the other axis is where it was computed", async () => {
  const { p, boxes, ranges } = panel();
  await tick();
  const reply = (pose) => ({ pose, lo: pose.map((x) => x - 5), hi: pose.map((x) => x + 5),
    why: { lo: Array(2).fill('wall'), hi: Array(2).fill('wall') } });
  p.ask();
  p.ranges(reply(HOME));
  ranges[0].value = '8';
  ranges[0].dispatchEvent(new Event('input'));
  assert.equal(+boxes[0].value, 5); // its own band: clamped, no round trip
  ranges[1].value = '3'; // tilt moves (not released: its walls not asked yet)
  ranges[1].dispatchEvent(new Event('input'));
  ranges[0].value = '8';
  ranges[0].dispatchEvent(new Event('input'));
  assert.equal(+boxes[0].value, 8); // pan's band was for tilt at home: stale, not clamped (the host's walk stops at the wall)
  ranges[0].dispatchEvent(new Event('change')); // settled where the host closes it, asked there
  await tick();
  p.ranges(reply(p.pose()));
  ranges[0].value = '20';
  ranges[0].dispatchEvent(new Event('input'));
  assert.equal(+boxes[0].value, 13); // the new band: clamped again
});

// the walls at the home target: tilt in [-20, 60] from home, pan in [-10, 10]

test('inside the dragged slider\'s fresh wall the target moves at once; the host checks it after', async () => {
  let answer;
  const { p, ranges, calls } = panel((x) => (x[0] ? new Promise((r) => { answer = r; }) : { ok: true, joints: J }));
  await tick();
  p.ask();
  p.ranges(WALLS);
  drag(ranges, 1, 20.25);
  assert.deepEqual(p.pose(), [0, Z + 20.25]); // no answer yet: taken (sure)
  assert.deepEqual(calls.shown.at(-1).pose, [0, Z + 20.25]);
  assert.ok(calls.shown.at(-1).joints); // trailing: the last that closed, while it is asked
  await tick();
  drag(ranges, 0, 4); // a second axis off the walls' target: not covered, the host decides
  assert.deepEqual(p.pose(), [0, Z + 20.25]);
  assert.equal(calls.shown.at(-1).joints, null);
  await tick();
  answer({ ok: true, joints: J });
  await tick();
  assert.deepEqual(p.pose(), [4, Z + 20.25]);
});

test('a pose the host refuses leaves the target at the last it closed, and says so', async () => {
  const { p, ranges, calls } = panel((x) => (x[0] > 5 ? { ok: false, failed: [2], why: 'axis 2 out of reach on the way' } : { ok: true, joints: J }));
  drag(ranges, 0, 3);
  await tick();
  drag(ranges, 0, 8);
  await tick();
  assert.deepEqual(p.pose(), [3, Z]);
  assert.match(p.root.textContent, /Out of reach/);
  assert.deepEqual(calls.pose.at(-1)[0], [3, Z]); // nothing unreachable was sent
  assert.deepEqual(calls.shown.at(-1).pose, [3, Z]); // the ghost on the target
});

test('a sure target the host refuses after all goes back to the last it closed, settled and walled there', async () => {
  let refuse = false;
  const { p, ranges, calls } = panel(() => (refuse ? { ok: false, failed: [1], why: null } : { ok: true, joints: J }));
  await tick();
  p.ask();
  p.ranges(WALLS);
  drag(ranges, 1, 5.25);
  await tick(); // closed
  refuse = true;
  drag(ranges, 1, 10.25);
  ranges[1].dispatchEvent(new Event('change'));
  assert.deepEqual(p.pose(), [0, Z + 10.25]); // taken as sure
  assert.deepEqual(calls.settle.at(-1), [0, Z + 10.25]); // and settled there at once
  await tick();
  assert.deepEqual(p.pose(), [0, Z + 5.25]); // the host's verdict wins
  assert.deepEqual(calls.pose.at(-1)[0], [0, Z + 5.25]); // sent back
  assert.deepEqual(calls.settle.at(-1), [0, Z + 5.25]); // checked anew where it went back to
  assert.deepEqual(calls.ask.at(-1), [0, Z + 5.25]); // and its walls
  assert.match(p.root.textContent, /Out of reach/);
});

test('a reconnect (hello: home, then the mode set again) forgets the host\'s answers', async () => {
  let down = true;
  const { p, ranges, calls } = panel((x) => (x[0] && down ? Promise.reject(new TypeError('Failed to fetch')) : { ok: true, joints: J }));
  await tick();
  p.ask();
  p.ranges(WALLS);
  drag(ranges, 0, 3); // sure: the target at once; its legs get no answer
  await tick();
  assert.deepEqual(p.pose(), [3, Z]);
  assert.match(p.root.textContent, /Couldn't check the target/);
  const n = calls.asked.length;
  down = false;
  const asks = calls.ask.length;
  p.home([0, 20]); // hello: the host back (a new home) …
  await tick();
  assert.equal(calls.asked.length, n); // nothing asked yet: the redraw does
  assert.equal(calls.ask.length, asks); // nor its walls
  p.home(HOME);
  p.redraw(); // … and main.js sets the mode again
  await tick();
  assert.equal(calls.asked.length, n + 1); // asked anew, once
  assert.equal(calls.ask.length, asks + 1); // its walls, once
  assert.deepEqual(p.pose(), [3, Z]);
  assert.ok(calls.shown.at(-1).joints);
  assert.doesNotMatch(p.root.textContent, /Couldn't check the target/);
});

test('a slider released before its answer settles, and asks for walls, at the target it lands on', async () => {
  let answer;
  const { ranges, calls } = panel((x) => (x[0] ? new Promise((r) => { answer = r; }) : { ok: true, joints: J }));
  await tick();
  const asks = calls.ask.length;
  drag(ranges, 0, 6);
  ranges[0].dispatchEvent(new Event('change'));
  assert.equal(calls.settle.length, 0); // not yet decided
  assert.equal(calls.ask.length, asks);
  await tick();
  answer({ ok: true, joints: J });
  await tick();
  assert.deepEqual(calls.settle.at(-1), [6, Z]);
  assert.deepEqual(calls.ask.at(-1), [6, Z]);
});

test('entering a slider mode redraws the target: a pose still awaiting its answer no longer counts', async () => {
  let answer;
  const { p, ranges, boxes, calls } = panel((x) => (x[0] ? new Promise((r) => { answer = r; }) : { ok: true, joints: J }));
  await tick();
  drag(ranges, 0, 6); // unsure (no walls): waits
  await tick();
  p.idle();
  p.redraw();
  assert.equal(+boxes[0].value, 0); // the sliders back on the target
  assert.deepEqual(calls.shown.at(-1).pose, HOME);
  answer({ ok: true, joints: J }); // its late answer: dropped with the mode
  await tick();
  assert.deepEqual(p.pose(), HOME);
});
