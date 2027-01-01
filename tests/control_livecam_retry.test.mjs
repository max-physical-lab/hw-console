// hwc/web/control/panels/livecam.js when the stream is refused, ends or stalls: it says why from the hub's status and asks again on policy's
// delay, and a stream that was shut touches nothing.
import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import { decode, drawn, hub, liveCam, note, off, part, policy, restore, tick } from './control_livecam_hub.mjs';

afterEach(restore);

test('a refused stream says why, asks again after policy.camera.retry, and recovers', async () => {
  const h = hub({ stream: 503, camera: 'down' });
  const cam = liveCam({ size: [640, 480], decode });
  cam.show(true);
  await tick();
  assert.equal(note(cam), 'Camera offline');
  assert.ok(off(cam));
  assert.equal(h.timers.at(-1).ms, policy.camera.retry);
  const before = h.asked.filter((u) => u === '/api/camera/stream').length;
  h.fire(policy.camera.retry);
  await tick();
  assert.equal(h.asked.filter((u) => u === '/api/camera/stream').length, before + 1, 'asked for again');
});

test('the words: offline when camd is down or the hub does not answer, busy when another tab holds the stream', async () => {
  for (const [camera, words] of [['dead', 'Camera offline'], ['ok', 'Camera open in another tab'], ['throw', 'Camera offline']]) {
    hub({ stream: 503, camera });
    const cam = liveCam({ size: [640, 480], decode });
    cam.show(true);
    await tick();
    assert.equal(note(cam), words, camera);
  }
});

test('a stream that ends, or sends no frame for policy.camera.stall, leaves the words, not the last frame', async () => {
  for (const how of ['end', 'stall']) {
    const h = hub();
    const cam = liveCam({ size: [640, 480], decode });
    cam.show(true);
    await tick();
    h.push(part([9, 9]));
    await tick();
    assert.ok(!off(cam), how);
    if (how === 'end') h.end(); else h.fire(policy.camera.stall);
    await tick();
    assert.ok(off(cam), `${how}: the picture is hidden`);
    assert.equal(note(cam), 'Camera offline', how);
    assert.equal(h.timers.at(-1).ms, policy.camera.retry, how);
  }
});

test('a failure of a stream that was shut and opened again does not touch the new one', async () => {
  const h = hub({ stream: 503, camera: 'down' });
  const cam = liveCam({ size: [640, 480], decode });
  cam.show(true);
  cam.show(false);
  cam.show(true); // the first stream's refusal and status are still in flight
  await tick();
  const retries = h.timers.filter((t) => t.ms === policy.camera.retry && t.fn);
  assert.equal(retries.length, 1, 'one retry timer: the live stream\'s, not the shut one\'s too');
});

test('a failure after the panel was shut is not retried', async () => {
  const h = hub({ stream: 503, camera: 'down' });
  const cam = liveCam({ size: [640, 480], decode });
  cam.show(true);
  cam.show(false); // shut while the stream and the status are asked
  await tick();
  assert.equal(h.timers.filter((t) => t.ms === policy.camera.retry && t.fn).length, 0);
  assert.equal(note(cam), '');
});

test('a status that never answers does not end the retries', async () => {
  const h = hub({ stream: 503, camera: 'hang' });
  const cam = liveCam({ size: [640, 480], decode });
  cam.show(true);
  await tick();
  assert.equal(note(cam), 'Connecting…');
  const before = h.asked.filter((u) => u === '/api/camera/stream').length;
  h.fire(policy.camera.retry);
  await tick();
  assert.equal(h.asked.filter((u) => u === '/api/camera/stream').length, before + 1, 'asked for again though the status is still pending');
});

test('shut while the retry is waiting: the retry does not fire', async () => {
  const h = hub({ stream: 503, camera: 'down' });
  const cam = liveCam({ size: [640, 480], decode });
  cam.show(true);
  await tick();
  assert.equal(h.timers.filter((t) => t.ms === policy.camera.retry && t.fn).length, 1, 'a retry is waiting');
  cam.show(false);
  assert.equal(h.timers.filter((t) => t.ms === policy.camera.retry && t.fn).length, 0, 'the shut cleared it');
  assert.equal(note(cam), '');
});

test('the status of an old failed stream, arriving late, does not touch the new stream\'s picture', async () => {
  const h = hub({ stream: 503, camera: 'ok' });
  let answer = null, streams = 0;
  const first = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (url === '/api/camera/status') return new Promise((resolve) => { answer = () => resolve({ ok: false, status: 503, json: async () => ({ camera: 'down', msg: 'camd is not answering' }) }); });
    if (++streams === 1) return first(url, init); // the first ask is refused
    return { ok: true, status: 200, body: new ReadableStream({ start(c) { h.push = (b) => c.enqueue(b); init.signal.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError'))); } }) };
  };
  const cam = liveCam({ size: [640, 480], decode });
  cam.show(true);
  await tick(); // refused; its status is pending
  cam.show(false);
  cam.show(true); // a new stream, live
  await tick();
  h.push(part([1]));
  await tick();
  assert.ok(!off(cam), 'the new stream shows its picture');
  answer(); // the old stream's status arrives now
  await tick();
  assert.ok(!off(cam), 'the old words did not cover the live picture');
  assert.equal(note(cam), '');
});

