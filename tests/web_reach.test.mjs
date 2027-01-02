// The reach check (hwc/web): what the agent page imports, and what each module under shared/ and look/ imports, transitively,
// never reaches a page or ui-kit directory (ui/, control/, operator/, replay/). Imports are read by es-module-lexer, a real
// parser: regex literals, template literals, comments and strings are not code. Specifiers: ./ and ../ resolve from the
// importing file; hwc/… and /hwc/… are the importmap's hwc/ = hwc/web/; a bare package (three) is the consumer's, left out.
// A dynamic import whose specifier is not a string literal fails (fail closed) unless its file is in ALLOW with a reason.
// Scope: static imports, export-from and dynamic import(); not new URL(…, import.meta.url) nor import.meta.resolve, which name a
// file and load nothing. A file the lexer cannot parse is one problem, named by its file.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { init, parse } from 'es-module-lexer';

await init;

const WEB = fileURLToPath(new URL('../hwc/web/', import.meta.url));
const FORBIDDEN = ['ui', 'control', 'operator', 'replay'].map((d) => join(WEB, d) + sep);
// web-relative file -> the reason its non-literal dynamic import is safe. One entry: shared/simplify.js loads meshoptimizer
// from its url parameter (default: the CDN module, no caller passes another); the module it loads is a library, not a page.
const ALLOW = new Map([['shared/simplify.js', { why: 'loadSimplifier(url) imports the vendored meshoptimizer module (a default parameter); no page or ui module', count: 1 }]]);
const LITERAL = /^(?:'[^'\n]*'|"[^"\n]*"|`[^`$]*`)$/; // the source text of a dynamic import's specifier, when it is a literal

/** The imports of a module: [{ spec, literal }]. A static import's spec is always literal; import.meta is not an import. */
export function scan(src) {
  const [imports] = parse(src);
  return imports.filter((i) => i.type !== 'import-meta').map((i) => (i.type === 'static'
    ? { spec: i.specifier, literal: true }
    : { spec: i.specifier ?? '', literal: i.specifier != null && LITERAL.test(src.slice(i.start, i.end)) }));
}

/** The file an import names under hwc/web/ (normalized, so hwc/../x is seen), or null for a bare package. */
export function target(from, spec) {
  if (spec.startsWith('./') || spec.startsWith('../')) return resolve(dirname(from), spec);
  if (spec.startsWith('hwc/') || spec.startsWith('/hwc/')) return resolve(WEB, spec.replace(/^\/?hwc\//, ''));
  return null;
}

const rel = (/** @type {string} */ f) => relative(WEB, f);

/**
 * Every module reachable from the starts, and the problems on the way: an import outside hwc/web/, a target that is not a
 * file, a non-literal dynamic import (unless allowed), and a reached module in a forbidden directory. read(path) -> the
 * source, or null when there is no such file.
 */
export function check(starts, read) {
  const seen = new Map(); // file -> the file that first imported it (null for a start)
  const problems = [];
  const todo = starts.map((s) => [s, null]);
  while (todo.length) {
    const [file, from] = /** @type {[string, string | null]} */ (todo.shift());
    if (seen.has(file)) continue;
    seen.set(file, from);
    const src = read(file);
    if (src == null) { problems.push(`${from ? rel(from) : 'a start'} imports ${rel(file)}: not a file`); continue; }
    let imports;
    try { imports = scan(src); } catch (e) { problems.push(`${rel(file)}: ${/** @type {Error} */ (e).message}`); continue; }
    for (const imp of imports) {
      if (!imp.literal) {
        if (!ALLOW.has(rel(file))) problems.push(`${rel(file)}: a dynamic import whose specifier is not a string literal (fail closed)`);
        continue;
      }
      const t = target(file, imp.spec);
      if (t == null) continue;
      if (!t.startsWith(WEB)) { problems.push(`${rel(file)} imports "${imp.spec}": outside hwc/web/`); continue; }
      todo.push([t, file]);
    }
  }
  for (const f of seen.keys()) {
    if (!FORBIDDEN.some((d) => f.startsWith(d))) continue;
    const chain = [];
    for (let p = f; p; p = seen.get(p) ?? null) chain.unshift(rel(p));
    problems.push(`reaches ${rel(f)} (${chain.join(' -> ')})`);
  }
  return { seen, problems };
}

const disk = (/** @type {string} */ p) => (existsSync(p) ? readFileSync(p, 'utf8') : null);
const fake = (/** @type {Record<string, string>} */ files) => (/** @type {string} */ p) => (p in files ? files[p] : null);
const at = (/** @type {string} */ f) => join(WEB, f);

test('the agent page reaches no page or ui-kit module (the walk from agent.js is not blind either)', () => {
  const { seen, problems } = check([join(WEB, 'agent.js')], disk);
  assert.ok(seen.size > 5, `the walk from agent.js found ${seen.size} modules: it is blind`);
  assert.deepEqual(problems, [], problems.join('\n'));
});

test('every module under shared/ and look/ reaches no page or ui-kit module', () => {
  const lower = [];
  const walk = (/** @type {string} */ dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.m?js$/.test(e.name)) lower.push(p);
    }
  };
  walk(join(WEB, 'shared'));
  walk(join(WEB, 'look'));
  assert.ok(lower.length > 5, `only ${lower.length} modules under shared/ and look/: the walk has nothing to check`);
  for (const p of lower) {
    const { problems } = check([p], disk);
    assert.deepEqual(problems, [], `${rel(p)}: ${problems.join('; ')}`);
  }
});

test('every allow-list entry has a reason, and its file has exactly the allowed non-literal dynamic imports (no stale entries)', () => {
  for (const [file, { why, count }] of ALLOW) {
    assert.ok(why.length > 20, `${file}: the reason is a sentence`);
    const src = disk(at(file));
    assert.ok(src != null, `${file}: no such file: drop the entry`);
    const dynamic = scan(src).filter((i) => !i.literal).length;
    assert.equal(dynamic, count, `${file}: ${dynamic} non-literal dynamic imports, the allow-list says ${count}: fix the entry`);
  }
});

test('self-test: the lexer sees statements, re-exports, side effects and literal dynamic imports, and nothing in comments or strings', () => {
  const sample = "import { a } from './a.js';\nimport * as T from 'three';\nexport { b } from '../b/c.js';\nexport function f(x = './no.js') {}\nconst m = await import('./d.js');\n";
  assert.deepEqual(scan(sample).map((i) => i.spec), ['./a.js', 'three', '../b/c.js', './d.js']);
  assert.deepEqual(scan("import {\n  a, // it's\n  b,\n} from './multi.js';\n").map((i) => i.spec), ['./multi.js'], 'a multi-line import with a comment holding a quote');
  assert.deepEqual(scan("import './side.js';\n").map((i) => i.spec), ['./side.js'], 'a side-effect import');
  assert.deepEqual(scan("export { q } from './eq.js';\n").map((i) => i.spec), ['./eq.js'], 'an export-from');
  assert.deepEqual(scan("// import g from './commented.js';\nconst s = '/* import h from \"./str.js\" */';\n"), [], 'a commented import, and one in a string, are not imports');
});

test('self-test: a regex literal, a template with a nested backtick, and a string holding // do not hide the import after them', () => {
  assert.deepEqual(scan("const r = /\\/\\//; import a from './after-regex.js';\n").map((i) => i.spec), ['./after-regex.js']);
  assert.deepEqual(scan("const t = `a${\"`\"}b`; import b from './after-template.js';\n").map((i) => i.spec), ['./after-template.js']);
  assert.deepEqual(scan("const s = 'http://x // y'; import c from './after-string.js';\n").map((i) => i.spec), ['./after-string.js']);
});

test('self-test: hwc/../web/ui/format.js and /hwc/ui/x.js from a shared module are found as reaching the ui kit', () => {
  const files = {
    [at('shared/a.js')]: "import 'hwc/../web/ui/format.js';\n",
    [at('shared/b.js')]: "import x from '/hwc/ui/x.js';\n",
    [at('ui/format.js')]: '',
    [at('ui/x.js')]: '',
  };
  const a = check([at('shared/a.js')], fake(files));
  assert.ok(a.problems.some((p) => p.startsWith('reaches ui/format.js')), a.problems.join('\n'));
  const b = check([at('shared/b.js')], fake(files));
  assert.ok(b.problems.some((p) => p.startsWith('reaches ui/x.js')), b.problems.join('\n'));
});

test('self-test: a transitive reach names the chain; a dynamic import with a non-literal specifier fails closed', () => {
  const files = {
    [at('look/c.js')]: "import './mid.js';\n",
    [at('look/mid.js')]: "import '../operator/camera.js';\n",
    [at('operator/camera.js')]: '',
    [at('shared/n.js')]: 'const name = "./x.js"; await import(name);\n',
    [at('shared/t.js')]: 'await import(`./a${"x"}.js`);\n',
    [at('shared/ok.js')]: "const m = import.meta.url; await import('./x.js');\n",
  };
  const chain = check([at('look/c.js')], fake(files));
  assert.deepEqual(chain.problems, ['reaches operator/camera.js (look/c.js -> look/mid.js -> operator/camera.js)'], chain.problems.join('\n'));
  assert.equal(check([at('shared/n.js')], fake(files)).problems.length, 1, 'a computed specifier is refused');
  assert.equal(check([at('shared/t.js')], fake(files)).problems.length, 1, 'a template with a substitution is refused');
  assert.equal(check([at('shared/ok.js')], fake({ ...files, [at('shared/x.js')]: '' })).problems.length, 0, 'import.meta is not an import');
});

test('a file the lexer cannot parse is one problem, named by its file (the walk does not crash)', () => {
  const r = check([at('shared/bad.js')], fake({ [at('shared/bad.js')]: "import { a from './x.js';\n" }));
  assert.equal(r.problems.length, 1, r.problems.join('\n'));
  assert.match(r.problems[0], /^shared\/bad\.js: Parse error/);
});

test('scope: new URL(…, import.meta.url) and import.meta.resolve name no import, so the walk does not follow them', () => {
  assert.deepEqual(scan("const u = new URL('./x.js', import.meta.url); const r = import.meta.resolve('./y.js');\n"), []);
});
