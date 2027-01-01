// hwc/web/control/panels/livecam.js on happy-dom: a real machine's Camera panel picture. The hub's stream is read frame by frame and held only
// while shown; the box never turns into the model's view and never sits on a last frame as if it were live (failures and retries:
// control_livecam_retry.test.mjs).
import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import { closed, decode, drawn, enc, hub, liveCam, note, off, part, policy, proto, restore, tick } from './control_livecam_hub.mjs';

afterEach(restore);

test('frames are drawn as they arrive, split by Content-Length, even across chunk edges, and each decoded picture is closed', async () => {
  const h = hub();
  const cam = liveCam({ size: [640, 480], decode });
  drawn.length = 0;
  closed.length = 0;
  cam.show(true);
  await tick();
  const a = part([1, 2, 3]), b = part([4, 5, 6, 7]), both = Uint8Array.from([...a, ...b]);
  h.push(both.slice(0, 10)); // a chunk ends inside the header
  await tick();
  assert.equal(drawn.length, 0);
  const mid = a.length + b.length - 4; // two bytes into the second payload
  h.push(both.slice(10, mid)); // the first part whole, the second cut inside its payload
  await tick();
  assert.equal(drawn.length, 1, 'a part cut inside its payload is waited for, not drawn short');
  h.push(both.slice(mid));
  await tick();
  assert.equal(drawn.length, 2);
  assert.deepEqual([...new Uint8Array(await drawn[0][0].blob.arrayBuffer())], [1, 2, 3], 'the picture drawn is the decoded payload');
  assert.deepEqual([...new Uint8Array(await drawn[1][0].blob.arrayBuffer())], [4, 5, 6, 7]);
  assert.equal(closed.length, 2, 'every decoded picture is closed');
  assert.ok(!off(cam));
  assert.equal(cam.node.querySelector('img'), null, 'a canvas, not an <img> that would sit on a last frame');
});

test('no picture is shown before a frame has come, nor after the panel was shut and opened again', async () => {
  const h = hub();
  const cam = liveCam({ size: [640, 480], decode });
  assert.ok(off(cam), 'built: nothing to show');
  cam.show(true);
  await tick();
  assert.ok(off(cam));
  assert.equal(note(cam), 'Connecting…');
  h.push(part([1]));
  await tick();
  assert.ok(!off(cam));
  cam.show(false);
  assert.ok(off(cam), 'shut: the last frame is not left on show');
  cam.show(true);
  await tick();
  assert.ok(off(cam), 'opened again: the old frame is not shown while the new stream connects');
});

test('a frame that was being decoded when the panel was shut is not drawn', async () => {
  const h = hub();
  let release = null;
  const slow = () => new Promise((resolve) => { release = () => resolve({ close() {} }); });
  const cam = liveCam({ size: [640, 480], decode: slow });
  cam.show(true);
  await tick();
  drawn.length = 0;
  h.push(part([1]));
  await tick();
  cam.show(false); // the decode is still pending
  release();
  await tick();
  assert.equal(drawn.length, 0, 'the old frame does not come back after a shut');
  assert.ok(off(cam));
});

test('every frame re-arms the stall watch: a healthy stream is not cut after policy.camera.stall', async () => {
  const h = hub();
  const cam = liveCam({ size: [640, 480], decode });
  cam.show(true);
  await tick();
  h.push(Uint8Array.from([...part([1]), ...part([2])]));
  await tick();
  const watches = h.timers.filter((t) => t.ms === policy.camera.stall);
  assert.equal(watches.length, 3, 'one at connect, one per frame');
  assert.deepEqual(watches.map((t) => t.fn !== null), [false, false, true], 'only the newest is armed');
});

test('a stream that cannot be read is let go, not left holding a slot', async () => {
  for (const how of ['no Content-Length', 'decode fails', 'no header at all']) {
    const h = hub();
    const cam = liveCam({ size: [640, 480], decode: how === 'decode fails' ? async () => { throw new Error('bad jpeg'); } : decode });
    cam.show(true);
    await tick();
    h.push(how === 'decode fails' ? part([1]) : how === 'no header at all' ? new Uint8Array(2048).fill(65) : enc.encode('--frame\r\nContent-Type: image/jpeg\r\n\r\n'));
    await tick();
    assert.ok(h.signal.aborted, how);
    assert.ok(off(cam), how);
  }
});

test('shut: the stream is aborted (the proxy slot freed) and nothing is retried', async () => {
  const h = hub();
  const cam = liveCam({ size: [640, 480], decode });
  cam.show(true);
  await tick();
  cam.show(false);
  await tick();
  assert.ok(h.signal.aborted);
  assert.equal(h.asked.filter((u) => u === '/api/camera/status').length, 0, 'a shut stream is not a failure');
  assert.ok(off(cam));
  assert.equal(note(cam), '');
});

test('a frame decoded for a stream that was shut and opened again is not drawn on the new one', async () => {
  const h = hub();
  const pending = [];
  const slow = (blob) => new Promise((resolve) => { const pic = { blob, close() {} }; pending.push(() => resolve(pic)); });
  const cam = liveCam({ size: [640, 480], decode: slow });
  cam.show(true);
  await tick();
  drawn.length = 0;
  h.push(part([1]));
  await tick();
  cam.show(false);
  cam.show(true); // a new stream; the old frame is still being decoded
  await tick();
  pending[0]();
  await tick();
  assert.equal(drawn.length, 0, 'the old stream\'s frame is not drawn');
  assert.ok(off(cam));
});

test('the frame is drawn at the canvas size, and the connecting note is gone once a frame is shown', async () => {
  const h = hub();
  const cam = liveCam({ size: [640, 480], decode });
  cam.show(true);
  await tick();
  assert.equal(note(cam), 'Connecting…');
  drawn.length = 0;
  h.push(part([1]));
  await tick();
  assert.equal(drawn.length, 1);
  assert.deepEqual(drawn[0].slice(1), [0, 0, 640, 480], 'the whole 640x480 canvas, no offset');
  assert.equal(note(cam), '', 'no words left over the live picture');
});

test('show(true) again on a live stream asks for nothing and keeps the picture', async () => {
  const h = hub();
  const cam = liveCam({ size: [640, 480], decode });
  cam.show(true);
  await tick();
  h.push(part([1]));
  await tick();
  cam.show(true);
  cam.show(true);
  await tick();
  assert.equal(h.asked.filter((u) => u === '/api/camera/stream').length, 1, 'one request');
  assert.ok(!off(cam), 'the picture stays');
  assert.ok(!h.signal.aborted);
});

test('overlay draws the live ball sighting on the stacked overlay canvas and clears on null', () => {
  const ops = [];
  const orig = proto.getContext;
  proto.getContext = function getContext() {
    return new Proxy({}, { get: (_, k) => (...a) => ops.push([k, ...a]), set: () => true });
  };
  try {
    const cam = liveCam({ size: [640, 480], decode });
    ops.length = 0;
    cam.overlay({ ok: true, pos: [12.3, -4.5], px: [640, 480], d_px: 40, cam_size: [1280, 960] });
    assert.ok(ops.some(([k]) => k === 'clearRect'));
    const ell = ops.find(([k]) => k === 'ellipse');
    assert.ok(ell, 'draws detection ellipse');
    assert.equal(ell[1], 320);
    assert.equal(ell[2], 240);
    const txt = ops.find(([k]) => k === 'fillText');
    assert.ok(txt && txt[1].includes('12.3') && txt[1].includes('-4.5'));
    ops.length = 0;
    cam.overlay(null);
    assert.ok(ops.some(([k]) => k === 'clearRect'));
    assert.ok(!ops.some(([k]) => k === 'ellipse'));
  } finally {
    proto.getContext = orig;
  }
});
