// No import cycle under hwc/web: in a cycle one module reads the other's value before it is there.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { init, parse } from 'es-module-lexer';

await init;

const WEB = fileURLToPath(new URL('../hwc/web/', import.meta.url));

/** The first cycle of a graph (node -> its imports), as a path, or null. */
export function cycleOf(graph) {
  const done = new Set(), path = [];
  const visit = (n) => {
    if (path.includes(n)) return [...path.slice(path.indexOf(n)), n];
    if (done.has(n)) return null;
    path.push(n);
    for (const m of graph.get(n) ?? []) {
      const found = visit(m);
      if (found) return found;
    }
    path.pop();
    done.add(n);
    return null;
  };
  for (const n of graph.keys()) {
    const found = visit(n);
    if (found) return found;
  }
  return null;
}

test('the modules under hwc/web import no cycle', () => {
  assert.deepEqual(cycleOf(new Map([['a', ['b']], ['b', ['a']]])), ['a', 'b', 'a']);
  const files = readdirSync(WEB, { recursive: true }).map(String).filter((f) => f.endsWith('.js') && !f.includes('vendor')).map((f) => join(WEB, f));
  const target = (from, spec) => (spec.startsWith('.') ? resolve(dirname(from), spec) : spec.startsWith('hwc/') ? join(WEB, spec.slice(4)) : null);
  const imports = (f) => parse(readFileSync(f, 'utf8'))[0].filter((i) => i.type === 'static').map((i) => target(f, i.specifier));
  const graph = new Map(files.map((f) => [f, imports(f).filter((t) => t && existsSync(t))]));
  assert.equal(cycleOf(graph), null);
});
