// busy() under random owner operations: 300 seeds x 60 steps of owner appends, removes, nodeValue edits and replace-all, interleaved
// with busy start, update and release. Invariants (busy.js contract): owner nodes the owner did not remove stay in the node, in place;
// release restores the label nodes, by identity and in order, iff the owner did not take busy's node out; busy text never outlives release;
// while busy the node is aria-busy and its text is busy's (busy text wins over an owner edit at the next busy call).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const doc = /** @type {any} */ (win.document); // the test drives the DOM freely: its nodes are any
const { busy, isBusy } = await import('../hwc/web/ui/busy.js');

/** a seeded PRNG (mulberry32): the same seed gives the same ops, so a failure names a seed that replays */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('property: owner ops interleaved with busy keep the busy.js contract (300 seeds x 60 steps)', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const r = rng(seed);
    const pick = (/** @type {any[]} */ arr) => arr[Math.floor(r() * arr.length)];
    /** @type {any} */ const b = doc.createElement('button');
    b.append(doc.createElement('span'), doc.createTextNode('Run'));
    /** @type {Node[]} owner nodes the owner added and did not remove */
    /** @type {any[]} */ let alive = [];
    /** @type {Node[]} the nodes busy held at the start of this busy session */
    /** @type {any[]} */ let held = [];
    let busyOn = false;
    let replaced = false; // the owner took busy's node out during this session
    /** @type {any} */ let mine = null;
    let k = 0;
    const at = (step) => `seed ${seed} step ${step}`;

    for (let step = 0; step < 60; step++) {
      const x = r();
      /** @type {any[]} */ const kids = [...b.childNodes];
      if (x < 0.2) { // owner appends an element or a text node
        const node = r() < 0.5 ? doc.createElement('i') : doc.createTextNode(`own${++k}`);
        b.insertBefore(node, kids.length && r() < 0.5 ? pick(kids) : null);
        alive.push(node);
      } else if (x < 0.3) { // owner removes one of its own nodes, or busy's node
        const cands = kids.filter((n) => alive.includes(n) || n === mine);
        if (cands.length) {
          const c = pick(cands);
          if (c === mine) replaced = true;
          c.remove();
          alive = alive.filter((n) => n !== c);
        }
      } else if (x < 0.45) { // owner edits the nodeValue of a text child (busy's text included)
        const texts = kids.filter((n) => n.nodeType === 3);
        if (texts.length) /** @type {any} */ (pick(texts)).nodeValue = `edit${++k}`;
      } else if (x < 0.48) { // owner replaces all content
        const e = doc.createElement('u');
        b.replaceChildren(e);
        alive = [e];
        if (busyOn) replaced = true;
      } else if (!busyOn) { // busy starts
        const text = `BUSY${++k}`;
        held = [...b.childNodes]; // the label: the children the node has at its first busy
        alive = alive.filter((n) => !held.includes(n));
        busy(b, text);
        busyOn = true;
        replaced = false;
        mine = [...b.childNodes].find((n) => n.nodeType === 3 && n.nodeValue === text) ?? null;
        assert.ok(mine, `${at(step)}: busy text is in the node`);
        assert.ok(held.every((n) => n.parentNode !== b), `${at(step)}: the label is hidden while busy`);
      } else if (r() < 0.5) { // busy updates its text
        const text = `BUSY${++k}`;
        busy(b, text);
        assert.ok(mine && mine.parentNode === b, `${at(step)}: busy shows its text again after an owner took it out`);
        assert.equal(/** @type {any} */ (mine).nodeValue, text, `${at(step)}: busy text wins over an owner edit`);
      } else { // busy releases
        busy(b, null);
        assert.equal(b.hasAttribute('aria-busy'), false, `${at(step)}: released`);
        if (replaced) {
          assert.ok(held.every((n) => n.parentNode !== b), `${at(step)}: owner replaced busy, so the label stays out`);
        } else {
          assert.ok(held.every((n) => n.parentNode === b), `${at(step)}: release restores the label by identity`);
          const idx = held.map((n) => [...b.childNodes].indexOf(n));
          assert.ok(idx.every((i, j) => j === 0 || i > idx[j - 1]), `${at(step)}: the label keeps its order`);
        }
        assert.ok(mine === null || mine.parentNode !== b, `${at(step)}: busy's node is gone`);
        assert.ok(![...b.childNodes].some((n) => n.nodeType === 3 && /^BUSY/.test(n.nodeValue ?? '')), `${at(step)}: no busy text outlives release`);
        busyOn = false;
        mine = null;
      }
      assert.equal(isBusy(b), busyOn, `${at(step)}: isBusy agrees with the session`);
      assert.ok(alive.every((n) => n.parentNode === b || (busyOn && held.includes(n))), `${at(step)}: owner nodes the owner kept stay in the node`);
    }
    if (busyOn) busy(b, null);
    assert.ok(alive.every((n) => n.parentNode === b), `seed ${seed}: owner nodes survive the end`);
  }
});
