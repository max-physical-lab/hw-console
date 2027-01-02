// Safari before 18 draws no blur without the prefixed property: every backdrop-filter carries both.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';

const LOOK = new URL('../hwc/web/look/', import.meta.url);

test('every backdrop-filter has its -webkit- twin in the same rule', async () => {
  for (const name of (await readdir(LOOK)).filter((n) => n.endsWith('.css'))) {
    for (const rule of (await readFile(new URL(name, LOOK), 'utf8')).split('}')) {
      const plain = /(?<![-\w])backdrop-filter:/.test(rule), prefixed = rule.includes('-webkit-backdrop-filter:');
      assert.equal(prefixed, plain, `${name}: ${rule.trim().slice(0, 80)}`);
    }
  }
});
