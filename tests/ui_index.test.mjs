// The ui kit's index exports every name the replay Toolkit typedef lists (hwc/web/replay/page.js): a page's `ui` option is
// that toolkit, so a name dropped from index.js would break the page only at its first call.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test('index.js exports every name the replay Toolkit typedef lists', async () => {
  const page = readFileSync(new URL('../hwc/web/replay/page.js', import.meta.url), 'utf8');
  const block = /@typedef \{object\} Toolkit\n([\s\S]*?)\*\//.exec(page);
  assert.ok(block, 'replay/page.js has the Toolkit typedef');
  const names = [...block[1].matchAll(/@property \{[^}]*\} (\w+)/g)].map((m) => m[1]);
  assert.deepEqual(names.sort(), ['button', 'buttons', 'card', 'checkbox', 'el', 'note', 'select', 'slider']);
  const ui = await import('../hwc/web/ui/index.js');
  for (const name of names) assert.equal(typeof ui[name], 'function', `ui/index.js does not export ${name}`);
});
