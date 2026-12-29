// What the assertion check counts, what it lets through and what it refuses, over a fixture tree
// that stands for the five reviewed source trees.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { assertionsOf, sitesOf } from './type-assertions.mjs';

const root = resolve(import.meta.dirname, '..');
const script = join(root, 'scripts/type-assertions.mjs');
const fixture = join(root, 'scripts/fixtures/type-assertions/sample');
const temp = mkdtempSync(join(tmpdir(), 'type-assertions-test-'));
after(() => rmSync(temp, { recursive: true }));

let runs = 0;
/** A fresh copy of the fixture tree, with its own baseline and exceptions paths. */
function workspace(exceptions = []) {
  const dir = join(temp, `${runs++}`);
  cpSync(fixture, dir, { recursive: true });
  const paths = {
    dir,
    baseline: join(temp, `${runs}-baseline.json`),
    exceptions: join(dir, 'exceptions.json'),
  };
  writeFileSync(paths.exceptions, JSON.stringify(exceptions));
  return paths;
}

const invoke = (args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

const check = ({ dir, baseline, exceptions }) =>
  invoke([dir, '--baseline', baseline, '--exceptions', exceptions]);

const record = ({ dir, baseline, exceptions }) =>
  invoke([dir, '--baseline', baseline, '--exceptions', exceptions, '--update']);

const append = (path, text) => writeFileSync(path, `${readFileSync(path, 'utf8')}${text}`);

test('the baseline records the fixture assertions and ignores what the rule excludes', () => {
  const space = workspace();
  const done = record(space);
  assert.equal(done.status, 0, done.stderr);
  const baseline = JSON.parse(readFileSync(space.baseline, 'utf8'));
  assert.deepEqual(baseline, {
    'apps/server/src/angle.ts': { 'as Box<string>': 1 },
    'apps/server/src/clean.ts': { 'as string': 1, 'row!': 1 },
    'apps/server/src/punctuated.ts': {
      'as (one: string) => string': 1,
      'as string': 1,
      'identity<...>!': 1,
      'obj.default!': 1,
      'row!': 1,
      'value!': 1,
    },
    'apps/server/src/removable.ts': { 'as number': 1 },
    'apps/server/src/union.ts': {
      'as | Record<string, {behavior ?: {maxInactiveS ?: number}}>| CalculatorDocument | undefined': 1,
    },
  });
  assert.equal(assertionsOf("const a = ['x'] as const;").length, 0);
  assert.equal(assertionsOf('import * as ns from "./m";').length, 0);
  assert.equal(assertionsOf('import { a as b } from "./m"; export { b as c };').length, 0);
  assert.equal(assertionsOf('const alias = { as: 1 }; class A { ready!: boolean }').length, 0);
  assert.equal(assertionsOf('const not = !flag; if (!other) return;').length, 0);
  assert.deepEqual(assertionsOf('const a = value as string; const b = row!.id;'), [
    'as string',
    'row!',
  ]);
  assert.deepEqual(assertionsOf('const x = value as Record<string, unknown>;'), [
    'as Record<string, unknown>',
  ]);
  assert.equal(assertionsOf('const f = <T>(x: T) => x;').length, 0);
  assert.equal(assertionsOf('const x = a < b; const y = a < b > c;').length, 0);
  assert.deepEqual(assertionsOf('export const x = <Box>{ value: 1 };'), ['as Box']);
  assert.deepEqual(assertionsOf('const f = value as <T>(x: T) => T;'), ['as <T>(x: T) => T']);
  assert.deepEqual(assertionsOf('const picked = flag ? row! : other;'), ['row!']);
  assert.deepEqual(assertionsOf('const x = obj.default!; const y = obj.delete!;'), [
    'obj.default!',
    'obj.delete!',
  ]);
  assert.equal(assertionsOf('if (x) !y; while (x) !y;').length, 0);
});

test('an unchanged tree and an unrelated edit pass', () => {
  const space = workspace();
  assert.equal(record(space).status, 0);
  const unchanged = check(space);
  assert.equal(unchanged.status, 0, unchanged.stderr);
  assert.equal(unchanged.stderr, '');
  append(join(space.dir, 'apps/server/src/clean.ts'), '\nexport const title = "clean";\n');
  const edited = check(space);
  assert.equal(edited.status, 0, edited.stderr);
});

test('removing an assertion passes without editing the baseline', () => {
  const space = workspace();
  assert.equal(record(space).status, 0);
  const before = readFileSync(space.baseline, 'utf8');
  writeFileSync(
    join(space.dir, 'apps/server/src/removable.ts'),
    'export const cast = (value: unknown) => value;\n',
  );
  const done = check(space);
  assert.equal(done.status, 0, done.stderr);
  assert.equal(readFileSync(space.baseline, 'utf8'), before);
});

test('a new type assertion fails and names its file and line', () => {
  const space = workspace();
  assert.equal(record(space).status, 0);
  append(
    join(space.dir, 'apps/server/src/clean.ts'),
    'export const other = () => value as string;\n',
  );
  const done = check(space);
  assert.equal(done.status, 1);
  assert.match(
    done.stderr,
    /apps\/server\/src\/clean\.ts: as string at lines 1, 4 \(1 over baseline\)/,
  );
  assert.match(done.stderr, /scripts\/type-assertions\.exceptions\.json/);
});

test('a new non-null assertion fails', () => {
  const space = workspace();
  assert.equal(record(space).status, 0);
  append(
    join(space.dir, 'apps/server/src/clean.ts'),
    'export const first = (values: string[]) => values[0]!.trim();\n',
  );
  const done = check(space);
  assert.equal(done.status, 1);
  assert.match(done.stderr, /apps\/server\/src\/clean\.ts: values\[0\]! at line 4/);
});

test('tests, stories, declarations, as const and other trees are not counted', () => {
  const space = workspace();
  assert.equal(record(space).status, 0);
  const baseline = readFileSync(space.baseline, 'utf8');
  append(
    join(space.dir, 'apps/server/src/clean.test.ts'),
    'export const more = (v: unknown) => v as number;\n',
  );
  append(
    join(space.dir, 'apps/server/src/story.stories.tsx'),
    'export const More = () => <span>More!</span>;\n',
  );
  append(join(space.dir, 'apps/server/src/decl.d.ts'), 'declare const other: unknown;\n');
  append(join(space.dir, 'apps/server/src/clean.ts'), 'export const kinds = ["c"] as const;\n');
  append(
    join(space.dir, 'tools/outside.ts'),
    'export const outsideToo = (v: unknown) => v as number;\n',
  );
  const web = join(space.dir, 'apps/web/src/new.test.ts');
  mkdirSync(dirname(web), { recursive: true });
  writeFileSync(web, 'export const ignored = (v: unknown) => v as string;\n');
  const done = check(space);
  assert.equal(done.status, 0, done.stderr);
  assert.equal(readFileSync(space.baseline, 'utf8'), baseline);
});

test('a new assertion in any reviewed tree is caught', () => {
  const space = workspace();
  assert.equal(record(space).status, 0);
  const web = join(space.dir, 'apps/web/src/screen.tsx');
  mkdirSync(dirname(web), { recursive: true });
  writeFileSync(web, 'export const shown = (value: unknown) => value as string;\n');
  const done = check(space);
  assert.equal(done.status, 1);
  assert.match(done.stderr, /apps\/web\/src\/screen\.tsx: as string at line 1/);
});

test('a documented exception allows the assertion, and needs a reason', () => {
  const space = workspace();
  assert.equal(record(space).status, 0);
  append(
    join(space.dir, 'apps/server/src/clean.ts'),
    'export const counted = () => value as number;\n',
  );
  assert.equal(check(space).status, 1);
  const exceptions = [
    {
      file: 'apps/server/src/clean.ts',
      assertion: 'as number',
      reason: 'A documented reason for the boundary.',
    },
  ];
  const allowed = workspace(exceptions);
  assert.equal(record(allowed).status, 0);
  append(
    join(allowed.dir, 'apps/server/src/clean.ts'),
    'export const counted = () => value as number;\n',
  );
  const passed = check(allowed);
  assert.equal(passed.status, 0, passed.stderr);
  const baseline = JSON.parse(readFileSync(allowed.baseline, 'utf8'));
  assert.deepEqual(baseline['apps/server/src/clean.ts'], { 'as string': 1, 'row!': 1 });
  const unreasoned = workspace([
    { file: 'apps/server/src/clean.ts', assertion: 'as number', reason: ' ' },
  ]);
  const failed = check(unreasoned);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /every exception needs file, assertion and a reason/);
  const wrongFile = workspace([
    { file: 'apps/web/src/other.ts', assertion: 'as number', reason: 'x' },
  ]);
  assert.equal(record(wrongFile).status, 0);
  append(
    join(wrongFile.dir, 'apps/server/src/clean.ts'),
    'export const counted = () => value as number;\n',
  );
  assert.equal(check(wrongFile).status, 1);
});

test('the committed baseline matches this repository', () => {
  const done = spawnSync(process.execPath, [script], { encoding: 'utf8', cwd: root });
  assert.equal(done.status, 0, done.stderr);
});

test('a new assertion after an instantiation expression or a postfix ! fails with its line', () => {
  const space = workspace();
  assert.equal(record(space).status, 0);
  append(
    join(space.dir, 'apps/server/src/punctuated.ts'),
    'export const again = identity<number> as (one: number) => number;\n' +
      'export const bang = value! as number;\n',
  );
  const done = check(space);
  assert.equal(done.status, 1);
  assert.match(
    done.stderr,
    /apps\/server\/src\/punctuated\.ts: as \(one: number\) => number at line 10/,
  );
  assert.match(done.stderr, /apps\/server\/src\/punctuated\.ts: as number at line 11/);
});

test('JSX text and attribute names are not assertions, but an expression container is', () => {
  assert.deepEqual(assertionsOf('<p>Use this as example</p>', { jsx: true }), []);
  assert.deepEqual(assertionsOf('<p>Hello! {name}</p>', { jsx: true }), []);
  assert.deepEqual(assertionsOf('<X as={value} />', { jsx: true }), []);
  assert.deepEqual(assertionsOf('<p>{value as string}</p>', { jsx: true }), ['as string']);
  assert.deepEqual(assertionsOf('<p>{row!.id}</p>', { jsx: true }), ['row!']);
  const space = workspace();
  const done = record(space);
  assert.equal(done.status, 0, done.stderr);
  const baseline = JSON.parse(readFileSync(space.baseline, 'utf8'));
  assert.equal(baseline['apps/web/src/view.tsx'], undefined);
  append(
    join(space.dir, 'apps/web/src/view.tsx'),
    'export const Strong = ({ value }: { value: unknown }) => <strong>{value as string}</strong>;\n',
  );
  const failed = check(space);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /apps\/web\/src\/view\.tsx: as string at line 9/);
});

test('a regex literal after a closing paren or block is not scanned as code', () => {
  const source = 'if (ok) /value as Fake/.test(input);\nif (ok) {} /value as Fake/.test(input);\n';
  assert.deepEqual(assertionsOf(source), []);
  assert.equal(assertionsOf('const half = (total) / count;').length, 0);
  assert.equal(assertionsOf('const scaled = { a: 1 } / 2;').length, 0);
  assert.deepEqual(assertionsOf('if (ok) /value/.test(input) ? (v as string) : "";'), [
    'as string',
  ]);
});

test('a new assertion with the same key above an old one names every occurrence line', () => {
  const space = workspace();
  assert.equal(record(space).status, 0);
  const path = join(space.dir, 'apps/server/src/clean.ts');
  writeFileSync(
    path,
    `export const above = (value: unknown) => value as string;\n${readFileSync(path, 'utf8')}`,
  );
  const done = check(space);
  assert.equal(done.status, 1);
  assert.match(
    done.stderr,
    /apps\/server\/src\/clean\.ts: as string at lines 1, 2 \(1 over baseline\)/,
  );
});

test('a non-null assertion after an instantiation expression is counted', () => {
  assert.deepEqual(assertionsOf('const f = identity<string>!;'), ['identity<...>!']);
  const space = workspace();
  assert.equal(record(space).status, 0);
  append(
    join(space.dir, 'apps/server/src/punctuated.ts'),
    'export const otherInstantiated = identity<number>!;\n',
  );
  const done = check(space);
  assert.equal(done.status, 1);
  assert.match(
    done.stderr,
    /apps\/server\/src\/punctuated\.ts: identity<\.\.\.>! at lines 6, 10 \(1 over baseline\)/,
  );
});

test('a function expression body is not a statement block', () => {
  assert.deepEqual(assertionsOf('const x = function () {} / 2; const y = value as T;'), ['as T']);
  assert.deepEqual(assertionsOf('const x = function named() {} / 2; const y = value as T;'), [
    'as T',
  ]);
  assert.deepEqual(assertionsOf('const x = class {} / 2; const y = value as T;'), ['as T']);
  assert.deepEqual(assertionsOf('const x = class A {} / 2; const y = value as T;'), ['as T']);
  assert.deepEqual(assertionsOf('class A { method() {} } /value as Fake/.test(x);'), []);
  assert.deepEqual(assertionsOf('function f() {} /value as Fake/.test(input);'), []);
  assert.deepEqual(
    assertionsOf('function f() {} /value as Fake/.test(input); const y = value as T;'),
    ['as T'],
  );
  assert.deepEqual(assertionsOf('export default function f() {} /value as Fake/.test(x);'), []);
  assert.deepEqual(assertionsOf('const x = async function () {} / 2; const y = value as T;'), [
    'as T',
  ]);
  assert.deepEqual(assertionsOf('const x = function* () {} / 2; const y = value as T;'), ['as T']);
  assert.deepEqual(
    assertionsOf('const x = async function* named() {} / 2; const y = value as T;'),
    ['as T'],
  );
  assert.deepEqual(assertionsOf('async function f() {} /value as Fake/.test(input);'), []);
  assert.deepEqual(assertionsOf('function* g() {} /value as Fake/.test(input);'), []);
  assert.deepEqual(assertionsOf('async function* g() {} /value as Fake/.test(input);'), []);
  assert.deepEqual(assertionsOf('class X extends Y {} /value as Fake/.test(input);'), []);
  assert.deepEqual(assertionsOf('class X extends mixin(Y) {} /value as Fake/.test(input);'), []);
  assert.deepEqual(assertionsOf('const c = class extends mixin(Y) {} / 2; const y = value as T;'), [
    'as T',
  ]);
  assert.deepEqual(assertionsOf('class X extends Y<Z> {} /value as Fake/.test(input);'), []);
  assert.deepEqual(assertionsOf('class X extends a.b.C {} /value as Fake/.test(input);'), []);
  assert.deepEqual(
    assertionsOf('class X extends a.b.C {} /value as Fake/.test(input); const y = value as T;'),
    ['as T'],
  );
  assert.deepEqual(assertionsOf('const c = class X extends a.b.C {} / 2; const y = value as T;'), [
    'as T',
  ]);
  assert.deepEqual(assertionsOf('class X {} /value as Fake/.test(input);'), []);
  assert.deepEqual(assertionsOf('export class X {} /value as Fake/.test(input);'), []);
  assert.deepEqual(assertionsOf('class X<T> {} /value as Fake/.test(input);'), []);
  assert.deepEqual(assertionsOf('class X<T> {} /"/; const y = value as T;'), ['as T']);
  assert.deepEqual(assertionsOf('export class X<T> {} /value as Fake/.test(input);'), []);
  assert.deepEqual(assertionsOf('class X<T> extends Y {} /value as Fake/.test(input);'), []);
  assert.deepEqual(assertionsOf('class X<T extends A> {} /value as Fake/.test(input);'), []);
  assert.deepEqual(
    assertionsOf('class X<T extends A<B>> extends Y<Z> {} /value as Fake/.test(input);'),
    [],
  );
  assert.deepEqual(
    assertionsOf('class X<T> implements A<B>, C {} /value as Fake/.test(input);'),
    [],
  );
  assert.deepEqual(
    assertionsOf('export class X<T> implements A, B { m() {} } /value as Fake/.test(input);'),
    [],
  );
  assert.deepEqual(assertionsOf('class X extends Y<A, B> {} /value as Fake/.test(input);'), []);
  assert.deepEqual(assertionsOf('class X extends Y<A, B> {}\n"/";\nconst y = value as T;'), [
    'as T',
  ]);
  assert.deepEqual(assertionsOf('class X extends a.b.C<D, E> {} /value as Fake/.test(input);'), []);
  assert.deepEqual(
    assertionsOf('class X extends Y<A, B> implements Z {} /value as Fake/.test(input);'),
    [],
  );
  assert.deepEqual(
    assertionsOf('class X extends Y<A, B> implements Z<C, D> {} /value as Fake/.test(input);'),
    [],
  );
  assert.deepEqual(assertionsOf('const c = class extends Y<A, B> {} / 2; const y = value as T;'), [
    'as T',
  ]);
  assert.deepEqual(
    assertionsOf('const c = class X extends obj.class {} / 2; const y = value as T;'),
    ['as T'],
  );
  assert.deepEqual(
    assertionsOf('const c = class X extends obj?.class {} / 2; const y = value as T;'),
    ['as T'],
  );
  assert.deepEqual(
    assertionsOf('const c = class X extends obj.class {} /value as Fake/.test(input);'),
    ['as Fake'],
  );
  assert.deepEqual(assertionsOf('const c = class<T> {} /value as Fake/.test(input);'), ['as Fake']);
  assert.deepEqual(assertionsOf('const c = class<T> {} / 2; const y = value as T;'), ['as T']);
  assert.deepEqual(assertionsOf('const f = function<T>() {} / 2; const y = value as T;'), ['as T']);
  assert.deepEqual(assertionsOf('function f<T>() {} /value as Fake/.test(input);'), []);
  assert.deepEqual(assertionsOf('class X<T> extends Y {}\n"/";\nconst y = value as T;'), ['as T']);
  assert.deepEqual(
    assertionsOf('class X<T> extends Y {}\n<div>Use this as example</div>;', { jsx: true }),
    [],
  );
  assert.deepEqual(assertionsOf('class X extends obj["a"] {} /value as Fake/.test(input);'), []);
  assert.deepEqual(
    assertionsOf('const c = class X extends obj["a"] {} / 2; const y = value as T;'),
    ['as T'],
  );
  assert.deepEqual(
    assertionsOf('class X extends Y implements Z<W> {} /value as Fake/.test(input);'),
    [],
  );
  assert.deepEqual(
    assertionsOf('const c = class X implements Z<W> {} / 2; const y = value as T;'),
    ['as T'],
  );
  assert.deepEqual(assertionsOf('const c = class {}\nif (x) {} /value as Fake/.test(input);'), []);
  assert.deepEqual(
    assertionsOf('const c = class {}\nfunction f() {} /value as Fake/.test(s);'),
    [],
  );
  assert.deepEqual(assertionsOf('const c = class {}\nfunction f() {} /"/; const x = value as T;'), [
    'as T',
  ]);
  assert.deepEqual(assertionsOf('const x = async\nfunction f() {} /value as Fake/.test(s);'), []);
  assert.deepEqual(assertionsOf('const x = async\nfunction f() {} /"/;\nconst y = value as T;'), [
    'as T',
  ]);
  const space = workspace();
  assert.equal(record(space).status, 0);
  append(
    join(space.dir, 'apps/server/src/safe-regex.ts'),
    'export function declared() {} /value as Fake/.test(ratio);\n' +
      'export const holder = class {}\n' +
      'if (ratio) {} /value as Fake/.test(ratio);\n' +
      'function later() {} /"/;\n' +
      'const pending = async\n' +
      'function afterAsync() {} /value as Fake/.test(ratio);\n' +
      'export const after = ratio as number;\n',
  );
  const done = check(space);
  assert.equal(done.status, 1);
  assert.match(done.stderr, /apps\/server\/src\/safe-regex\.ts: as number at line 16/);
  assert.doesNotMatch(done.stderr, /as Fake/);
});

test('ternary, reserved-word property and prefix negation cases are classified correctly', () => {
  assert.deepEqual(assertionsOf('const picked = flag ? row! : other;'), ['row!']);
  assert.deepEqual(assertionsOf('const x = obj.default!; const y = obj.delete!;'), [
    'obj.default!',
    'obj.delete!',
  ]);
  assert.equal(assertionsOf('if (x) !y; while (x) !y; for (;;) !y;').length, 0);
  const space = workspace();
  assert.equal(record(space).status, 0);
  writeFileSync(
    join(space.dir, 'apps/server/src/more.ts'),
    `export const picked = (flag: boolean, row: { id: string } | undefined, other: { id: string }) =>
  flag ? row!.id : other.id;
export const reserved = (obj: { delete: () => string }) => obj.delete!();
export const prefix = (x: boolean) => { if (x) !x; };
export const ratio = class {} / 2;
export const cast = value as T;
`,
  );
  const done = check(space);
  assert.equal(done.status, 1);
  assert.match(done.stderr, /apps\/server\/src\/more\.ts: obj\.delete! at line 3/);
  assert.match(done.stderr, /apps\/server\/src\/more\.ts: row! at line 2/);
  assert.match(done.stderr, /apps\/server\/src\/more\.ts: as T at line 6/);
  assert.doesNotMatch(done.stderr, /more\.ts: x!/);
});

test('the lexer classifies regex, division and assertion boundaries across heritages and JSX', () => {
  // A token that ends an expression divides a following `/`, so an assertion after the operand
  // is still seen and a regex-looking run inside the expression is never swallowed.
  const division = [
    ['identifier', 'value', []],
    ['number', '1', []],
    ['string', '"s"', []],
    ['template', '`t`', []],
    ['regex literal', '/value as Fake/', []],
    ['call parenthesis', 'f()', []],
    ['index bracket', 'items[0]', []],
    ['object expression brace', '{ a: 1 }', []],
    ['grouped object expression', '({ a: 1 })', []],
    ['function expression', 'function () {}', []],
    ['class expression', 'class {}', []],
    ['instantiation angle', 'identity<string>', []],
    ['postfix non-null', 'row!', ['row!']],
    ['increment', 'count++', []],
  ];
  for (const [name, expression, own] of division) {
    assert.deepEqual(
      assertionsOf(`const half = ${expression} / 2; const after = value as T;`),
      [...own, 'as T'],
      name,
    );
  }

  // Contexts where `/` starts a regular expression, so a fake assertion inside it is not counted.
  const regexes = [
    ['start of file', '/value as Fake/.test(input);'],
    ['assignment', 'const r = /value as Fake/.test(input);'],
    ['return', 'function f() { return /value as Fake/.test(input); }'],
    ['operator', 'const r = a + /value as Fake/.test(input);'],
    ['open paren', 'const r = (/value as Fake/.test(input));'],
    ['comma', 'f(a, /value as Fake/);'],
    ['arrow', 'const f = () => /value as Fake/.test(input);'],
    ['prefix negation', 'const ok = !/value as Fake/.test(input);'],
    ['typeof', 'const t = typeof /value as Fake/;'],
    ['semicolon', 'const a = 1; /value as Fake/.test(input);'],
    ['if condition', 'if (x) /value as Fake/.test(input);'],
    ['for condition', 'for (;;) /value as Fake/.test(input);'],
    ['block close', 'if (x) {} /value as Fake/.test(input);'],
    ['class declaration', 'class X {} /value as Fake/.test(input);'],
    ['generic class declaration', 'class X extends Y<A, B> {} /value as Fake/.test(input);'],
    ['function declaration', 'function f() {} /value as Fake/.test(input);'],
    ['async function declaration', 'async function f() {} /value as Fake/.test(input);'],
    ['interface', 'interface X {} /value as Fake/.test(input);'],
    ['interface with heritage', 'interface X extends Y<A, B> {} /value as Fake/.test(input);'],
    ['export interface', 'export interface X {} /value as Fake/.test(input);'],
    ['enum', 'enum X {} /value as Fake/.test(input);'],
    ['namespace', 'namespace X {} /value as Fake/.test(input);'],
    ['qualified namespace', 'namespace A.B {} /value as Fake/.test(input);'],
    ['module', 'module X {} /value as Fake/.test(input);'],
    ['string module', 'module "x" {} /value as Fake/.test(input);'],
    ['declare namespace', 'declare namespace X {} /value as Fake/.test(input);'],
    ['declare module', 'declare module "x" {} /value as Fake/.test(input);'],
    ['type alias object', 'type X = {} /value as Fake/.test(input);'],
    ['generic type alias object', 'type X<T> = {} /value as Fake/.test(input);'],
    ['export type alias', 'export type X = {} /value as Fake/.test(input);'],
    ['abstract class', 'abstract class X {} /value as Fake/.test(input);'],
    [
      'heritage generic comma',
      'class X extends Y<A, B> implements Z {} /value as Fake/.test(input);',
    ],
    ['heritage comparison in call', 'class X extends mixin(a > b) {} /value as Fake/.test(input);'],
  ];
  for (const [name, source] of regexes) {
    assert.deepEqual(assertionsOf(source), [], name);
  }

  // A regex after a declaration body does not swallow the following statement.
  for (const [name, source, expected] of [
    ['interface line', 'interface X {}\n"/";\nconst y = value as T;', ['as T']],
    ['enum line', 'enum X {}\n"/";\nconst y = value as T;', ['as T']],
    ['namespace line', 'namespace X {}\n"/";\nconst y = value as T;', ['as T']],
    ['class line', 'class X extends Y<A, B> {}\n"/";\nconst y = value as T;', ['as T']],
    ['function line', 'function f() {}\n"/";\nconst y = value as T;', ['as T']],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }

  // JSX closing tags end an expression and are values a non-null assertion can follow.
  for (const [name, source, expected] of [
    ['self-closing as', 'const x = <div /> as HTMLElement;', ['as HTMLElement']],
    ['grouped self-closing as', 'const x = (<div />) as HTMLElement;', ['as HTMLElement']],
    ['self-closing bang', 'const x = <div />!;', ['<jsx>!']],
    ['closing tag as', 'const x = <div></div> as HTMLElement;', ['as HTMLElement']],
    ['nested closing tag as', 'const x = <div><span /></div> as HTMLElement;', ['as HTMLElement']],
    ['jsx text', 'const x = <p>Use this as example!</p>;', []],
    ['jsx expression', 'const x = <p>{row!.id}</p>;', ['row!']],
    ['non-ascii jsx tag text', 'declare const é: any;\nconst x = <é>Use as example!</é>;', []],
    [
      'non-ascii jsx tag with attribute',
      'declare const é: any;\nconst x = <é title="as example!">Use as example!</é>;',
      [],
    ],
    [
      'non-ascii jsx self-closing tag',
      'declare const é: any; const v: any;\nconst x = <é />; const y = v as string;',
      ['as string'],
    ],
    ['ascii jsx tag text control', 'declare const E: any;\nconst x = <E>Use as example!</E>;', []],
    ['jsx fragment text control', 'const x = <>Use as example!</>;', []],
    [
      'assertion inside a non-ascii jsx expression control',
      'declare const é: any; declare const v: any;\nconst x = <é>{v as string}</é>;',
      ['as string'],
    ],
    [
      'assertion inside a nested non-ascii jsx element control',
      'declare const v: any;\nconst x = <é><span>{v as number}</span></é>;',
      ['as number'],
    ],
  ]) {
    assert.deepEqual(assertionsOf(source, { jsx: true }), expected, name);
  }

  // A postfix `!` after an expression-closing `}` is a non-null assertion.
  for (const [name, source, expected] of [
    ['object expression', 'const x = { a: 1 }!;', ['{...}!']],
    ['anonymous function expression', 'const x = function () {}!;', ['function{...}!']],
    ['named function expression', 'const x = function named() {}!;', ['function{...}!']],
    ['anonymous class expression', 'const x = class {}!;', ['class{...}!']],
    ['named class expression', 'const x = class Named {}!;', ['class{...}!']],
    [
      'object expression then division',
      'const x = { a: 1 }! / 2 as number;',
      ['{...}!', 'as number'],
    ],
    [
      'function expression then division',
      'const x = function () {}! / 2 as number;',
      ['function{...}!', 'as number'],
    ],
    [
      'class expression then division',
      'const x = class {}! / 2 as number;',
      ['class{...}!', 'as number'],
    ],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }

  // A postfix `!` divides a following `/`; a prefix `!` leaves it a regex literal.
  for (const [name, source, expected] of [
    ['postfix bang division', 'const half = total! / 2 as number;', ['total!', 'as number']],
    ['two postfix bangs', 'const half = a! / b!;', ['a!', 'b!']],
    ['grouped postfix bangs', 'const x = (a! / b!) as number;', ['a!', 'b!', 'as number']],
    ['grouped postfix bang', 'const x = (a!) / 2 as number;', ['a!', 'as number']],
    ['prefix negation regex', 'const ok = !/value as Fake/.test(input);', []],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }

  // Generic heritage commas, member-name keywords and comparisons in arguments stay in the head.
  for (const [name, source, expected] of [
    ['generic extends', 'class X extends Y<A, B> {} /value as Fake/.test(input);', []],
    ['generic extends line', 'class X extends Y<A, B> {}\n"/";\nconst y = value as T;', ['as T']],
    [
      'deep member generic extends',
      'class X extends a.b.C<D, E> {} /value as Fake/.test(input);',
      [],
    ],
    [
      'generic extends implements',
      'class X extends Y<A, B> implements Z {} /value as Fake/.test(input);',
      [],
    ],
    [
      'generic both',
      'class X extends Y<A, B> implements Z<C, D> {} /value as Fake/.test(input);',
      [],
    ],
    [
      'class expression generic extends',
      'const c = class extends Y<A, B> {} / 2; const y = value as T;',
      ['as T'],
    ],
    [
      'dotted class property',
      'const c = class X extends obj.class {} / 2; const y = value as T;',
      ['as T'],
    ],
    [
      'optional dotted class property',
      'const c = class X extends obj?.class {} / 2; const y = value as T;',
      ['as T'],
    ],
    ['comparison in mixin arg', 'class X extends mixin(a > b) {} /value as Fake/.test(input);', []],
    [
      'class expression comparison',
      'const c = class extends mixin(a > b) {} / 2; const y = value as T;',
      ['as T'],
    ],
    ['generic mixin call', 'class X extends mixin<A, B>(x) {} /value as Fake/.test(input);', []],
    [
      'member generic base',
      'class X extends mixin(x).Base<A, B> {} /value as Fake/.test(input);',
      [],
    ],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }
});

test('generic type arguments, template-literal types, member control names and ASI are classified', () => {
  // Type arguments may hold any type, including arrow and object literal types.
  for (const [name, source, expected] of [
    ['arrow type arg as', 'export const cast = identity<() => string> as unknown;', ['as unknown']],
    ['arrow type arg bang', 'export const present = identity<() => string>!;', ['identity<...>!']],
    [
      'object type arg as',
      'export const objectCast = identity<{ value: string }> as unknown;',
      ['as unknown'],
    ],
    [
      'arrow returning object type arg',
      'export const mixed = identity<(x: number) => { a: string }> as unknown;',
      ['as unknown'],
    ],
    [
      'nested generic type arg',
      'export const nested = identity<Map<string, number>> as unknown;',
      ['as unknown'],
    ],
    ['plain type arg as', 'export const cast = identity<string> as unknown;', ['as unknown']],
    ['template type argument', `const w = foo<\`a\${T}b\`> as unknown;`, ['as unknown']],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }

  // A template literal type in assertion position is a type; expression templates are scanned.
  for (const [name, source, options, expected] of [
    ['template type as', `const w = x as \`\${number}px\`;`, {}, [`as \`\${number}px\``]],
    [
      'template type in tsx expression',
      `const V = () => <div>{raw as \`\${number}px\`}</div>;`,
      { jsx: true },
      [`as \`\${number}px\``],
    ],
    [
      'template type two holes',
      `const w = x as \`\${foo} \${bar}\`;`,
      {},
      [`as \`\${foo} \${bar}\``],
    ],
    ['plain template type', 'const w = x as `plain`;', {}, ['as `plain`']],
    ['template expression inner assertion', `const w = \`\${value as T}px\`;`, {}, ['as T']],
    ['template expression only hole', `const w = \`\${value as T}\`;`, {}, ['as T']],
  ]) {
    assert.deepEqual(assertionsOf(source, options), expected, name);
  }

  // `.catch` and `.with` are method calls, not control statements.
  for (const [name, source, expected] of [
    ['catch member bang', 'p.catch(() => 1)!.value;', ['p.catch(...)!']],
    ['with member bang', 'const v = cache.with(k)!.value;', ['cache.with(...)!']],
    ['catch member division', 'const n = p.catch(() => 1) / 2 as number;', ['as number']],
    ['catch member division line', 'p.catch(() => 1) / 2; const y = value as T;', ['as T']],
    ['real catch block', 'try {} catch (e) {} /value as Fake/.test(input);', []],
    ['real if condition', 'if (x) /value as Fake/.test(input);', []],
    ['real with statement', 'with (obj) {} /value as Fake/.test(input);', []],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }

  // `for await`, `const enum` and `declare global` end statements before a regex.
  for (const [name, source, expected] of [
    ['for await regex', 'for await (const x of xs) /value as Fake/.test(input);', []],
    ['for await negation', 'for await (const x of xs) !done;', []],
    ['for await block', 'for await (const x of xs) {} /value as Fake/.test(input);', []],
    ['const enum', 'const enum X { A } /value as Fake/.test(input);', []],
    ['declare const enum', 'declare const enum X { A } /value as Fake/.test(input);', []],
    ['declare global', 'declare global {} /value as Fake/.test(input);', []],
    ['declare global line', 'declare global {}\n"/";\nconst y = value as T;', ['as T']],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }

  // A `!` that starts a line is prefix negation of the next statement, not postfix.
  for (const [name, source, expected] of [
    ['asi newline bang', 'const a = foo()\n!bar;', []],
    ['asi newline after member', 'const a = row.id\n!flag;', []],
    ['same line postfix bang', 'const a = foo()!;', ['foo(...)!']],
    ['same line bang division', 'const a = foo()! / 2 as number;', ['foo(...)!', 'as number']],
    ['asi newline prefix regex', 'const a = foo()\n!/value as Fake/.test(input);', []],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }
});

test('`of` divides as an identifier and starts a regex only in a for-of header', () => {
  for (const [name, source, expected] of [
    ['of divides', 'const x = of / 2 as number;', ['as number']],
    ['of divides before next statement', 'const y = of / 2; const z = value as T;', ['as T']],
    ['declared of divides', 'const of = 8; export const half = of / 2 as number;', ['as number']],
    ['member of divides', 'const x = obj.of / 2 as number;', ['as number']],
    ['of identifier ends statement before regex', 'const ok = of; /value as Fake/.test(x);', []],
    ['of argument division', 'foo(of / 2); /value as Fake/.test(x);', []],
    ['of in for initializer', 'for (let i = of / 2; i < 1; i++) {}', []],
    [
      'of in for initializer before assertion',
      'for (let i = of / 2; i < 1; i++) { const y = value as T; }',
      ['as T'],
    ],
    ['for-of regex', 'for (const x of /value as Fake/) {}', []],
    [
      'for-of regex before assertion',
      'for (const x of /value as Fake/) { const y = value as T; }',
      ['as T'],
    ],
    ['for-await-of regex', 'for await (const x of /value as Fake/) {}', []],
    ['for-of array pattern regex', 'for (const [a, b] of /value as Fake/) {}', []],
    ['for-of object pattern regex', 'for (const { a } of /value as Fake/) {}', []],
    ['for-of identifier iterable', 'for (const x of of / 2) {}', []],
    ['for-of iterable then regex', 'for (const x of xs) /value as Fake/.test(input);', []],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }
});

test('mapped-type key remapping and definite assignments are not assertions', () => {
  for (const [name, source, expected] of [
    [
      'template remap type',
      `export type Getters<T> = { [K in keyof T as \`get\${string & K}\`]: () => T[K] };`,
      [],
    ],
    [
      'non-template remap type',
      "export type G<T> = { [K in keyof T as Exclude<K, 'a'>]: T[K] };",
      [],
    ],
    [
      'readonly optional remap type',
      "export type G<T> = { readonly [K in keyof T as Exclude<K, 'a'>]?: T[K] };",
      [],
    ],
    [
      'required remap type',
      "export type G<T> = { [K in keyof T as Exclude<K, 'a'>]-?: T[K] };",
      [],
    ],
    ['indexed assertion stays', 'const r = obj[key as K];', ['as K']],
    [
      'indexed template assertion stays',
      `const r = obj[key as \`a\${string}\`];`,
      [`as \`a\${string}\``],
    ],
    ['parenthesized assertion stays', 'const r = (a as T);', ['as T']],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }

  for (const [name, source, expected] of [
    ['switch case non-null', 'switch (v) { case x!: break; }', ['x!']],
    ['switch case member non-null', 'switch (v) { case a.b!: break; }', ['a.b!']],
    ['switch case assertion', 'switch (v) { case x! as T: break; }', ['x!', 'as T']],
    ['switch case ternary', 'switch (v) { case cond ? x! : y: break; }', ['x!']],
    ['let definite assignment', 'let x!: number;', []],
    ['second declarator', 'let a = 1, b!: number;', []],
    ['const definite assignment', 'const x!: number = 1;', []],
    ['var definite assignment', 'var y!: string;', []],
    ['parameter definite assignment', 'function f(x!: T) {}', []],
    ['arrow parameter definite assignment', 'const f = (x!: T): void => {};', []],
    ['class property definite assignment', 'class C { a!: number; }', []],
    ['private class property', 'class C { private a!: number; }', []],
    ['second class property', 'class C { readonly a!: number; b!: string; }', []],
    ['interface property', 'interface I { a!: number }', []],
    ['for initializer definite assignment', 'for (let x!: T; ; ) {}', []],
    ['ternary consequent assertion', 'const y = cond ? x! : other;', ['x!']],
    ['ternary in parentheses', 'const y = (cond ? x! : other)!;', ['x!', '(...)!']],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }
});

test('angle-bracket assertions with template-literal types are counted', () => {
  for (const [name, source, expected] of [
    ['plain angle assertion', 'const cast = <string>value;', ['as string']],
    ['template angle assertion', `const cast = <\`a\${string}b\`>value;`, [`as \`a\${string}b\``]],
    [
      'number template angle assertion',
      `const cast = <\`\${number}px\`>value;`,
      [`as \`\${number}px\``],
    ],
    [
      'union of template angle assertions',
      `const cast = <\`a\${string}b\` | \`c\${number}\`>value;`,
      [`as \`a\${string}b\` | \`c\${number}\``],
    ],
    [
      'template and number union angle assertion',
      `const cast = <\`a\${string}b\` | number>value;`,
      [`as \`a\${string}b\` | number`],
    ],
    [
      'parenthesized template angle assertion',
      `const cast = (<\`a\${string}b\`>value);`,
      [`as \`a\${string}b\``],
    ],
    ['template as assertion', `const cast = value as \`a\${string}b\`;`, [`as \`a\${string}b\``]],
    [
      'template union as assertion',
      `const cast = value as \`a\${string}b\` | number;`,
      [`as \`a\${string}b\` | number`],
    ],
    ['comparison of template', `const x = a < \`x\${y}\` > z;`, []],
    ['comparison of plain template', 'const x = a < `x` > z;', []],
    ['template literal expression', `const x = \`<a>\${y}</a>\`;`, []],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }
  assert.deepEqual(assertionsOf('const el = <div>`x`</div>;', { jsx: true }), []);

  const space = workspace();
  assert.equal(record(space).status, 0);
  append(
    join(space.dir, 'apps/server/src/clean.ts'),
    `export const cast = <\`a\${string}b\`>value;\n`,
  );
  const done = check(space);
  assert.equal(done.status, 1);
  assert.match(done.stderr, /as `a\$\{string\}b`/);
});

test('shift operators and comparisons are not angle-bracket assertions', () => {
  for (const [name, source, expected] of [
    [
      'shift in arrow body',
      'export const compare = (a: number, b: number, c: number) => a << b > c;',
      [],
    ],
    ['shift in mask', 'const mask = 1 << bits > 0;', []],
    ['shift with member', 'const x = a << b.c > d;', []],
    ['shift in call', 'f(a << b > c);', []],
    ['shift assignment', 'x <<= 1;', []],
    ['right shift comparison', 'const y = a >> b > c;', []],
    ['less-or-equal comparison', 'const s = a <= b > c;', []],
    ['greater-or-equal comparison', 'const s = a >= b > c;', []],
    ['less-than comparison', 'const z = a < b > c;', []],
    ['nested generic type', 'type N = Array<Array<number>>;', []],
    ['nested generic map', 'let m: Map<string, Array<number>>;', []],
    ['angle assertion stays', 'const cast = <string>value;', ['as string']],
    [
      'template angle assertion stays',
      `const cast = <\`a\${string}b\`>value;`,
      [`as \`a\${string}b\``],
    ],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }
});

test('generic arrow angle assertions are spaced and only spaced', () => {
  for (const [name, source, expected] of [
    [
      'spaced generic arrow angle assertion',
      'declare const identity: unknown;\nconst cast = < <T>(x: T) => T>identity;',
      ['as <T>(x: T) => T'],
    ],
    [
      'unspaced shift is not an assertion',
      'declare const identity: unknown;\nconst cast = <<T>(x: T) => T>identity;',
      [],
    ],
    [
      'two type parameters',
      'const cast = < <T, U>(x: T, y: U) => T>identity;',
      ['as <T, U>(x: T, y: U) => T'],
    ],
    [
      'constraint on type parameter',
      'const cast = < <T extends string>(x: T) => T>identity;',
      ['as <T extends string>(x: T) => T'],
    ],
    [
      'default on type parameter',
      'const cast = < <T = number>(x: T) => T>identity;',
      ['as <T = number>(x: T) => T'],
    ],
    [
      'parenthesized generic arrow',
      'const cast = <(<T>(x: T) => T)>identity;',
      ['as (<T>(x: T) => T)'],
    ],
    [
      'generic arrow returning a generic arrow',
      'const cast = < <T>() => <U>(y: U) => T>identity;',
      ['as <T>() => <U>(y: U) => T'],
    ],
    [
      'generic arrow returning a generic call',
      'const cast = < <T>(x: T) => Promise<T>>identity;',
      ['as <T>(x: T) => Promise<T>'],
    ],
    ['shift comparison stays', 'const c = a << b > c;', []],
    ['plain generic arrow function stays', 'const g = <T>(x: T) => x;', []],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }

  const space = workspace();
  assert.equal(record(space).status, 0);
  append(
    join(space.dir, 'apps/server/src/clean.ts'),
    'declare const identity: unknown;\nexport const cast = < <T>(x: T) => T>identity;\n',
  );
  const done = check(space);
  assert.equal(done.status, 1);
  assert.match(done.stderr, /as <T>\(x: T\) => T/);
});

test('round 10: nested non-null, interface as member, switch case regex', () => {
  for (const [name, source, expected] of [
    [
      'double non-null assertion counts twice',
      'declare const x: any; export const a5 = x!!;',
      ['x!', 'x!!'],
    ],
    [
      'triple non-null assertion counts three times',
      'export const a6 = x!!!;',
      ['x!', 'x!!', 'x!!!'],
    ],
    ['prefix negations stay clean', 'const b = !x; const b2 = !!x;', []],
    ['prefix negation with postfix non-null', 'const b = !x!;', ['x!']],
    [
      'interface method named as after semicolonless property',
      'interface Adapter {\n  name: string\n  as(value: unknown): string\n}',
      [],
    ],
    [
      'type literal method named as after semicolonless property',
      'type Adapter = {\n  name: string\n  as(value: unknown): string\n}',
      [],
    ],
    [
      'interface method named as after semicolon',
      'interface Adapter {\n  name: string;\n  as(value: unknown): string\n}',
      [],
    ],
    [
      'class field before method named as with return type',
      "class Wrapper {\n  value = 1\n  as(): string { return '' }\n}",
      [],
    ],
    [
      'regex containing bang after switch case block',
      "export function a10(v: number) {\n  switch (v) {\n    case 1: {\n      break;\n    }\n    /a!/.test('x');\n  }\n}",
      [],
    ],
    [
      'regex after ternary case block',
      'switch (v) { case a ? b : c: { break; } /a!/.test(x); }',
      [],
    ],
    ['object literal after brace still divides', 'const y = { a: 1 } / 2;', []],
    [
      'assertion after object literal division still counted',
      'const x = { a: 1 } / 2 as number;',
      ['as number'],
    ],
    ['field assertion in class still counted', 'class C { x = y as (Foo) }', ['as (Foo)']],
    ['generic arrow test stays', 'const cast = < <T>(x: T) => T>identity;', ['as <T>(x: T) => T']],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }
});

test('mapped-type key remapping is told apart from computed object-literal keys', () => {
  for (const [name, source, expected] of [
    [
      'computed key with in operator',
      "const source = {};\nconst key = 'x';\nexport const result = { [key in source as any]: 1 };",
      ['as any'],
    ],
    ['computed key assertion', 'const o = { [a as any]: 1 };', ['as any']],
    [
      'nested computed key in object value',
      'const o = { a: { [key in source as any]: 1 } };',
      ['as any'],
    ],
    [
      'ternary object with computed key',
      'const o = cond ? { [key in source as any]: 1 } : {};',
      ['as any'],
    ],
    [
      'arrow returning object with computed key',
      'const f = () => ({ [key in source as any]: 1 });',
      ['as any'],
    ],
    ['index expression', 'const v = arr[key as K];', ['as K']],
    ['call argument', 'const v = f(a as T);', ['as T']],
    [
      'minus readonly mapped remap',
      `type M = { -readonly [K in keyof T as \`x\${K & string}\`]?: T[K] };`,
      [],
    ],
    ['plus readonly mapped remap', 'type M = { +readonly [K in keyof T as K]: T[K] };', []],
    [
      'minus readonly excluded remap',
      "type M = { -readonly [K in keyof T as Exclude<K, 'a'>]?: T[K] };",
      [],
    ],
    ['readonly mapped remap', 'type M = { readonly [K in keyof T as K]: T[K] };', []],
    ['type alias mapped remap', "type M = { [K in keyof T as Exclude<K, 'a'>]: T[K] };", []],
    [
      'getter mapped remap',
      `export type Getters<T> = { [K in keyof T as \`get\${string & K}\`]: () => T[K] };`,
      [],
    ],
    [
      'parameter annotation mapped remap',
      "function f(x: { [K in keyof T as Exclude<K, 'a'>]: T[K] }) {}",
      [],
    ],
    ['let annotation mapped remap', `let v: { [K in keyof T as \`x\${K & string}\`]: T[K] };`, []],
    [
      'generic argument mapped remap',
      'const x: Record<string, { [K in keyof T as K]: T[K] }> = {};',
      [],
    ],
    ['union member mapped remap', 'type X = A | { [K in keyof T as K]: T[K] };', []],
    [
      'conditional branch mapped remap',
      'type X<T> = T extends string ? { [K in keyof T as K]: T[K] } : never;',
      [],
    ],
    ['class property annotation mapped remap', 'class C { a: { [K in keyof T as K]: T[K] }; }', []],
    [
      'interface member annotation mapped remap',
      'interface I extends J { a: { [K in keyof T as K]: T[K] } }',
      [],
    ],
    [
      'nested mapped remap',
      'type M2 = { [K in keyof T as K]: { [P in keyof K as P]: K[P] } };',
      [],
    ],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }

  const space = workspace();
  assert.equal(record(space).status, 0);
  append(
    join(space.dir, 'apps/server/src/clean.ts'),
    'export const result = { [key in source as any]: 1 };\n',
  );
  const done = check(space);
  assert.equal(done.status, 1);
  assert.match(done.stderr, /as any/);
});

test('template-literal types with braces and nested templates keep their full text', () => {
  for (const [name, source, expected] of [
    [
      'object type inside interpolation',
      `export const x = y as \`\${string & { __brand: "Id" }}\`;`,
      [`as \`\${string & { __brand: "Id" }}\``],
    ],
    [
      'nested template inside interpolation',
      `export const n = y as \`\${\`\${string}b\`}\`;`,
      [`as \`\${\`\${string}b\`}\``],
    ],
    [
      'conditional with nested template',
      `export const c = y as \`\${K extends string ? \`a\${K}\` : never}\`;`,
      [`as \`\${K extends string ? \`a\${K}\` : never}\``],
    ],
    ['control template type', `export const ctl = y as \`\${string}\`;`, [`as \`\${string}\``]],
    ['expression template still reports inner as', `const w = \`\${value as T}\`;`, ['as T']],
    ['plain template expression stays', `export const ok = \`\${string & { a: 1 }}\`;`, []],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }

  const space = workspace();
  assert.equal(record(space).status, 0);
  append(
    join(space.dir, 'apps/server/src/clean.ts'),
    `export const x = y as \`\${string & { __brand: "Id" }}\`;\n`,
  );
  const done = check(space);
  assert.equal(done.status, 1);
  assert.match(done.stderr, /as `\$\{string & \{ __brand: "Id" \}\}`/);
});

test('labelled blocks end statements before a regex while object values divide', () => {
  for (const [name, source, expected] of [
    [
      'labelled block before regex',
      'declare const input: string;\nlabel: {} /value as Fake/.test(input);',
      [],
    ],
    [
      'labelled block with ASI newline',
      'declare const input: string;\nlabel: { }\n/value as Fake/.test(input);',
      [],
    ],
    ['labelled block with body', 'label: { const a = 1; }\n/x as Fake/.test(s);', []],
    ['nested label before regex', 'outer: inner: { }\n/x as Fake/.test(s);', []],
    ['labelled block after if', 'if (cond) label: { }\n/x as Fake/.test(s);', []],
    ['labelled block after else', 'else label: { }\n/x as Fake/.test(s);', []],
    [
      'object value after a label keeps dividing',
      'const o = { label: {} };\no.label;\n/x as Fake/.test(s);',
      [],
    ],
    [
      'object value division reports the assertion',
      'const o = { label: {} } / 2 as number;',
      ['as number'],
    ],
    [
      'returned object property stays an expression',
      'function f() { return { label: {} }; }\n/x as Fake/.test(s);',
      [],
    ],
    [
      'ternary object values stay expressions',
      'const o = { a: cond ? { x: 1 } : { y: 2 } };\n/re/;',
      [],
    ],
    [
      'annotation type body stays a type',
      'let x: { a: number } = { a: 1 };\n/x as Fake/.test(s);',
      [],
    ],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }
});

test('angle assertions with object types, member methods named as and optional calls', () => {
  for (const [name, source, expected] of [
    [
      'object type with semicolons in angle assertion',
      'const x = <{ a: string; b: number }>y;',
      ['as {a: string; b: number}'],
    ],
    [
      'object type with commas in angle assertion',
      'const x = <{ a: string, b: number }>y;',
      ['as {a: string, b: number}'],
    ],
    [
      'object type union in angle assertion',
      'const x = <{ a: string; b: number } | null>y;',
      ['as {a: string; b: number} | null'],
    ],
    [
      'function type in angle assertion',
      'const x = <(a: string) => void>y;',
      ['as (a: string) => void'],
    ],
    ['static method named as', 'class C { static as(): void {} }', []],
    ['getter named as', 'class C { get as() { return 1; } }', []],
    ['setter named as', 'class C { set as(v: number) {} }', []],
    ['async method named as', 'class C { async as() {} }', []],
    [
      'public static async method named as',
      'class C { public static async as(): Promise<void> {} }',
      [],
    ],
    ['method named as without modifiers', 'class C { as(): void {} }', []],
    ['async method named as in object', 'const o = { async as() {} };', []],
    [
      'assertion after a member named as',
      'class C { static as(): void {} } const y = 1 as number;',
      ['as number'],
    ],
    [
      'assertion inside a generic member named as',
      'class C { static as<T>(): T { return 1 as T; } }',
      ['as T'],
    ],
    ['optional call with type arguments', 'const z = foo?.<string>();', []],
    ['optional call after an assertion', '(foo as any)?.<string>()', ['as any']],
    [
      'parenthesized arrow assertion',
      'const q = a as (x: number) => string;',
      ['as (x: number) => string'],
    ],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }

  const space = workspace();
  assert.equal(record(space).status, 0);
  append(
    join(space.dir, 'apps/server/src/clean.ts'),
    'export const x = <{ a: string; b: number }>y;\n',
  );
  const done = check(space);
  assert.equal(done.status, 1);
  assert.match(done.stderr, /as \{a: string; b: number\}/);
});

test('qualified type names and private member postfix keys keep their full text', () => {
  for (const [name, source, expected] of [
    ['dotted type name', 'const x = y as Foo.Bar;', ['as Foo.Bar']],
    ['dotted generic type name', 'const x = y as Foo.Bar<Baz>;', ['as Foo.Bar<Baz>']],
    ['three-part dotted type name', 'const x = y as A.B.C;', ['as A.B.C']],
    ['import type query', 'const x = y as typeof import("m").T;', ['as typeof import("m").T']],
    ['indexed type with dotted base', 'const x = y as Foo.Bar["baz"];', ['as Foo.Bar["baz"]']],
    ['array of dotted type', 'const x = y as Foo.Bar[];', ['as Foo.Bar[]']],
    ['union with dotted type', 'const x = y as Foo.Bar | null;', ['as Foo.Bar | null']],
    [
      'two assertions with dotted type',
      'const x = y as unknown as Foo.Bar;',
      ['as unknown', 'as Foo.Bar'],
    ],
    ['parenthesized dotted assertion', 'const q = (y as Foo.Bar).baz;', ['as Foo.Bar']],
    ['member chain assertion', 'const x = y as Foo.Bar;', ['as Foo.Bar']],
    ['private field postfix', 'class C { m() { this.#x!; } }', ['this.#x!']],
    ['private member postfix', 'class C { #x = 1; m() { o.#p!; } }', ['o.#p!']],
    ['reserved private member postfix', 'class C { m() { this.#default!; } }', ['this.#default!']],
    ['private definite assignment stays skipped', 'class C { #x!: number; }', []],
    [
      'nested private postfix in chain',
      'const z = Object.entries(this.#p)!.length;',
      ['Object.entries(...)!'],
    ],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }
});

test('numeric-literal angle-bracket assertions are counted without catching comparisons', () => {
  for (const [name, source, expected] of [
    ['integer angle assertion', 'const answer = <42>value;', ['as 42']],
    ['negative integer angle assertion', '<-1>value;', ['as -1']],
    ['positive integer angle assertion', '<+1>value;', ['as +1']],
    ['bigint angle assertion', '<1n>value;', ['as 1n']],
    ['float angle assertion', '<1.5>v;', ['as 1.5']],
    ['hex angle assertion', '<0x10>v;', ['as 0x10']],
    ['call after numeric angle assertion', '<42>(x);', ['as 42']],
    ['parenthesized numeric angle assertion', 'const x = (<42>value);', ['as 42']],
    ['comparison stays clean', 'const a = a < 42 > b;', []],
    ['mixed comparison stays clean', 'f(a < 42, b > c);', []],
    [
      'object angle assertion stays counted',
      '<{ a: string; b: number }>x;',
      ['as {a: string; b: number}'],
    ],
    ['string angle assertion stays counted', '<string>value;', ['as string']],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }

  const space = workspace();
  assert.equal(record(space).status, 0);
  append(join(space.dir, 'apps/server/src/clean.ts'), 'export const answer = <42>value;\n');
  const done = check(space);
  assert.equal(done.status, 1);
  assert.match(done.stderr, /as 42/);
});

test('angle assertions after control or block statements, function return types and member as', () => {
  for (const [name, source, expected] of [
    ['angle assertion after control condition', 'if (c) <string>x;', ['as string']],
    ['angle assertion after while condition', 'while (c) <number>y;', ['as number']],
    ['angle assertion after for loop', 'for (;;) {} <string>x;', ['as string']],
    ['angle assertion after try/catch', 'try {} catch {} <string>x;', ['as string']],
    [
      'angle assertion after function with return type',
      'function f(): void {}\n<string>x;',
      ['as string'],
    ],
    ['angle assertion after empty block', '{ } <string>x;', ['as string']],
    ['angle assertion after if block', 'if (c) { } <string>x;', ['as string']],
    ['angle assertion after function declaration', 'function f() {} <string>x;', ['as string']],
    [
      'angle assertion after typed function declaration',
      'function f(): number {} <string>x;',
      ['as string'],
    ],
    ['angle assertion after switch', 'switch (c) { default: break; } <string>x;', ['as string']],
    ['angle assertion after class', 'class K { m(): void {} } <string>x;', ['as string']],
    ['angle assertion after namespace', 'namespace N {} <string>x;', ['as string']],
    ['angle assertion after a semicolon', 'a; <string>x;', ['as string']],
    ['angle assertion after an arrow block', 'const f = () => {}; <string>x;', ['as string']],
    [
      'regex after function with return type',
      'function f(): void {} /value as Fake/.test(input);',
      [],
    ],
    [
      'regex after function with return type on next line',
      'function f(): void {}\n/a!b/.test(x);',
      [],
    ],
    ['regex after typed function declaration', 'function f(): string {}\n/a as B/.test(x);', []],
    [
      'regex after untyped function declaration',
      'function f() {} /value as Fake/.test(input);',
      [],
    ],
    ['method named as after another member', 'class C { foo() {} as() {} }', []],
    ['typed method named as after another member', 'class C { foo() {} as(): void {} }', []],
    ['two methods named as after members', 'class C { foo() {} as() {} bar() {} as() {} }', []],
    ['object method named as after another method', 'const o = { foo() {}, as() {} };', []],
    ['getter named as after another member', 'class C { foo() {} get as() { return 1; } }', []],
    ['static method named as after another member', 'class C { foo() {} static as() {} }', []],
    ['method named as after a field', 'class C { x: number; as() {} }', []],
    ['assertion in a class field initializer', 'class C { x = y as Foo; }', ['as Foo']],
    [
      'parenthesized assertion in a class field initializer',
      'class C { x = y as (A | B); }',
      ['as (A | B)'],
    ],
    [
      'assertion inside a typed function body',
      'function f(): void { const y = value as T; }',
      ['as T'],
    ],
    [
      'assertion after a function expression body',
      'const g = function (): void {} / 2; const y = value as T;',
      ['as T'],
    ],
    ['less-than expression stays clean', 'export const g = (a: number) => a < 1;', []],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }

  const space = workspace();
  assert.equal(record(space).status, 0);
  append(join(space.dir, 'apps/server/src/clean.ts'), 'if (c) <string>x;\n');
  const done = check(space);
  assert.equal(done.status, 1);
  assert.match(done.stderr, /as string/);
});

test('leading union/intersection angle assertions and semicolonless class field before as', () => {
  for (const [name, source, expected] of [
    [
      'leading union operator in angle assertion',
      'declare const value: unknown;\nexport const text = <| string>value;',
      ['as | string'],
    ],
    [
      'leading intersection operator in angle assertion',
      'const t = <& { a: string }>value;',
      ['as & {a: string}'],
    ],
    [
      'leading union with several members',
      'const t = <| string | number>value;',
      ['as | string | number'],
    ],
    ['lone union operator is not a type', 'const t = <|>value;', []],
    ['lone intersection operator is not a type', 'const t = <&>value;', []],
    ['logical or is not a leading union operator', 'const t = <|| string>value;', []],
    ['comparison with bars stays clean', 'const t = a < |b| > c;', []],
    ['as assertion with leading union operator', 'const t = value as | string;', ['as | string']],
    [
      'semicolonless field before method named as',
      'export class C {\n  value = 1\n  as() {}\n}',
      [],
    ],
    [
      'typed initialized field before method named as',
      'export class C {\n  value: number = 1\n  as() {}\n}',
      [],
    ],
    ['typed field before method named as', 'export class C {\n  value: number\n  as() {}\n}', []],
    ['modifier after semicolonless field', 'class C { x = 1\n async as() {} }', []],
    ['getter after semicolonless field', 'class C { x = 1\n get as() { return 1; } }', []],
    [
      'parenthesized type assertion in field still counted',
      'class C { x = y as (Foo) }',
      ['as (Foo)'],
    ],
    [
      'generic parenthesized type assertion in field still counted',
      'class C { x = y as (Foo<Bar>) }',
      ['as (Foo<Bar>)'],
    ],
    [
      'field assertion before method named as',
      'class C { x = y as (Foo)\n as() {} }',
      ['as (Foo)'],
    ],
    [
      'assertion in method body still counted',
      'class C { start() { this.x = y as (Foo); } }',
      ['as (Foo)'],
    ],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }

  const space = workspace();
  assert.equal(record(space).status, 0);
  append(
    join(space.dir, 'apps/server/src/clean.ts'),
    'export class C {\n  value = 1\n  as() {}\n}\n',
  );
  assert.equal(check(space).status, 0);
  append(
    join(space.dir, 'apps/server/src/clean.ts'),
    'declare const v: unknown;\nexport const text = <| string>v;\n',
  );
  const done = check(space);
  assert.equal(done.status, 1);
  assert.match(done.stderr, /as \| string/);
});

test('round 11: modified methods named as after an object-literal comma', () => {
  for (const [name, source, expected] of [
    ['getter named as after comma', 'const o = { a: 1, get as() { return 1 } };', []],
    ['setter named as after comma', 'const o = { a: 1, set as(v: number) {} };', []],
    ['async method named as after comma', 'const o = { a: 1, async as() {} };', []],
    ['getter named as after spread', 'const o = { ...a, get as() { return 1 } };', []],
    ['getter named as in nested object', 'const o = { x: { a: 1, get as() { return 1 } } };', []],
    ['first member getter named as', 'const o = { get as() { return 1 } };', []],
    ['unmodified method named as after comma', 'const o = { a: 1, as() {} };', []],
    ['generator named as after comma', 'const o = { a: 1, *as() {} };', []],
    ['getter named as after class member', 'class C { foo() {} get as() { return 1; } }', []],
    ['field assertion before comma stays', 'const o = { a: x as (Foo), b: 1 };', ['as (Foo)']],
    ['assertion in property named get stays', 'const o = { a: 1, get: x as (Foo) };', ['as (Foo)']],
    ['identifier named get before assertion stays', 'const v = get as (Foo);', ['as (Foo)']],
    ['call argument assertion stays', 'fn(a, get as (Foo));', ['as (Foo)']],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }

  const space = workspace();
  assert.equal(record(space).status, 0);
  append(
    join(space.dir, 'apps/server/src/clean.ts'),
    'export const o = { a: 1, get as() { return 1 } };\n',
  );
  assert.equal(check(space).status, 0);
  append(
    join(space.dir, 'apps/server/src/clean.ts'),
    'export const o2 = { a: 1, async as() {} };\n',
  );
  assert.equal(check(space).status, 0);
});

test('round 12: modifier-named variables before as assertions are counted', () => {
  for (const [name, source, expected] of [
    [
      'get identifier before assertion in function body',
      'type Foo = { x: string };\nfunction f(get: unknown): void { get as (Foo); }',
      ['as (Foo)'],
    ],
    [
      'set identifier before assertion in function body',
      'type Foo = { x: string };\nfunction f(set: unknown): void { set as (Foo); }',
      ['as (Foo)'],
    ],
    [
      'async identifier before assertion in function body',
      'type Foo = { x: string };\nfunction f(async: unknown): void { async as (Foo); }',
      ['as (Foo)'],
    ],
    [
      'modifier identifier after semicolon statement',
      'type Foo = { x: string };\nfunction f(get: unknown): void { g(); get as (Foo); }',
      ['as (Foo)'],
    ],
    [
      'modifier identifier after block statement',
      'type Foo = { x: string };\nfunction f(get: unknown): void { if (x) {} get as (Foo); }',
      ['as (Foo)'],
    ],
    [
      'modifier identifier after initializer',
      'type Foo = { x: string };\nconst v = get as (Foo);',
      ['as (Foo)'],
    ],
    ['getter named as after comma member', 'const o = { a: 1, get as() { return 1 } };', []],
    ['setter named as after comma member', 'const o = { a: 1, set as(v: number) {} };', []],
    ['async method named as after comma member', 'const o = { a: 1, async as() {} };', []],
    ['getter named as after spread', 'const o = { ...a, get as() { return 1 } };', []],
    ['getter named as in nested object', 'const o = { x: { a: 1, get as() { return 1 } } };', []],
    ['class static method named as', 'class C { foo() {} static as() {} }', []],
    ['class getter named as after field', 'class C { x: number; get as() { return 1; } }', []],
    ['type literal getter named as', 'type T = { get as(): string };', []],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }

  const space = workspace();
  assert.equal(record(space).status, 0);
  append(
    join(space.dir, 'apps/server/src/clean.ts'),
    'type Foo = { x: string };\nexport function f(get: unknown): void { get as (Foo); }\n',
  );
  const done = check(space);
  assert.equal(done.status, 1);
  assert.match(done.stderr, /as \(Foo\)/);
});

test('round 13: angle assertions with parenthesized operands before a ternary colon', () => {
  for (const [name, source, expected] of [
    [
      'ternary consequent with parenthesized operand',
      'const result = condition ? <Foo>(value) : fallback;',
      ['as Foo'],
    ],
    [
      'nested ternary with two parenthesized assertions',
      'const r = c ? <Foo>(v) : d ? <Bar>(w) : z;',
      ['as Foo', 'as Bar'],
    ],
    ['object value in ternary consequent', 'const r = c ? { a: <Foo>(v) } : z;', ['as Foo']],
    [
      'assertion as both ternary branches',
      'const r = c ? <Foo>(v) : <Bar>(w);',
      ['as Foo', 'as Bar'],
    ],
    ['object literal as ternary alternative', 'const h = c ? <Foo>(v) : { a: 1 };', ['as Foo']],
    ['type annotation before ternary', 'const k: number = c ? <Foo>(v) : z;', ['as Foo']],
    ['multiline ternary alternative', 'const a = c ? <Foo>(v) :\n  fallback;', ['as Foo']],
    ['comma after ternary alternative', 'const a = c ? <Foo>(v) : d, b = 1;', ['as Foo']],
    ['generic arrow with return type annotation stays clean', 'const f = <T>(x): T => x;', []],
    [
      'generic arrow with generic return type stays clean',
      'const f = <T>(x: T): Promise<T> => x;',
      [],
    ],
    ['generic arrow with multiline return type stays clean', 'const f = <T>(x):\n  T => x;', []],
    [
      'spaced generic function type stays counted',
      'const f = < <T>(t: T) => T>fn;',
      ['as <T>(t: T) => T'],
    ],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }

  const space = workspace();
  assert.equal(record(space).status, 0);
  append(
    join(space.dir, 'apps/server/src/clean.ts'),
    'export const result = condition ? <Foo>(value) : fallback;\n',
  );
  const done = check(space);
  assert.equal(done.status, 1);
  assert.match(done.stderr, /as Foo/);
});

test('round 14: parenthesized angle assertions before arrow alternatives in ternaries', () => {
  for (const [name, source, expected] of [
    [
      'arrow function alternative',
      'const result = condition ? <Foo>(value) : () => 1;',
      ['as Foo'],
    ],
    [
      'single-param arrow alternative',
      'const result = condition ? <Foo>(value) : x => x;',
      ['as Foo'],
    ],
    [
      'async arrow alternative',
      'const result = condition ? <Foo>(value) : async () => 1;',
      ['as Foo'],
    ],
    [
      'async param arrow alternative',
      'const result = condition ? <Foo>(value) : async x => x;',
      ['as Foo'],
    ],
    [
      'parenthesized arrow alternative',
      'const result = condition ? <Foo>(value) : (y) => y;',
      ['as Foo'],
    ],
    ['nested ternary arrow alternative', 'const r = a ? b : c ? <Foo>(v) : x => x;', ['as Foo']],
    ['arrow alternative with ternary', 'const r = c ? <Foo>(v) : d ? (x) => x : z;', ['as Foo']],
    [
      'generic arrow in ternary consequent still counted',
      'const r = c ? <T>(x) : y => y;',
      ['as T'],
    ],
    ['conditional return type stays clean', 'const f = <T>(x): T extends string ? A : B => x;', []],
    [
      'nested conditional return type stays clean',
      'const f = <T>(x): T extends A ? B extends C ? D : E : F => x;',
      [],
    ],
    ['generic arrow return type stays clean', 'const f = <T>(x): T => x;', []],
    [
      'spaced generic function type stays counted',
      'const f = < <T>(t: T) => T>fn;',
      ['as <T>(t: T) => T'],
    ],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }

  const space = workspace();
  assert.equal(record(space).status, 0);
  append(
    join(space.dir, 'apps/server/src/clean.ts'),
    'export const result = condition ? <Foo>(value) : () => 1;\n',
  );
  const done = check(space);
  assert.equal(done.status, 1);
  assert.match(done.stderr, /as Foo/);
});

test('round 15: untyped class field definite assignment is not a non-null assertion', () => {
  for (const [name, source, expected] of [
    ['untyped field definite assignment', 'export class C { field!; }', []],
    ['typed field definite assignment', 'class C { x!: number; }', []],
    ['field definite assignment with initializer', 'class C { field! = 1; }', []],
    ['typed field with initializer', 'class C { field!: number = 1; }', []],
    ['declared field definite assignment', 'class C { declare field!: number; }', []],
    ['static field definite assignment', 'class C { static field!: number; }', []],
    ['readonly field definite assignment', 'class C { readonly field!: number; }', []],
    ['non-null assertion in field initializer stays', 'class C { x = y!; }', ['y!']],
    ['non-null assertion after definite assignment stays', 'class C { field! = y!; }', ['y!']],
    ['this member assertion in method stays', 'class C { m() { this.field!; } }', ['this.field!']],
    ['identifier assertion in method stays', 'class C { m() { field!; } }', ['field!']],
    ['member chain assertion stays', 'const z = a.b!;', ['a.b!']],
    ['declaration definite assignment stays', 'let x!: number;', []],
    ['parameter definite assignment stays', 'function f(x!: number) {}', []],
    ['switch case clause assertion stays', 'switch (v) { case a!: break; }', ['a!']],
    ['ternary consequent assertion stays', 'const r = c ? a! : b;', ['a!']],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }

  const space = workspace();
  assert.equal(record(space).status, 0);
  append(join(space.dir, 'apps/server/src/clean.ts'), 'export class C { field!; }\n');
  assert.equal(check(space).status, 0);
  append(join(space.dir, 'apps/server/src/clean.ts'), 'export class D { x = y!; }\n');
  const done = check(space);
  assert.equal(done.status, 1);
  assert.match(done.stderr, /y!/);
});

test('round 16: non-null assertion on function and class expressions inside template substitutions', () => {
  for (const [name, source, expected] of [
    [
      'function expression in template substitution',
      `export const rendered = \`\${function () {}!}\`;`,
      ['function{...}!'],
    ],
    [
      'class expression in template substitution',
      `export const other = \`\${class {}!}\`;`,
      ['class{...}!'],
    ],
    ['arrow body in template substitution', `const a = \`\${(() => {})!}\`;`, ['(...)!']],
    ['assertion inside template substitution', `const b = \`\${x as string}\`;`, ['as string']],
    ['regex inside template substitution', `const d = \`a\${/x/.test(s)}b\`;`, []],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }

  const space = workspace();
  assert.equal(record(space).status, 0);
  append(
    join(space.dir, 'apps/server/src/clean.ts'),
    `export const rendered = \`\${function () {}!}\`;\n`,
  );
  const done = check(space);
  assert.equal(done.status, 1);
  assert.match(done.stderr, /function\{\.\.\.\}!/);
});

test('round 17: JSX expression containers, spread and ASI before function or class expressions', () => {
  for (const [name, source, expected] of [
    ['object literal in JSX container', '<div>{{ a: 1 }!}</div>', ['{...}!']],
    ['function expression in JSX container', '<div>{function () {}!}</div>', ['function{...}!']],
    ['object prop in JSX attribute container', '<Comp value={{ a: 1 }!} />', ['{...}!']],
    ['class expression in JSX container', '<div>{class {}!}</div>', ['class{...}!']],
    ['plain assertion in JSX container stays', '<div>{x!}</div>', ['x!']],
    ['template in JSX container', `<div>{\`\${function () {}!}\`}</div>`, ['function{...}!']],
    ['spread function expression', 'const o = { ...function () {}! };', ['function{...}!']],
    ['spread class expression', 'const o = { ...class {}! };', ['class{...}!']],
    ['spread plain assertion stays', 'const o = { ...x! };', ['x!']],
    [
      'return newline function declaration is not an expression',
      'function f() {\n  return\n  function inner() {}!flag;\n}',
      [],
    ],
    [
      'yield newline function declaration is not an expression',
      'function* g() {\n  yield\n  function inner() {}!flag;\n}',
      [],
    ],
    [
      'return same-line function expression stays',
      'function f() { return function () {}! }',
      ['function{...}!'],
    ],
    ['return same-line identifier assertion stays', 'function f() { return; x!; }', ['x!']],
  ]) {
    assert.deepEqual(assertionsOf(source, { jsx: name.includes('JSX') }), expected, name);
  }

  const space = workspace();
  assert.equal(record(space).status, 0);
  const web = join(space.dir, 'apps/web/src/view.tsx');
  append(web, 'export const View = () => <div>{function () {}!}</div>;\n');
  const done = check(space);
  assert.equal(done.status, 1);
  assert.match(done.stderr, /function\{\.\.\.\}!/);
});

test('round 18: shift operators, case clause declarations and return types ending in punctuation', () => {
  for (const [name, source, expected] of [
    [
      'shift before function expression',
      'export const shift = 1 << function () {}!;',
      ['function{...}!'],
    ],
    ['shift before class expression', 'export const shiftClass = 1 << class {}!;', ['class{...}!']],
    [
      'shift assign before function expression',
      'let a; a <<= function () {}!;',
      ['function{...}!'],
    ],
    [
      'function declaration after case clause',
      'switch (v) { case 1: function inner() {}!flag; }',
      [],
    ],
    ['class declaration after case clause', 'switch (v) { case 1: class A {}!flag; }', []],
    [
      'function declaration after default clause',
      'switch (v) { default: function inner() {}!flag; }',
      [],
    ],
    ['statement assertion after case clause stays', 'switch (v) { case 1: x!; }', ['x!']],
    [
      'ternary alternative function stays',
      'const q = cond ? b.c : function () {}!;',
      ['function{...}!'],
    ],
    ['ternary alternative class stays', 'const r = cond ? 1 : class {}!;', ['class{...}!']],
    ['function declaration with generic return type', 'function f(): Array<string> {}!flag;', []],
    ['function declaration with array return type', 'function f(): string[] {}!flag;', []],
    ['function declaration with object return type', 'function f(): { a: number } {}!flag;', []],
    [
      'function expression with object return type',
      'export const x = function (): { a: number } {}!;',
      ['function{...}!'],
    ],
    [
      'function expression with generic return type',
      'export const y = function (): Array<string> {}!;',
      ['function{...}!'],
    ],
    [
      'function expression with array return type',
      'export const z = function (): string[] {}!;',
      ['function{...}!'],
    ],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }
});

test('round 19: ternary colon inside a switch case expression is not the case colon', () => {
  for (const [name, source, expected] of [
    [
      'function expression in ternary alternative of case',
      'switch (v) { case c ? a : function () {}!: break; }',
      ['function{...}!'],
    ],
    [
      'class expression in ternary alternative of case',
      'switch (v) { case c ? a : class {}!: break; }',
      ['class{...}!'],
    ],
    [
      'nested ternary alternative of case',
      'switch (v) { case a ? b : c ? d : function () {}!: break; }',
      ['function{...}!'],
    ],
    [
      'function expression in case consequent',
      'switch (v) { case c ? function () {}! : b: break; }',
      ['function{...}!'],
    ],
    [
      'function expression as whole case test',
      'switch (v) { case function () {}!: break; }',
      ['function{...}!'],
    ],
    [
      'function declaration after case colon still skipped',
      'switch (v) { case 1: function inner() {}!flag; }',
      [],
    ],
    [
      'class declaration after case colon still skipped',
      'switch (v) { case 1: class A {}!flag; }',
      [],
    ],
    [
      'declaration in block after ternary case colon',
      'switch (v) { case c ? a : b: { function inner() {} !flag; } }',
      [],
    ],
    ['case clause assertion still counted', 'switch (v) { case c ? a : b!: break; }', ['b!']],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }
});

test('round 20: function or class expression inside a switch case test keeps the clause colon', () => {
  for (const [name, source, expected] of [
    [
      'function expression in case test ternary',
      'switch (v) { case c ? function () {} : b: function inner() {}!flag; }',
      [],
    ],
    [
      'class expression in case test ternary',
      'switch (v) { case c ? class {} : b: class A {}!flag; }',
      [],
    ],
    [
      'async function expression in case test',
      'switch (v) { case c ? async function () {} : b: function inner() {}!flag; }',
      [],
    ],
    [
      'function expression with return type in case test',
      'switch (v) { case c ? function f(x): string { return x } : b: x!; }',
      ['x!'],
    ],
    [
      'declaration before label colon is not a case colon',
      'switch (v) { case 1: function f() {} b: x!; }',
      ['x!'],
    ],
    [
      'class declaration before label colon is not a case colon',
      'switch (v) { case 1: class A {} b: x!; }',
      ['x!'],
    ],
    [
      'function expression after ternary case colon still counts',
      'switch (v) { case c ? a : function () {}!: break; }',
      ['function{...}!'],
    ],
    [
      'class expression after ternary case colon still counts',
      'switch (v) { case c ? a : class {}!: break; }',
      ['class{...}!'],
    ],
    [
      'function declaration after case colon still skipped',
      'switch (v) { case 1: function inner() {}!flag; }',
      [],
    ],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }
});

test('adversarial corpus: reviewer reproductions from earlier rounds', () => {
  const ts = [
    ['class C { x!: number; }', []],
    ['class C { field!; }', []],
    ['class C { x = y!; }', ['y!']],
    ['class C { m() { this.field!; } }', ['this.field!']],
    ['const z = a.b!;', ['a.b!']],
    [`const a = \`\${function () {}!}\`;`, ['function{...}!']],
    [`const a = \`\${class {}!}\`;`, ['class{...}!']],
    ['const o = { ...function () {}! };', ['function{...}!']],
    ['const o = { ...class {}! };', ['class{...}!']],
    ['function f() {\n  return\n  function inner() {}!flag;\n}', []],
    ['function* g() {\n  yield\n  function inner() {}!flag;\n}', []],
    ['export const shift = 1 << function () {}!;', ['function{...}!']],
    ['const cmp = a << b > c;', []],
    ['<<T>(x: T) => T>identity;', []],
    ['< <T>(x: T) => T>identity;', ['as <T>(x: T) => T']],
    ['declare const value: unknown;\nexport const text = value as | string;', ['as | string']],
    ['const a = x!!;', ['x!', 'x!!']],
    ['flag ? row! : other;', ['row!']],
    ['if (x) !y;', []],
    ['obj.delete!;', ['obj.delete!']],
    ['const r = value as const;', []],
    ['declare const y: unknown; const z = <42>y;', ['as 42']],
    [
      'declare const y: unknown; const z = <{ a: string; b: number }>y;',
      ['as {a: string; b: number}'],
    ],
    ['for (const of of list) {}', []],
    ['const p = identity<T>!;', ['identity<...>!']],
    ['const q = value! as string;', ['value!', 'as string']],
    ['const t = c ? <Foo>(v) : fallback;', ['as Foo']],
    ['const u = c ? <Foo>(v) : () => 1;', ['as Foo']],
    ['class C { m() { this.#x!; } }', ['this.#x!']],
    ['const v = a?.<T>();', []],
    ['case1: ; function f(): ;', []],
    ['const w = a as Record<string, unknown>;', ['as Record<string, unknown>']],
    ['switch (v) { case 1: { function inner() {} !flag; } }', []],
    ['switch (v) { case function () {}!: break; }', ['function{...}!']],
    ['switch (v) { case c ? a : b!: break; }', ['b!']],
    ['function f(): Array<string> {}!flag;', []],
    ['export const x = function (): { a: number } {}!;', ['function{...}!']],
    ['interface Adapter {\n  name: string\n  as(value: unknown): string\n}', []],
    ["class Wrapper {\n  value = 1\n  as(): string { return '' }\n}", []],
    ['const o = { a: 1, get as() { return 1 } };', []],
    ['type Foo = { x: string };\nfunction f(get: unknown): void { get as (Foo); }', ['as (Foo)']],
  ];
  for (const [source, expected] of ts) assert.deepEqual(assertionsOf(source), expected, source);

  for (const [source, expected] of [
    ['<div>{{ a: 1 }!}</div>', ['{...}!']],
    ['<div>{function () {}!}</div>', ['function{...}!']],
    ['<Comp value={{ a: 1 }!} />', ['{...}!']],
    ['<div>{class {}!}</div>', ['class{...}!']],
    ['<div>{x!}</div>', ['x!']],
  ]) {
    assert.deepEqual(assertionsOf(source, { jsx: true }), expected, source);
  }
});

test('round 21: review-thread fixes (line terminators, JSX unary, reserved names, type keys, ternaries)', () => {
  for (const [name, source, expected] of [
    [
      'line comment ends at CR',
      'const x = 1; // comment\rconst y = value as string;',
      ['as string'],
    ],
    [
      'satisfies stays out of the key',
      'const x = value as string satisfies string;',
      ['as string'],
    ],
    ['subtraction stays out of the key', 'const x = value as number - 1;', ['as number']],
    ['negative literal type keeps its sign', 'const x = value as -1;', ['as -1']],
    [
      'next declaration stays out of the key',
      'const x = value as string\nconst y = 1;',
      ['as string'],
    ],
    [
      'generic template type argument keeps its key',
      `const x = value as Record<\`x\${string}\`, number>;`,
      [`as Record<\`x\${string}\`, number>`],
    ],
    [
      'named template type argument keeps its key',
      `const x = value as Array<\`x\${string}\`>;`,
      [`as Array<\`x\${string}\`>`],
    ],
    [
      'reserved generic member assertion',
      'const x = obj.default<string> as unknown;',
      ['as unknown'],
    ],
    ['reserved generic method name in class', 'class C { delete<T>() {} }', []],
    [
      'reserved generic method name in object literal',
      'const o = { delete<T>() { return 1; } };',
      [],
    ],
    ['nested ternary consequent assertion', 'const x = a ? b ? c : row! : other;', ['row!']],
    [
      'template interpolation inside class body keeps method named as',
      `class C { s = \`\${1}\`; foo() {} as() {} }`,
      [],
    ],
    ['assertion after as const', 'const x = [1] as const as unknown;', ['as unknown']],
    [
      'template substitution in case clause keeps block a block',
      `switch (v) { case \`\${v}\`: {} /value as Fake/.test(s); }`,
      [],
    ],
    [
      'nested conditional alternative angle assertion',
      'const x = a ? b ? c : <Foo>(v) : () => 1;',
      ['as Foo'],
    ],
    [
      'function type arrow inside conditional return type',
      'const f = <T>(x: T): T extends string ? () => string : number => { throw new Error(); };',
      [],
    ],
    ['non-breaking space around as', 'const x = value\u00a0as\u00a0string;', ['as string']],
    [
      'type named satisfies',
      'type satisfies<T> = T; declare const value: unknown; const x = value as satisfies<string>;',
      ['as satisfies<string>'],
    ],
    [
      'qualified type member named satisfies',
      'declare const value: unknown; const x = value as Foo.satisfies;',
      ['as Foo.satisfies'],
    ],
    [
      'satisfies operator after a finished type',
      'const x = value as string satisfies string;',
      ['as string'],
    ],
    [
      'qualified type member named as',
      'declare const value: unknown; const x = value as Foo.as;',
      ['as Foo.as'],
    ],
    [
      'private generic method and call',
      "class C { #delete<T>() {}\nm() { this.#delete<string>('a'); } }",
      [],
    ],
    ['private generic new call', "class C { #new<T>() {} m() { this.#new<string>('a'); } }", []],
    [
      'private generic default call',
      "class C { #default<T>() {} m() { this.#default<string>('a'); } }",
      [],
    ],
    ['optional reserved generic method signature', 'interface I { delete?<T>(): void; }', []],
    ['optional generic method signature in interface', 'interface I { foo?<T>(): void; }', []],
    ['optional generic method signature in type literal', 'type T = { foo?<T>(): void };', []],
    ['optional generic method signature in class', 'class C { foo?<T>(): void; }', []],
    ['generic method signature control', 'interface I { foo<T>(): void; }', []],
    ['reserved generic member call control', "obj.delete<string>('a')", []],
    [
      'ternary angle assertion in class field is not a signature',
      'class C { x = cond ? <Foo>(x) : y; }',
      ['as Foo'],
    ],
    [
      'import type after newline',
      'export const x = 1 as\nimport("./m").T;',
      ['as import("./m").T'],
    ],
    [
      'import type in a union after newline',
      'const y = value as Foo |\nimport("./m").T;',
      ['as Foo | import("./m").T'],
    ],
    [
      'import type followed by a union after newline',
      'export const x = 1 as\nimport("./m").T | string;',
      ['as import("./m").T | string'],
    ],
    [
      'import type with typeof after newline',
      'const x = value as typeof\nimport("./m").T;',
      ['as typeof import("./m").T'],
    ],
    [
      'statement keyword after completed type still breaks',
      'const x = value as Foo\nreturn x;',
      ['as Foo'],
    ],
    [
      'comma separator before optional generic method in type literal',
      'export type T = { a: string, foo?<U>(): void };',
      [],
    ],
    [
      'comma separator before optional generic method in interface',
      'export interface I { a: string, foo?<U>(): void }',
      [],
    ],
    [
      'semicolonless interface member on a new line',
      'interface I {\n  a: string\n  foo?<U>(): void\n}',
      [],
    ],
    [
      'newline after field initialiser keeps ternary angle assertion',
      'export class C { x =\n  a ? <U>(v) : y; }',
      ['as U'],
    ],
    [
      'same-line ternary angle assertion in class field',
      'export class C { x = a ? <U>(v) : y; }',
      ['as U'],
    ],
    [
      'newline in default parameter keeps ternary angle assertion',
      'export class C { m(x =\n  a ? <U>(v) : y) {} }',
      ['as U'],
    ],
    [
      'dynamic import statement after completed type',
      'type Foo = string;\ndeclare const value: unknown;\nconst x = value as Foo\nimport("./m");',
      ['as Foo'],
    ],
    [
      'dynamic import then call after completed type',
      'const x = value as Foo\nimport("./m").then(f);',
      ['as Foo'],
    ],
    [
      'dynamic import with a space after completed type',
      'const x = value as Foo\nimport ("./m");',
      ['as Foo'],
    ],
    [
      'import type after a function-type arrow on the next line',
      'declare const v: unknown;\nexport const x = v as () =>\n  import("./m").T;',
      ['as () => import("./m").T'],
    ],
    [
      'import type after a parameterised function-type arrow on the next line',
      'declare const v: unknown;\nexport const x = v as (a: string) =>\n  import("./m").T;',
      ['as (a: string) => import("./m").T'],
    ],
    [
      'import type after a constructor-type arrow on the next line',
      'declare const v: unknown;\nexport const x = v as new () =>\n  import("./m").T;',
      ['as new () => import("./m").T'],
    ],
    [
      'import type after a conditional-type colon on the next line',
      'declare const v: unknown;\nexport const x = v as T extends U ? A :\n  import("./m").T;',
      ['as T extends U ? A : import("./m").T'],
    ],
    [
      'asi before as is not an assertion',
      'export const value: unknown = 1;\nexport const as = 2;\nexport const string = 3;\nexport const x = value\nas\nstring;\n',
      [],
    ],
    [
      'computed and literal class field definite assignments',
      'declare const k: string;\nexport class C {\n  [k]!: string;\n  readonly [k]!: string;\n  "s"!: string;\n  1!: string;\n}\n',
      [],
    ],
    [
      'conditional type keys keep both branches',
      'declare const v: unknown;\nexport const x = v as T extends U ? A : B;\nexport const y = v as T extends U ? Evil : Bad;\n',
      ['as T extends U ? A : B', 'as T extends U ? Evil : Bad'],
    ],
    [
      'multiline type stops before an indexed access',
      'type Foo = string[];\ndeclare const y: unknown;\nexport const x = y as Foo\n[0];\n',
      ['as Foo'],
    ],
    [
      'same-line indexed access type keeps its key',
      'type Foo = { 0: string };\ndeclare const y: unknown;\nexport const x = y as Foo[0];\n',
      ['as Foo[0]'],
    ],
    [
      'multiline type stops before the next statement',
      'type Foo = string[];\ndeclare const y: unknown;\nexport const x = y as Foo\nbar();\n',
      ['as Foo'],
    ],
    ['type alias named as', 'type as<T> = T;', []],
    [
      'exported type alias named as',
      'export type as<T> = T;\nconst y = v as string;',
      ['as string'],
    ],
    ['type reference named as', 'export const x: as<string> = 1;', []],
    ['namespace named as', 'namespace as {}', []],
    ['assertion after a variable named type', 'const type = 1; type as Foo;', ['as Foo']],
    [
      'multiline indexed non-null assertion in a class field initializer',
      'declare const arr: (string | undefined)[];\nexport class C {\n  x = arr\n    [0]!;\n}\n',
      ['arr[0]!'],
    ],
    [
      'arrow continuation after a line break in an asserted type',
      'declare const v: unknown;\nexport const f = v as (x: string)\n  => string;\n',
      ['as (x: string) => string'],
    ],
    [
      'qualified type name across a line break before the dot',
      'declare const y: unknown;\nexport const x = y as N\n  .T;\n',
      ['as N.T'],
    ],
    [
      'qualified type name across a line break after the dot',
      'declare const y: unknown;\nexport const x = y as N.\n  T;\n',
      ['as N.T'],
    ],
    [
      'decorated computed class field definite assignment',
      'declare const k: string;\ndeclare function dec(...args: unknown[]): any;\nexport class C {\n  @dec [k]!: string;\n}\n',
      [],
    ],
    [
      'decorated computed class field after a semicolonless initializer',
      'declare const k: string;\ndeclare function dec(): any;\nclass C { a = 1\n @dec [k]!: string; }\n',
      [],
    ],
    [
      'indexed non-null assertion on a modifier-named variable',
      'declare const get: any, set: any, async: any;\nclass C { a = get\n [0]!; b = set[0]!; c = async[0]!; }\n',
      ['get[0]!', 'set[0]!', 'async[0]!'],
    ],
    [
      'indexed non-null assertion on an object literal',
      'class C { a = { 0: "a" }[0]!; b = { 0: "a" }\n [0]!; }\n',
      ['[0]!', '[0]!'],
    ],
    [
      'conditional colon after a computed postfix bang is not a definite assignment',
      'declare const get: any, c: boolean, y: string;\nclass C { x = c ? get[0]! : y; }\n',
      ['get[0]!'],
    ],
    [
      'computed and modified fields after a member block',
      'declare const k: string;\nclass C { m() {}\n[k]!: string; x = 1; [k]!: string; readonly [k]!: string; }\n',
      [],
    ],
    [
      'assertion in an arrow ternary consequent inside a class field initializer',
      'export class C { x = cond ? () => foo[0]! : z; }',
      ['foo[0]!'],
    ],
    [
      'assertion in an assignment ternary consequent inside a class field initializer',
      'export class C { x = cond ? y = foo[0]! : z; }',
      ['foo[0]!'],
    ],
    [
      'assertion on an array literal in a ternary consequent inside a class field initializer',
      'export class C { x = cond ? () => [foo]! : z; }',
      ['[...]!'],
    ],
    [
      'identifier assertions in arrow and assignment ternary consequents',
      'class C { a = cond ? () => foo! : z; b = cond ? y = foo! : z; c = cond ? foo! : z; }',
      ['foo!', 'foo!', 'foo!'],
    ],
    ['abstract used as an identifier before an assertion', 'abstract as (Foo);', ['as (Foo)']],
    ['declare used as an identifier before an assertion', 'declare as (Foo);', ['as (Foo)']],
    ['declare function named as', 'declare function as() {}', []],
    ['declare type alias named as', 'declare type as<T> = T;', []],
    ['abstract class named as', 'abstract class as {}', []],
    ['xor after an asserted type ends it', 'const x = value as number ^ 1;', ['as number']],
    ['shift after an asserted type ends it', 'const x = value as number << 1;', ['as number']],
    [
      'division after a completed as const assertion',
      'declare const value: unknown;\nconst x = 4 as const / (value as number) / 2;',
      ['as number'],
    ],
    [
      'conditional type ends before a javascript ternary',
      'const x = value as string extends number ? true : false ? 1 : 2;',
      ['as string extends number ? true : false'],
    ],
    [
      'negative literal branch of a conditional type',
      'const x = value as string extends number ? -1 : -2;',
      ['as string extends number ? -1 : -2'],
    ],
    [
      'different negative literal branches keep distinct keys',
      'const x = value as string extends number ? -3 : -4;',
      ['as string extends number ? -3 : -4'],
    ],
    [
      'subtraction after an asserted type still ends it',
      'const x = value as number - 1;',
      ['as number'],
    ],
    [
      'angle assertion after typeof in a ternary',
      "const x = cond ? typeof <string>(value) : 'other';",
      ['as string'],
    ],
    [
      'angle assertion in a ternary consequent still counted',
      "const x = cond ? <string>(value) : 'other';",
      ['as string'],
    ],
    ['angle assertion after typeof outside a ternary', 'typeof <string>(value);', ['as string']],
    ['angle assertion after delete', 'const x = delete <T>(value);', ['as T']],
    ['reserved generic method in class stays skipped', 'class C { delete<T>() {} }', []],
    ['generic call signature in an interface', 'interface I { <T>(): T; }', []],
    ['generic call signature in a type literal', 'type I = { <T>(): T };', []],
    ['generic arrow type is not a call signature', 'type F = <T>(x: T) => T;', []],
    [
      'angle assertion in a ternary after an interface stays counted',
      'const x = cond ? <T>(value) : fallback;',
      ['as T'],
    ],
    ['optional generic method with a computed name', "interface I { ['foo']?<T>(): void; }", []],
    ['optional generic method with a quoted numeric name', 'interface I { 1?<T>(): void; }', []],
    ['optional generic method with an ident name', 'interface I { foo?<T>(): void; }', []],
    [
      'assertion on a modifier-named variable before a separate block',
      'function f(get: unknown) {\n  get as (string)\n  {}\n}',
      ['as (string)'],
    ],
    [
      'getter named as in an object literal stays skipped',
      'const o = { get as() { return 1; } };',
      [],
    ],
    ['static method named as in a class stays skipped', 'class C { static as() {} }', []],
    ['getter named as in a class stays skipped', 'class C { get as() { return 1; } }', []],
    ['angle assertion inside a labelled block', 'label: { <Foo>(value); }', ['as Foo']],
    [
      'angle assertion in a ternary inside a labelled block',
      'declare const c: boolean;\nlabel: { c ? <Foo>(value) : other; }',
      ['as Foo'],
    ],
    [
      'angle assertion on a template literal with an interpolation',
      `declare const v: unknown;\nexport const x = <string>\`a\${v}b\`;`,
      ['as string'],
    ],
    [
      'angle assertion on a plain template literal',
      'declare const v: unknown;\nexport const x = <string>`plain`;',
      ['as string'],
    ],
    [
      'assertion chain through a void type',
      'declare const v: unknown;\nexport const x = v as void as unknown;',
      ['as void', 'as unknown'],
    ],
    [
      'assertion chain through void in the middle',
      'declare const v: unknown;\nexport const x = v as void as string as number;',
      ['as void', 'as string', 'as number'],
    ],
    [
      'semicolonless optional method after a void return type',
      'export interface I {\n  a(): void\n  foo?<T>(): void\n}',
      [],
    ],
    [
      'semicolonless definite field after a void return type',
      'export abstract class C {\n  abstract m(): void\n  x!: string\n}',
      [],
    ],
    [
      'decorated method named as on the decorator line',
      'declare function dec(t: unknown, k: unknown, d: unknown): void;\nexport class C {\n  @dec as(): void {}\n}',
      [],
    ],
    [
      'decorated method named as on its own line',
      'declare function dec(t: unknown, k: unknown, d: unknown): void;\nexport class C {\n  @dec\n  as(): void {}\n}',
      [],
    ],
    [
      'decorated call method named as on the decorator line',
      'declare function dec(t: unknown, k: unknown, d: unknown): void;\nexport class C {\n  @dec() as(): void {}\n}',
      [],
    ],
    [
      'assertion chain after a union ending in void',
      'declare const v: unknown;\nexport const x = v as string | void as unknown;',
      ['as string | void', 'as unknown'],
    ],
    [
      'assertion chain after a function type ending in void',
      'declare const v: unknown;\nexport const x = v as () => void as unknown;',
      ['as () => void', 'as unknown'],
    ],
    [
      'single assertion to a union ending in void',
      'declare const v: unknown;\nexport const x = v as number | void;',
      ['as number | void'],
    ],
    [
      'assertion chain after an intersection ending in void',
      'declare const v: unknown;\nexport const x = v as string & void as unknown;',
      ['as string & void', 'as unknown'],
    ],
    [
      'assertion chain after keyof void',
      'declare const v: unknown;\nexport const x = v as keyof void as unknown;',
      ['as keyof void', 'as unknown'],
    ],
    [
      'assertion chain after a union starting with void',
      'declare const v: unknown;\nexport const x = v as void | () => void as unknown;',
      ['as void | () => void', 'as unknown'],
    ],
    [
      'assertion chain after a function returning a union ending in void',
      'declare const v: unknown;\nexport const x = v as () => string | void as unknown;',
      ['as () => string | void', 'as unknown'],
    ],
    [
      'decorated method named as with generic call decorator',
      'declare function dec<T>(): any;\nexport class C {\n  @dec<string>() as(): void {}\n}',
      [],
    ],
    [
      'decorated method named as with a parenthesized decorator',
      'declare const dec: any;\nexport class C {\n  @(dec) as(): void {}\n}',
      [],
    ],
    [
      'decorated method named as with a parenthesized call decorator',
      'declare const dec: any;\nexport class C {\n  @(dec()) as(): void {}\n}',
      [],
    ],
    [
      'decorated method named as with a parenthesized member decorator',
      'declare const dec: any;\nexport class C {\n  @(dec.m) as(): void {}\n}',
      [],
    ],
    [
      'decorated method named as with a member decorator and type arguments',
      'declare const a: any;\nexport class C {\n  @a.b<T>() as(): void {}\n}',
      [],
    ],
    [
      'decorated method named as with a call decorator taking a type argument and argument',
      'declare function dec<T>(n: number): any;\nexport class C {\n  @dec<number>(1) as(): void {}\n}',
      [],
    ],
    [
      'decorated method named as with stacked decorators',
      'declare const x: any;\ndeclare function dec<T>(): any;\nexport class C {\n  @x @dec<string>() as(): void {}\n}',
      [],
    ],
    [
      'optional generic method after a void member in a type parameter constraint',
      'export type T<X extends {\n  a(): void\n  foo?<U>(): void\n}> = X;',
      [],
    ],
    [
      'optional generic method after a void member in a type predicate',
      'export function f(x: unknown): x is {\n  a(): void\n  foo?<U>(): void\n} { return true; }',
      [],
    ],
    [
      'optional generic method after a void member in a type parameter default',
      'export type T<X = {\n  a(): void\n  foo?<U>(): void\n}> = X;',
      [],
    ],
    [
      'optional generic method after a void member in a conditional type',
      'export type T = string extends {\n  a(): void\n  foo?<U>(): void\n} ? 1 : 2;',
      [],
    ],
    [
      'optional generic method after a void member in an interface constraint',
      'export interface W<T extends {\n  a(): void\n  foo?<U>(): void\n}> { t: T }',
      [],
    ],
    [
      'optional generic method after a void member in an interface heritage clause',
      'export interface B extends {\n  a(): void\n  foo?<U>(): void\n} {}',
      [],
    ],
    [
      'division after a completed as void assertion',
      'declare const v: any; const x = v as void / 2; const y = v as string;',
      ['as void', 'as string'],
    ],
    [
      'division after a union ending in void',
      'declare const v: any; const x = v as string | void / 2; const y = v as string;',
      ['as string | void', 'as string'],
    ],
    [
      'division after a function type ending in void',
      'declare const v: any; const x = v as () => void / 2; const y = v as string;',
      ['as () => void', 'as string'],
    ],
    [
      'division after an asserted number type control',
      'declare const v: any; const x = v as number / 2; const y = v as string;',
      ['as number', 'as string'],
    ],
    [
      'angle assertion awaited as a type assertion',
      'declare const v: any; const x = await <string>v;',
      ['as string'],
    ],
    [
      'leading decimal numeric literal type',
      'declare const value: any; const x = value as .5;',
      ['as .5'],
    ],
    [
      'numeric literal type with a negative exponent',
      'declare const value: any; const x = value as 1e-3;',
      ['as 1e-3'],
    ],
    [
      'distinct negative exponents keep distinct keys',
      'declare const value: any; const x = value as 1e-4;',
      ['as 1e-4'],
    ],
    [
      'string literal return type ends before a regex',
      'declare const s: string; function f(): "ok" { return "ok"; } /x as Foo/.test(s);',
      [],
    ],
    [
      'number literal return type ends before a regex',
      'declare const s: string; function f(): number { return 1; } /x as Foo/.test(s);',
      [],
    ],
    [
      'negative number return type ends before a regex',
      'declare const s: string; function f(): -1 { return -1; } /x as Foo/.test(s);',
      [],
    ],
    [
      'union of string literals return type ends before a regex',
      'declare const s: string; function f(): "a" | "b" { return "a"; } /x as Foo/.test(s);',
      [],
    ],
    [
      'template literal return type ends before a regex',
      'declare const s: string; function f(): `a` { return "a"; } /x as Foo/.test(s);',
      [],
    ],
    [
      'interpolated template return type ends before a regex',
      `declare const s: string; function g(): \`\${string}\` { return "a"; } /x as Foo/.test(s);`,
      [],
    ],
    [
      'labelled empty block after a function body opening ends before a regex',
      'function f(s: string) { label: {} /value as Fake/.test(s); }',
      [],
    ],
    [
      'non-null assertion on an object literal with a template interpolation',
      `declare const v: unknown; const x = { s: \`\${v}\` }!;`,
      ['{...}!'],
    ],
    [
      'non-null assertion on an object literal adding a template interpolation',
      `declare const v: unknown; const x = { s: v + \`\${v}\` }!;`,
      ['{...}!'],
    ],
    [
      'angle assertion as a call argument after a comma in a class',
      'declare function fn(...a: unknown[]): any; declare const value: unknown; class C { x = fn(0, <string>(value), 1); }',
      ['as string'],
    ],
    [
      'angle assertion in a numeric ternary as a call argument in a class',
      'declare const value: unknown; class C { x = fn(0, 0 ? <string>(value) : other); }',
      ['as string'],
    ],
    [
      'non-null assertion after unary void across a line break in a class',
      'declare const foo: string | undefined; class C {\n  x = void\n    foo!;\n}',
      ['foo!'],
    ],
    [
      'non-null assertion after unary void on one line control',
      'declare const foo: string | undefined; class C { x = void foo!; }',
      ['foo!'],
    ],
    [
      'inner angle assertion after a control header',
      'declare const condition: boolean; declare const value: unknown; if (condition) <string><any>value;',
      ['as string', 'as any'],
    ],
    [
      'single angle assertion after a control header control',
      'declare const condition: boolean; declare const value: unknown; if (condition) <string>value;',
      ['as string'],
    ],
    [
      'doubled prefix negation after a control paren',
      'declare const condition: boolean; declare const value: unknown; if (condition) !!value;',
      [],
    ],
    [
      'postfix non-null assertion control',
      'declare const value: unknown; const x = value!;',
      ['value!'],
    ],
    [
      'doubled prefix negation on an initializer control',
      'declare const value: unknown; const x = !!value;',
      [],
    ],
    ['prefix negation after a control paren control', 'declare const x: unknown; if (x) !y', []],
    [
      'consecutive postfix non-null assertions control',
      'declare const x: unknown; const y = x!!;',
      ['x!', 'x!!'],
    ],
    [
      'angle assertion in a switch case expression',
      'declare const value: unknown; switch (value) { case <any>(value): break; }',
      ['as any'],
    ],
    [
      'angle assertion in a switch case expression without call control',
      'declare const value: unknown; switch (value) { case <any>value: break; }',
      ['as any'],
    ],
    [
      'angle assertion after a semicolonless type alias',
      'declare const value: any;\ntype Alias = string\n<string>value;',
      ['as string'],
    ],
    [
      'angle assertion after a semicolonless generic type alias of an array',
      'declare const value: any;\ntype Alias<T> = T[]\n<string>value;',
      ['as string'],
    ],
    [
      'angle assertion after a semicolonless union type alias',
      'declare const value: any;\ntype A = string | number\n<string>value;',
      ['as string'],
    ],
    [
      'angle assertion after a semicolonless array type alias',
      'declare const value: any;\ntype A = string[]\n<string>value;',
      ['as string'],
    ],
    [
      'angle assertion after a semicolonless declared type alias',
      'declare const value: any;\ndeclare type A = string\n<string>value;',
      ['as string'],
    ],
    [
      'angle assertion with another type after a semicolonless type alias',
      'declare const value: any;\ntype A = string\n<number>value;',
      ['as number'],
    ],
    [
      'angle assertion after a semicolonless template literal type alias',
      `declare const value: any;\ntype A = \`\${string}\`\n<string>value;`,
      ['as string'],
    ],
    [
      'angle assertion after a semicolonless conditional type alias',
      'declare const value: any;\ntype A = string extends number ? true : false\n<string>value;',
      ['as string'],
    ],
    [
      'generic call after a semicolonless type alias stays a call',
      'declare const value: any;\ntype A = string\nidentity<string>(value);',
      [],
    ],
    [
      'angle-bracket comparison after a variable initializer stays clean',
      'declare const value: any;\nlet a = 1\n<string>value;',
      [],
    ],
    [
      'angle assertion after a binary less-than comparison',
      'declare const left: any;\ndeclare const value: unknown;\nconst result = left < <string>value;',
      ['as string'],
    ],
    [
      'angle assertion with another type after a binary less-than comparison',
      'declare const left: any;\ndeclare const value: unknown;\nconst r = left < <number>value;',
      ['as number'],
    ],
    [
      'angle assertion after a parenthesised less-than comparison',
      'declare const left: any;\nconst r = (left < <string>left);',
      ['as string'],
    ],
    [
      'angle assertion after a greater-than comparison control',
      'declare const left: any; declare const value: unknown; const r = left > <string>value;',
      ['as string'],
    ],
    [
      'angle assertion after a less-or-equal comparison control',
      'declare const left: any; declare const value: unknown; const r = left <= <string>value;',
      ['as string'],
    ],
    [
      'angle assertion after an addition operator control',
      'declare const left: any; declare const value: unknown; const r = left + <string>value;',
      ['as string'],
    ],
    [
      'angle assertion after a shift operator control',
      'declare const left: any; const r = left << <string>left;',
      ['as string'],
    ],
    [
      'angle assertion as a call argument control',
      'declare const left: any; declare function g(...a: unknown[]): any; g(left, <string>left);',
      ['as string'],
    ],
    [
      'generic call after a less-than comparison stays a call',
      'declare const left: any; const r = left < identity<string>(left);',
      [],
    ],
    [
      'shift with a type-parameter-like operand stays clean',
      'declare const left: any; const r = left <<string>left;',
      [],
    ],
    [
      'angle-bracket comparison after a return stays clean',
      'declare const left: any; function f() { return < <string>left; }',
      [],
    ],
    [
      'angle assertion after a semicolonless type alias following an initializer',
      'declare const value: unknown;\nconst a = 1\ntype A = string\n<string>value;',
      ['as string'],
    ],
    [
      'angle assertion after a semicolonless type alias following a let initializer',
      'declare const value: unknown;\nlet a = 1\ntype A = string\n<string>value;',
      ['as string'],
    ],
    [
      'angle assertion after a semicolonless type alias following a call',
      'declare function f(): void;\ndeclare const value: unknown;\nf()\ntype A = string\n<string>value;',
      ['as string'],
    ],
    [
      'angle assertion after a semicolonless type alias following an exported initializer',
      'declare const value: unknown;\nexport const a = 1\ntype A = string\n<string>value;',
      ['as string'],
    ],
    [
      'angle assertion after a semicolonless type alias following an expression initializer',
      'declare const value: unknown;\nconst a = 1 + 2\ntype A = string\n<string>value;',
      ['as string'],
    ],
    [
      'angle assertion after two semicolonless type aliases in a row',
      'declare const value: unknown;\ntype B = number\ntype A = string\n<string>value;',
      ['as string'],
    ],
    [
      'angle assertion after a semicolonless type alias following an interface control',
      'declare const value: unknown;\ninterface I { a: number }\ntype A = string\n<string>value;',
      ['as string'],
    ],
    [
      'angle assertion with an import type in a switch case',
      'declare module "m" { export type T = string }\ndeclare const value: any;\nswitch (value) {\n  case <import("m").T>("x"): break;\n}',
      ['as import("m").T'],
    ],
    [
      'angle assertion with an import type outside a switch case control',
      'declare module "m" { export type T = string }\ndeclare const a = <import("m").T>"x";',
      ['as import("m").T'],
    ],
    [
      'prefix negation in a for-of iterable is not a non-null assertion',
      'declare const condition: boolean;\ndeclare const values: string[];\nfor (const value of !condition ? values : values) {}',
      [],
    ],
    [
      'for-of over a plain iterable control',
      'declare const values: string[];\nfor (const value of values) {}',
      [],
    ],
    [
      'for-of over an asserted iterable control',
      'declare const values: unknown;\nfor (const v of <string[]>values) {}',
      ['as string[]'],
    ],
    ['postfix non-null assertion statement control', 'declare const x: unknown; x!;', ['x!']],
    [
      'angle assertion with an adjacent nested generic function type',
      'declare const value: unknown;\nconst result = <Array<<T>(input: T) => T>>value;\nexport { result };',
      ['as Array<<T>(input: T) => T>'],
    ],
    [
      'angle assertion with a single nested generic control',
      'declare const value: unknown; const r = <Array<string>>value;',
      ['as Array<string>'],
    ],
    [
      'angle assertion with a nested simple generic control',
      'declare const value: unknown; const r = <Array<Foo>>value;',
      ['as Array<Foo>'],
    ],
    [
      'angle assertion with spaced nested generic function type control',
      'declare const value: unknown; const r = <Array< <T>(x: T) => T >>value;',
      ['as Array<<T>(x: T) => T>'],
    ],
    [
      'generic arrow at an expression start stays clean control',
      'declare const value: unknown; const r = <<T>(x: T) => T>identity;',
      [],
    ],
    [
      'shift operator in an initializer stays clean control',
      'declare const a: any; const r = a << 2;',
      [],
    ],
    [
      'shift operator in a comparison stays clean control',
      'declare const a: any; const r = a << 2 > 1;',
      [],
    ],
    [
      'shift inside an angle assertion expression stays clean control',
      'declare const value: unknown; const r = <number>(value << 1);',
      ['as number'],
    ],
    [
      'double less-than negative literal assertion stays clean control',
      'declare const value: unknown; const r = <<-1>value;',
      [],
    ],
    [
      'negative literal angle assertion control',
      'declare const value: unknown; const r = <-1>value;',
      ['as -1'],
    ],
    [
      'spaced generic function type angle assertion control',
      'declare const value: unknown; const r = < <T>(x: T) => T >value;',
      ['as <T>(x: T) => T'],
    ],
    [
      'nested generic angle assertion followed by an as assertion control',
      'declare const value: unknown; const r = <Array<number>>value as Array<number>;',
      ['as Array<number>', 'as Array<number>'],
    ],
    [
      'infer with an extends constraint ends before a following JS ternary',
      'declare const x: any, a: 1, b: 2;\nx as string extends infer U extends string ? 1 : 2 ? a : b;',
      ['as string extends infer U extends string ? 1 : 2'],
    ],
    [
      'conditional type with a plain infer ends before a following JS ternary control',
      'declare const x: any, a: 1, b: 2;\nx as string extends infer U ? 1 : 2 ? a : b;',
      ['as string extends infer U ? 1 : 2'],
    ],
    [
      'conditional type with a plain extends ends before a following JS ternary control',
      'declare const x: any, a: 1, b: 2;\nx as string extends number ? 1 : 2 ? a : b;',
      ['as string extends number ? 1 : 2'],
    ],
    [
      'infer with an extends constraint statement without trailing ternary control',
      'declare const x: any;\nx as string extends infer U extends string ? 1 : 2;',
      ['as string extends infer U extends string ? 1 : 2'],
    ],
    [
      'parenthesised infer extends conditional keeps its key control',
      'declare const x: any;\nx as (string extends infer U extends string ? 1 : 2)',
      ['as (string extends infer U extends string ? 1: 2)'],
    ],
    [
      'parenthesised infer extends conditional followed by a JS ternary control',
      'declare const x: any, a: 1, b: 2;\n(x as string extends infer U extends string ? 1 : 2) ? a : b;',
      ['as string extends infer U extends string ? 1 : 2'],
    ],
    [
      'initializer form of an infer extends conditional before a JS ternary control',
      'declare const x: any, a: 1, b: 2;\nconst y = x as string extends infer U extends string ? 1 : 2 ? a : b;',
      ['as string extends infer U extends string ? 1 : 2'],
    ],
    [
      'infer with a generic extends constraint ends before a following JS ternary',
      'declare const x: any, a: 1, b: 2;\nx as string extends infer U extends Record<string, unknown> ? 1 : 2 ? a : b;',
      ['as string extends infer U extends Record<string, unknown>? 1 : 2'],
    ],
    [
      'infer with an infer extends constraint ends before a following JS ternary',
      'declare const x: any, a: 1, b: 2;\nx as string extends infer U extends infer V ? 1 : 2 ? a : b;',
      ['as string extends infer U extends infer V ? 1 : 2'],
    ],
    [
      'nested conditional in the false branch keeps the full conditional',
      'declare const x: any;\nx as A extends B ? C extends D ? 1 : 2 : 3;',
      ['as A extends B ? C extends D ? 1 : 2 : 3'],
    ],
    [
      'optional property in an extends check with a trailing JS ternary',
      'declare const x: any, a: 1, b: 2;\nx as string extends { a?: number } ? 1 : 2 ? a : b;',
      ['as string extends {a ?: number} ? 1 : 2'],
    ],
    [
      'optional property in an extends check control',
      'declare const x: any;\nx as string extends { a?: number } ? 1 : 2;',
      ['as string extends {a ?: number} ? 1 : 2'],
    ],
    [
      'as assertion with a unicode-escaped identifier type',
      'type \\u0046oo = string;\ndeclare const value: any;\nconst result = value as \\u0046oo;',
      ['as \\u0046oo'],
    ],
    [
      'angle assertion with a unicode-escaped identifier type',
      'declare const value: any; const r = <\\u0046oo>value;',
      ['as \\u0046oo'],
    ],
    [
      'as assertion with another unicode-escaped identifier type',
      'declare const value: any; const r = value as \\u0069dent;',
      ['as \\u0069dent'],
    ],
    [
      'postfix non-null assertion on a unicode-escaped identifier',
      'declare const value: any; const r = \\u0076alue!;',
      ['\\u0076alue!'],
    ],
    [
      'as assertion with a unicode-escaped type followed by a postfix bang',
      'declare const value: any; const r = value as \\u0046oo!;',
      ['as \\u0046oo', '\\u0046oo!'],
    ],
    [
      'as assertion with a braced unicode escape identifier',
      'declare const value: any; const r = \\u{76}alue as \\u{46}oo;',
      ['as \\u{46}oo'],
    ],
    [
      'as assertion with a literal non-ASCII identifier control',
      'declare const value: any; const r = value as Té;',
      ['as Té'],
    ],
    [
      'as assertion with an ASCII identifier control',
      'declare const value: any; const r = value as Foo;',
      ['as Foo'],
    ],
    ['as const stays excluded control', 'declare const value: any; const r = 4 as const;', []],
    [
      'property name with a unicode escape is a member name, not a keyword',
      'declare const obj: any; const r = obj.\\u0064elete!;',
      ['obj.\\u0064elete!'],
    ],
    [
      'type reference with unicode-escaped name and argument',
      'declare const value: any; const r = value as \\u0041rray<\\u0073tring>;',
      ['as \\u0041rray<\\u0073tring>'],
    ],
    [
      'unicode-escaped keyword is an ordinary identifier, not `as`',
      'declare const value: any; const r = value \\u0061s string;',
      [],
    ],
    [
      'optional property with a unicode-escaped key in a type literal',
      'declare const value: any; const r = value as { \\u0061?: string };',
      ['as {\\u0061 ?: string}'],
    ],
    [
      'mapped type with a unicode-escaped key',
      'declare const value: any; const r = value as { [\\u004B in keyof T]: string };',
      ['as {[\\u004B in keyof T]: string}'],
    ],
    [
      'let as a binding name in a for-of header is not an as assertion',
      'declare const v: any; for (let as of [1]) {}',
      [],
    ],
    [
      'let as a binding name in a for-in header is not an as assertion',
      'declare const v: any; for (let as in { a: 1 }) {}',
      [],
    ],
    [
      'as assertion after a let initializer control',
      'declare const v: any; let x = v as string',
      ['as string'],
    ],
    ['declaration named as control', 'let as = 1;', []],
    ['const as a binding name in a for-of header control', 'for (const as of [1]) {}', []],
    ['var as a binding name in a for-of header control', 'for (var as of [1]) {}', []],
    ['bare as a binding name in a for-of header control', 'for (as of [1]) {}', []],
    [
      'as assertion inside a for-of body control',
      'declare const v: any; for (const x of [1]) { const y = v as string; }',
      ['as string'],
    ],
    [
      'as assertion after an object literal let property control',
      'declare const v: any; const o = { let: 1 }; const z = v as string;',
      ['as string'],
    ],
    [
      'as assertion after a member named let control',
      'declare const v: any; obj.let as string;',
      ['as string'],
    ],
    [
      'postfix non-null assertion on import.meta keeps the keyword prefix',
      'const result = import.meta!;',
      ['import.meta!'],
    ],
    [
      'postfix non-null assertion on an optional call keeps its receiver',
      'declare const fn: (() => void) | undefined; const result = fn?.()!;',
      ['fn?.(...)!'],
    ],
    [
      'postfix non-null assertion on a plain call control',
      'declare const fn: (() => void) | undefined; const r = fn()!;',
      ['fn(...)!'],
    ],
    [
      'optional call without a non-null assertion control',
      'declare const fn: (() => void) | undefined; fn?.();',
      [],
    ],
    [
      'postfix non-null assertion on a member chain control',
      'declare const a: any; const r = a.b!;',
      ['a.b!'],
    ],
    ['import.meta without a non-null assertion control', 'import.meta;', []],
    [
      'postfix non-null assertion on new.target keeps the metaproperty receiver',
      'export function make(): Function {\n  return new.target!;\n}',
      ['new.target!'],
    ],
    ['plain target non-null assertion control', 'const t = target!;', ['target!']],
    ['new expression call non-null assertion control', 'new F()!;', ['F(...)!']],
    ['member of a new expression non-null assertion control', 'new F().x!;', ['x!']],
    [
      'new.target without a non-null assertion control',
      'const r = new.target;\nconst y = v as string;',
      ['as string'],
    ],
    [
      'generic constructor type keeps its type parameters',
      'declare const value: unknown;\nexport const make = value as new <T>(value: T) => T;',
      ['as new<T>(value: T) => T'],
    ],
    [
      'changed generic constructor return type is a different key',
      'declare const value: unknown;\nexport const make = value as new <T>(value: T) => Array<T>;',
      ['as new<T>(value: T) => Array<T>'],
    ],
    [
      'generic abstract constructor type keeps its type parameters',
      'declare const value: unknown;\nexport const make = value as abstract new <T>(value: T) => T;',
      ['as abstract new<T>(value: T) => T'],
    ],
    [
      'generic constructor with constrained and defaulted parameters',
      'declare const v: unknown; const m = v as new <T extends Array<U>, U = string>(v: T) => T;',
      ['as new<T extends Array<U>, U = string>(v: T) => T'],
    ],
    [
      'non-generic constructor with parameter list control',
      'declare const value: unknown;\nexport const make = value as new (value: number) => string;',
      ['as new (value: number) => string'],
    ],
    [
      'non-generic constructor without parameters control',
      'declare const value: unknown;\nexport const make = value as new () => object;',
      ['as new () => object'],
    ],
    [
      'generic function type with a defaulted parameter control',
      'declare const v: unknown; const f = v as <T = string>(v: T) => T;',
      ['as <T = string>(v: T) => T'],
    ],
    ['less-than comparison assignment stays clean control', 'const x = a < b = c > d;', []],
    [
      'generic generator function declarations are not angle assertions',
      'export const g = function* <T>(value: T) { yield value; };\nexport default function* <U>(value: U) { yield value; }',
      [],
    ],
    [
      'async generic generator function declaration is not an angle assertion',
      'export const g = async function* <T>(value: T) { yield value; };',
      [],
    ],
    [
      'generic generator method in a class is not an angle assertion',
      'class C { *<T>(x: T) {} }',
      [],
    ],
    [
      'generic generator method in an object literal is not an angle assertion',
      'const o = { *<T>(x: T) {} };',
      [],
    ],
    [
      'assertion inside a generic generator body is still detected control',
      'export const g = function* <T>(value: T) { yield value as string; };',
      ['as string'],
    ],
    [
      'multiplication by an assertion stays an assertion control',
      'declare const x: number; const y = this * <number>x;',
      ['as number'],
    ],
    [
      'yield star of an assertion stays an assertion control',
      'declare const x: number; function* g() { yield* <number>x; }',
      ['as number'],
    ],
    [
      'in operator after an as type ends the assertion',
      'export const x = value as string in { a: 1 };',
      ['as string'],
    ],
    [
      'instanceof operator after an as type ends the assertion',
      'export const x = value as object instanceof Object;',
      ['as object'],
    ],
    ['plain as assertion control', 'export const x = value as string;', ['as string']],
    ['mapped type in keyword control', 'type M<T> = { [K in keyof T]: T[K] };', []],
    [
      'angle assertion after an export brace list',
      'declare const value: unknown;\nexport {}\n<string>value;',
      ['as string'],
    ],
    [
      'angle assertion after a semicolonless variable declaration',
      'declare const value: unknown;\nlet y: number\n<string>value;',
      ['as string'],
    ],
    [
      'angle assertion after a declare let declaration',
      'declare const value: unknown;\nexport declare let y: number\n<string>value;',
      ['as string'],
    ],
    [
      'angle assertion after a declared variable with a generic type',
      'declare const value: unknown;\nlet y: Record<string, number>\n<string>value;',
      ['as string'],
    ],
    [
      'angle assertion after the last declarator without an initializer',
      'declare const value: unknown;\nlet a = 1, b: string\n<string>value;',
      ['as string'],
    ],
    [
      'angle assertion after a type alias control',
      'declare const value: unknown;\ntype X = string\n<string>value;',
      ['as string'],
    ],
    [
      'initialized declaration continues as a comparison control',
      'declare const value: unknown;\nlet y = value\n<string>value;',
      [],
    ],
    [
      'initialized const declaration continues as a comparison control',
      'declare const value: unknown;\nconst x = value\n<string>value;',
      [],
    ],
    [
      'initialized declarator with a later declarator control',
      'declare const value: unknown;\nlet a = 1, b = 2\n<string>value;',
      [],
    ],
    [
      'exported initialized const continues as a comparison control',
      'declare const value: unknown;\nexport const y: number = 1\n<string>value;',
      [],
    ],
    [
      'postfix non-null assertion on an optional index keeps its receiver',
      'declare const a: (string | undefined)[] | undefined; export const v = a?.[0]!;',
      ['a?.[0]!'],
    ],
    [
      'postfix non-null assertion on a chained optional index keeps its receiver',
      'declare const a: any; export const v = a?.b?.[0]!;',
      ['a?.b?.[0]!'],
    ],
    [
      'postfix non-null assertion on an index control',
      'declare const a: any; export const v = a[0]!;',
      ['a[0]!'],
    ],
    [
      'postfix non-null assertion on a string index control',
      "declare const a: any; export const v = a['k']!;",
      ["a['k']!"],
    ],
    [
      'regex after a semicolonless type alias is not scanned as code',
      'declare const input: string;\ntype X = string\n/value as Fake/.test(input);\nconst checked = input as string;',
      ['as string'],
    ],
    [
      'regex after a semicolonless exported type alias',
      'declare const input: string;\nexport type X = string\n/foo as bar/.test(input);',
      [],
    ],
    [
      'regex after a semicolonless ambient function declaration',
      'declare const input: string;\ndeclare function f(): string\n/foo as bar/.test(input);',
      [],
    ],
    [
      'regex after a semicolonless ambient const declaration',
      'declare const input: string;\ndeclare const k: number\n/foo as bar/.test(input);',
      [],
    ],
    [
      'regex after an export brace list',
      'declare const input: string;\nexport {}\n/foo as bar/.test(input);',
      [],
    ],
    [
      'regex after a semicolonless variable declaration without an initializer',
      'declare const input: string;\nlet z: number\n/a as B/.test(input);',
      [],
    ],
    [
      'regex after an exported ambient declaration',
      'declare const input: string;\nexport declare const k: number\n/foo as bar/.test(input);',
      [],
    ],
    [
      'regex after a type alias with a semicolon control',
      'declare const input: string;\ntype X = string;\n/foo as bar/.test(input);',
      [],
    ],
    [
      'regex after an interface body control',
      'declare const input: string;\ninterface I { a: number }\n/foo as bar/.test(input);',
      [],
    ],
    [
      'division across a newline after an initialized declaration control',
      'declare const input: string;\nlet z = 1\n/ 2;',
      [],
    ],
    ['division on the same line control', 'const a = 1; const b = a / 2;', []],
    [
      'angle assertion after an ambient function declaration still counts',
      'declare const input: string;\ndeclare function f(): string\n<string>input;',
      ['as string'],
    ],
    [
      'angle assertion starting a case clause body with an arrow function',
      'declare const value: unknown;\nswitch (value) {\n  case <string>(value): () => 1;\n}',
      ['as string'],
    ],
    [
      'angle assertion starting a case clause body with a typed arrow function',
      'declare const value: unknown;\nswitch (value) {\n  case <string>(value): (x: number) => x;\n}',
      ['as string'],
    ],
    [
      'angle assertion in a case clause with a break body control',
      'declare const value: unknown;\nswitch (value) {\n  case <string>value: break;\n}',
      ['as string'],
    ],
    [
      'angle assertion call in a case clause with a break body control',
      'declare const value: unknown;\nswitch (value) {\n  case <string>(value): break;\n}',
      ['as string'],
    ],
    [
      'angle assertion in an if statement control',
      'declare const c: boolean; declare const v: unknown; if (c) <string>v;',
      ['as string'],
    ],
    [
      'angle assertion in a ternary control',
      'declare const c: boolean; declare const v: unknown; const x = c ? <string>v : null;',
      ['as string'],
    ],
    [
      'generic arrow with a return type is not an angle assertion control',
      'const f = <T>(x: T): T => x;',
      [],
    ],
    [
      'angle assertion in a ternary with an arrow alternative control',
      'declare const c: boolean; declare const value: unknown; const x = c ? <Foo>(value) : () => 1;',
      ['as Foo'],
    ],
    [
      'namespace import binding named as is not an assertion',
      'import * as as from "./mod.js";\nexport const value: number = as.y;',
      [],
    ],
    [
      'namespace export binding named as is not an assertion',
      'export * as as from "./mod.js";',
      [],
    ],
    ['namespace import with a normal binding control', 'import * as ns from "./mod.js";', []],
    ['named import alias named as control', 'import { x as as } from "./mod.js";', []],
    ['default import named as control', 'import as from "./mod.js";', []],
    ['declared binding named as control', 'declare const as: {y: number}; as.y;', []],
    [
      'namespace import binding named as with a real assertion control',
      'import * as as from "./mod.js"; const y = v as string;',
      ['as string'],
    ],
    [
      'default plus namespace import binding named as is not an assertion',
      'import widget, * as as from "./mod.js";\nexport const value: number = as.y;\nvoid widget;',
      [],
    ],
    [
      'type default plus namespace import binding named as is not an assertion',
      'import type widget, * as as from "./m";',
      [],
    ],
    [
      'default plus namespace import with a normal binding control',
      'import widget, * as ns from "./mod.js";',
      [],
    ],
    ['default import only control', 'import widget from "./mod.js";', []],
    [
      'type default plus namespace import with a normal binding control',
      'import type widget, * as ns from "./m";',
      [],
    ],
    [
      'default plus namespace import binding named as with a real assertion control',
      'import widget, * as as from "./mod.js"; const y = v as string;',
      ['as string'],
    ],
    [
      'postfix non-null assertion on a generic call keeps its callee',
      "declare function parse<T>(text: string): T;\nexport const asserted = parse<string>('value')!;",
      ['parse<...>(...)!'],
    ],
    [
      'postfix non-null assertion on a generic method call keeps its callee',
      "declare const obj: { m<T>(t: string): T };\nexport const meth = obj.m<string>('value')!;",
      ['obj.m<...>(...)!'],
    ],
    [
      'postfix non-null assertion on a generic call of a chained call keeps the callee',
      'g().h<string>()!;',
      ['h<...>(...)!'],
    ],
    [
      'postfix non-null assertion on a generic call with an object type argument',
      "parse<{ a: string }>({ a: 'x' })!;",
      ['parse<...>(...)!'],
    ],
    [
      'postfix non-null assertion on a generic call with a space before the angle',
      "parse <string>('v')!;",
      ['parse<...>(...)!'],
    ],
    [
      'postfix non-null assertion on an optional generic call keeps its receiver',
      'obj?.m<string>()!;',
      ['obj?.m<...>(...)!'],
    ],
    [
      'postfix non-null assertion on a generic call with a plain call control',
      "parse('value')!;",
      ['parse(...)!'],
    ],
    [
      'angle assertion is not affected by generic call keys control',
      'const x = <string>value;',
      ['as string'],
    ],
    ['instantiation expression key stays control', 'a.b<string>!;', ['a.b<...>!']],
    [
      'relational comparison followed by prefix negation is not an instantiation assertion',
      'declare const a: number; declare const b: number; declare const c: boolean;\nexport const compared = a < b > !c;',
      [],
    ],
    [
      'relational comparison followed by double prefix negation is not an instantiation assertion',
      'declare const a: number; declare const b: number; declare const c: boolean;\nconst x = a < b > !!c;',
      [],
    ],
    [
      'relational comparison with a parenthesized operand followed by prefix negation is not an assertion',
      'declare const a: number; declare const b: number; declare const c: boolean;\nconst x = a < (b + 1) > !c;',
      [],
    ],
    [
      'relational comparison keeps a genuine postfix assertion on its right operand',
      'declare const a: number; declare const b: number; declare const c: boolean;\nconst x = a < b > c!;',
      ['c!'],
    ],
    [
      'relational comparison keeps assertions on both operands but not the prefix negation',
      'declare const a: any; declare const b: any; declare const c: boolean;\nconst x = a! < b! > !c;',
      ['a!', 'b!'],
    ],
    ['double postfix non-null assertion stays counted', 'x!!;', ['x!', 'x!!']],
    [
      'postfix non-null assertion with whitespace before the bang stays counted',
      'declare const x: number | undefined; x !',
      ['x!'],
    ],
    [
      'top-level get as (unknown) followed by a standalone block is an assertion',
      'declare const get: unknown;\nget as (unknown)\n{}',
      ['as (unknown)'],
    ],
    [
      'top-level set as (unknown) followed by a standalone block is an assertion',
      'declare const set: unknown;\nset as (unknown)\n{ const z = 1; void z; }',
      ['as (unknown)'],
    ],
    [
      'top-level async as (unknown) followed by a standalone block is an assertion',
      'declare const async: unknown;\nasync as (unknown)\n{}',
      ['as (unknown)'],
    ],
    [
      'get as (unknown) inside a statement block stays an assertion',
      'declare const get: unknown;\nif (get) { const x = get as (unknown); }',
      ['as (unknown)'],
    ],
    [
      'get as (unknown) inside an arrow body stays an assertion',
      'declare const get: unknown;\nconst f = () => { return get as (unknown); };',
      ['as (unknown)'],
    ],
    [
      'optional generic call non-null assertion keeps its receiver',
      "declare const f: (<T>(x: T) => T) | undefined;\nexport const h = f?.<string>('a')!;",
      ['f?.<...>(...)!'],
    ],
    [
      'optional generic method call non-null assertion keeps its receiver',
      "declare const n: { m: (<T>(x: T) => T) | undefined };\nexport const i = n.m?.<string>('a')!;",
      ['n.m?.<...>(...)!'],
    ],
    [
      'optional generic call on a chained call keeps the optional call key',
      "declare function g(): (<T>(x: T) => T) | undefined;\nexport const e = g()?.<string>('a')!;",
      ['?.<...>(...)!'],
    ],
    [
      'optional generic call assertion keeps a following as assertion',
      "declare const f: (<T>(x: T) => T) | undefined;\nconst x = f?.<string>('a')! as string;",
      ['f?.<...>(...)!', 'as string'],
    ],
    [
      'optional generic call without a non-null assertion has no sites',
      "declare const f: (<T>(x: T) => T) | undefined;\nconst x = f?.<string>('a');",
      [],
    ],
    [
      'plain optional call non-null assertion stays as control',
      "declare const f: ((x: string) => string) | undefined;\nconst x = f?.('a')!;",
      ['f?.(...)!'],
    ],
    [
      'chained plain optional call non-null assertion stays as control',
      "declare function g(): ((x: string) => string) | undefined;\nconst x = g()?.('a')!;",
      ['?.(...)!'],
    ],
    [
      'optional generic member call non-null assertion stays as control',
      "const x = obj?.m<string>('v')!;",
      ['obj?.m<...>(...)!'],
    ],
    [
      'interface setter signature named as is a member, not an assertion',
      'interface I {\n  set as(v: unknown);\n}',
      [],
    ],
    [
      'type literal setter signature named as is a member, not an assertion',
      'type T = { set as(v: unknown) };',
      [],
    ],
    [
      'interface setter signature before a line break is a member, not an assertion',
      'interface I {\n  set as(v: unknown)\n}',
      [],
    ],
    ['class setter named as stays as control', 'class C { set as(v: unknown) {} }', []],
    [
      'object literal getter named as stays as control',
      'const o = { get as() { return 1; } };',
      [],
    ],
    [
      'ordinary assertion after a variable named get stays as control',
      'declare const get: unknown;\nconst v = get as (Foo);',
      ['as (Foo)'],
    ],
    [
      'ambient class setter signature named as is a member, not an assertion',
      'export declare class C { set as(v: unknown); }',
      [],
    ],
    [
      'ambient class setter signature named as with modifiers is a member',
      'declare class C { protected set as(v: unknown); }',
      [],
    ],
    [
      'ambient abstract class setter signature named as is a member',
      'export declare abstract class B { protected set as(v: unknown); }',
      [],
    ],
    [
      'abstract class setter signature named as is a member',
      'export abstract class A { abstract set as(v: unknown); }',
      [],
    ],
    [
      'class in an ambient namespace setter signature named as is a member',
      'declare namespace N { export class C { set as(v: unknown); } }',
      [],
    ],
    [
      'class in an ambient module setter signature named as is a member',
      'declare module "m" { export class E { set as(v: unknown); } }',
      [],
    ],
    [
      'class in a nested ambient namespace setter signature named as is a member',
      'declare namespace N { namespace P { class C { set as(v: unknown); } } }',
      [],
    ],
    [
      'ambient class getter named as stays as control',
      'declare class C { get as(): unknown; }',
      [],
    ],
    [
      'ambient class static method named as stays as control',
      'declare class C { static as(v: unknown): void; }',
      [],
    ],
    ['concrete class setter named as stays as control', 'class C { set as(v: unknown) {} }', []],
    [
      'declare class field assertion stays as control',
      'declare class C { x: y as (Foo); }',
      ['as (Foo)'],
    ],
    [
      'non-ambient namespace class setter-shaped assertion stays counted',
      'namespace N { export class C { set as(v: unknown); } }',
      ['as (v: unknown)'],
    ],
    [
      'angle assertion as the right operand of a comparison after a closed do-while block',
      'declare const value: any; declare const other: any; do {} while (other < <string>value);',
      ['as string'],
    ],
    [
      'angle assertion right of a comparison after a closed function block',
      'function f() {} const x = a < <string>b;',
      ['as string'],
    ],
    [
      'angle assertion right of a comparison in a call after a closed function block',
      'function f() {} fn(a < <string>b);',
      ['as string'],
    ],
    [
      'angle assertion right of a comparison with no earlier block stays counted',
      'const x = a < <string>b;',
      ['as string'],
    ],
    [
      'comparison with prefix negation after a closed block is not an assertion',
      'function f() {} const x = a < b > !c;',
      [],
    ],
    [
      'mapped type key remapping in an expression-context type argument is not an assertion',
      "type Keys = 'a' | 'b';\nexport const x = Array<{ [K in Keys as K]: number }>;",
      [],
    ],
    [
      'mapped type key remapping in a generic call type argument is not an assertion',
      "type Keys = 'a' | 'b';\nexport const y = f<{ [K in Keys as K]: number }>();",
      [],
    ],
    [
      'mapped type key remapping in a constructor type argument is not an assertion',
      "type Keys = 'a';\nexport const m = new Map<string, { [K in Keys as K]: number }>();",
      [],
    ],
    [
      'mapped type key remapping in a heritage type argument is not an assertion',
      "type Keys = 'a';\nclass D extends Base<{ [K in Keys as K]: number }> {}",
      [],
    ],
    [
      'mapped type key remapping in nested type arguments is not an assertion',
      "type Keys = 'a';\nexport const z = Array<Array<{ [K in Keys as K]: number }>>;",
      [],
    ],
    [
      'mapped type key remapping in a type annotation stays as control',
      "type Keys = 'a';\nexport const x: Array<{ [K in Keys as K]: number }> = [];",
      [],
    ],
    [
      'mapped type key remapping in an interface property stays as control',
      "type Keys = 'a';\ninterface I { v: Array<{ [K in Keys as K]: number }> }",
      [],
    ],
    [
      'mapped type key remapping in a return type stays as control',
      "type Keys = 'a';\ndeclare function g(): Array<{ [K in Keys as K]: number }>;",
      [],
    ],
    [
      'object literal computed key with in and as stays counted as control',
      'const o = { [k in src as any]: 1 };',
      ['as any'],
    ],
    ['index expression with as stays counted as control', 'obj[key as K];', ['as K']],
    [
      'angle assertion after a two-sided comparison is counted',
      'declare const a: any, b: any, value: unknown;\nconst r = a < b > <any>value;',
      ['as any'],
    ],
    [
      'angle assertion of a parenthesized operand after a comparison is counted',
      'declare const a: any, b: any, value: unknown;\nconst r = a < b > <any>(value);',
      ['as any'],
    ],
    [
      'angle assertion with a literal type after a comparison is counted',
      'declare const a: any, b: any, value: unknown;\nconst r = a < b > <42>value;',
      ['as 42'],
    ],
    [
      'angle assertion after an instantiation-shaped comparison is counted',
      'declare function fn<T>(): T;\ndeclare const x: any, y: any;\nconst r = fn<number> <string>x;',
      ['as string'],
    ],
    [
      'spaced angle assertion after an instantiation-shaped comparison is counted',
      'declare function fn<T>(): T;\ndeclare const x: any, y: any;\nconst r = fn<number> < x > y;',
      ['as x'],
    ],
    [
      'angle assertion after a shift comparison stays counted as control',
      'declare const a: any, b: any, value: unknown;\nconst r = a << b > <any>value;',
      ['as any'],
    ],
    [
      'angle assertion after a leftward comparison stays counted as control',
      'declare const a: any, b: any, value: unknown;\nconst r = a > b < <any>value;',
      ['as any'],
    ],
    [
      'comparison followed by prefix negation stays uncounted as control',
      'declare const a: any, b: any, c: boolean;\nconst r = a < b > !c;',
      [],
    ],
    [
      'instantiation expression non-null assertion stays as control',
      'declare function fn<T>(): T;\nconst r = fn<number>!;',
      ['fn<...>!'],
    ],
    [
      'instantiation expression as assertion stays as control',
      'declare function fn<T>(): T;\nconst r = fn<number> as unknown;',
      ['as unknown'],
    ],
    [
      'optional generic method inside a type literal heritage argument is not an assertion',
      'interface Base<T> {}\nexport interface X extends Base<{\n  a(): void\n  foo?<U>(): void\n}> {}',
      [],
    ],
    [
      'optional generic method in a one-line heritage type literal argument is not an assertion',
      'interface Base<T> {}\nexport interface X extends Base<{ foo?<U>(): void }> {}',
      [],
    ],
    [
      'optional generic method inside a class heritage type argument is not an assertion',
      'declare class Base<T> {}\nclass X extends Base<{ foo?<U>(): void }> {}',
      [],
    ],
    [
      'optional generic method inside an expression generic call type argument is not an assertion',
      'declare function f<T>(): T;\nconst x = f<{ foo?<U>(): void }>();',
      [],
    ],
    [
      'optional generic method in an interface body stays as control',
      'interface I { foo?<U>(): void }',
      [],
    ],
    [
      'optional generic method in a type alias type argument stays as control',
      'type B<T> = {};\ntype X = B<{ foo?<U>(): void }>;',
      [],
    ],
    [
      'optional generic method in a type annotation stays as control',
      'declare const x: Base<{ foo?<U>(): void }>;',
      [],
    ],
    [
      'non-optional generic method in a heritage argument stays as control',
      'interface X extends Base<{ a(): void; foo<U>(): void }> {}',
      [],
    ],
    [
      'call to an identifier named as after an if block is not an assertion',
      'declare const as: (x: unknown) => void;\nif (true) {} as(1);',
      [],
    ],
    [
      'call to an identifier named as after a function block is not an assertion',
      'declare const as: (x: unknown) => void;\nfunction f() {} as(1);',
      [],
    ],
    [
      'call to an identifier named as after a labelled block is not an assertion',
      'declare const as: (x: unknown) => void;\nlabel: {} as(1);',
      [],
    ],
    [
      'call to an identifier named as after a try/catch block is not an assertion',
      'declare const as: (x: unknown) => void;\ntry {} catch {} as(1);',
      [],
    ],
    [
      'call to an identifier named as after a switch block is not an assertion',
      'declare const as: (x: unknown) => void;\nswitch (1) { default: } as(1);',
      [],
    ],
    [
      'call to an identifier named as after a standalone block is not an assertion',
      'declare const as: (x: unknown) => void;\n{ } as(1);',
      [],
    ],
    [
      'call to an identifier named as after a control header is not an assertion',
      'declare const as: (x: unknown) => void;\nif (true) as(1);',
      [],
    ],
    [
      'as assertion on an object literal stays counted as control',
      'declare const as: (x: unknown) => void;\nconst o = {} as(1);',
      ['as (1)'],
    ],
    [
      'mapped type key remap with an object type literal in its constraint is not an assertion',
      'type M = { [K in keyof { a: 1 } as K]: number };\nexport const m: M = { a: 1 };',
      [],
    ],
    [
      'mapped type key remap with an intersected object type literal constraint is not an assertion',
      'type M = { [K in keyof T & { id: string } as K]: number };',
      [],
    ],
    [
      'mapped type key remap with a record object type literal constraint is not an assertion',
      'type M = { [K in keyof Record<string, { x: 1 }> as K]: number };',
      [],
    ],
    [
      'mapped type key remap without an object literal constraint stays as control',
      'type M = { [K in keyof T as K]: number };',
      [],
    ],
    [
      'regex after a labeled break is not division',
      'declare const input: string;\nouter: while (true) {\n  break outer\n  /value as Fake/.test(input);\n}',
      [],
    ],
    [
      'regex after a labeled continue is not division',
      'declare const input: string;\nouter: while (true) {\n  continue outer\n  /value as Fake/.test(input);\n}',
      [],
    ],
    [
      'regex after debugger is not division',
      'declare const input: string;\ndebugger\n/value as Fake/.test(input);',
      [],
    ],
    [
      'angle assertion after a labeled break is counted',
      'declare const value: unknown;\nouter: while (true) {\n  break outer\n  <string>value;\n}',
      ['as string'],
    ],
    [
      'angle assertion after a labeled continue is counted',
      'declare const value: unknown;\nouter: while (true) {\n  continue outer\n  <string>value;\n}',
      ['as string'],
    ],
    [
      'angle assertion after a debugger statement is counted',
      'declare const value: unknown;\ndebugger\n<string>value;',
      ['as string'],
    ],
    [
      'member named debugger does not end the statement',
      'declare const value: unknown;\nconst o = { debugger: 1 };\no.debugger\n<string>value;',
      [],
    ],
    [
      'as assertion on the line after a labeled break stays counted',
      'declare const value: unknown;\nouter: while (true) {\n  break outer\n  value as Fake;\n}',
      ['as Fake'],
    ],
    [
      'real division before as stays counted as control',
      'declare const a: any, b: any;\nconst r = a / b as any;',
      ['as any'],
    ],
    [
      'division on the same line as break is not a regex',
      'declare const a: any, b: any;\nconst r = a / b;',
      [],
    ],
    [
      'member named break does not end the statement',
      'declare const value: unknown;\nconst o = { break: 1 };\no.break\n<string>value;',
      [],
    ],
    [
      'regex after a switch-case break is not division',
      'declare const x: any;\nswitch (1) { case 1: break\n /foo as Bar/.test(x); }',
      [],
    ],
    [
      'regex after an unlabeled break is not division',
      'declare const x: any;\nfor (;;) { break\n /foo as Bar/.test(x); }',
      [],
    ],
    [
      'regex after a labeled break inside a labeled block is not division',
      'declare const x: any;\nlabel: { break label\n /foo as Bar/.test(x); }',
      [],
    ],
    [
      'mapped type key remap in a conditional type false branch is not an assertion',
      'export type X<T> = T extends string ? never : { [K in keyof T as K]: T[K] };',
      [],
    ],
    [
      'mapped type key remap in a conditional type true branch stays as control',
      'export type X<T> = T extends string ? { [K in keyof T as K]: T[K] } : never;',
      [],
    ],
    [
      'mapped type key remap in both branches of a conditional type is not an assertion',
      'type M<T> = T extends { a: 1 } ? { [K in keyof T as K]: T[K] } : { [K in keyof T as K]: T[K] };',
      [],
    ],
    [
      'mapped type key remap in a nested conditional type is not an assertion',
      'type M<T> = T extends A ? U extends B ? { [K in keyof T as K]: T[K] } : never : never;',
      [],
    ],
    [
      'object literal computed key remap in an expression ternary stays counted as control',
      'const x = cond ? { [k in src as any]: 1 } : { [k in src2 as any]: 2 };',
      ['as any', 'as any'],
    ],
    [
      'as assertion on an object literal ternary branch stays counted as control',
      'const z = cond ? { a: 1 } : { b: 2 } as any;',
      ['as any'],
    ],
    [
      'property named default with an as assertion value is counted',
      'export const x: Record<string, unknown> = { default: { a: 1 } as Record<string, number> };',
      ['as Record<string, number>'],
    ],
    [
      'property named case with an as assertion value is counted',
      'export const x: Record<string, unknown> = { case: { a: 1 } as Record<string, number> };',
      ['as Record<string, number>'],
    ],
    [
      'assertions inside a switch case block stay counted as control',
      'declare const x: any;\nswitch (1) { case 1: { foo as Bar; } default: { baz as Qux; } }',
      ['as Bar', 'as Qux'],
    ],
    [
      'regex after a switch default clause stays a regex as control',
      'declare const x: any;\nswitch (1) { default:\n /foo as Bar/.test(x); }',
      [],
    ],
    [
      'second declarator definite assignment after a function-typed declarator is not a bang',
      'let a: () => void, b!: number;\nexport { a, b };',
      [],
    ],
    [
      'second declarator definite assignment after a void expression is not a bang',
      'let a = void 0, b!: number;',
      [],
    ],
    [
      'second declarator definite assignment after a void type is not a bang',
      'let a: void, b!: number;',
      [],
    ],
    [
      'non-null assertion on the next line after a void arrow expression stays counted as control',
      'const f = () => void 0\nb!.c;',
      ['b!'],
    ],
    [
      'generic type named as inside an as assertion is not a second assertion',
      'type as<T> = T;\ndeclare const value: unknown;\nconst x = value as as<string>;',
      ['as as<string>'],
    ],
    [
      'generic type named as in a parenthesized as type stays one assertion',
      'type as<T> = T;\ndeclare const value: unknown;\nconst x = value as (as<string>);',
      ['as (as<string>)'],
    ],
    [
      'generic type named as in a nested type reference stays one assertion',
      'type as<T> = T;\ndeclare const value: unknown;\nconst x = value as as<as<string>>;',
      ['as as<as<string>>'],
    ],
    [
      'generic type named as in a chained as assertion keeps both assertions',
      'type as<T> = T;\ndeclare const value: unknown;\nconst x = value as as<string> as any;',
      ['as as<string>', 'as any'],
    ],
    [
      'type reference named as in an annotation is not an assertion',
      'type as<T> = T;\ndeclare const value: unknown;\nlet y: as<string>;',
      [],
    ],
    [
      'generic type named as followed by an expression stays one assertion',
      'type as<T> = T;\ndeclare const value: unknown;\nconst x = value as as<string> + 1;',
      ['as as<string>'],
    ],
    [
      'assertion of a variable named as stays counted as control',
      'declare const as: any; const x = as as string;',
      ['as string'],
    ],
    [
      'assertion of a member named as stays counted as control',
      'declare const obj: any; const r = obj.as as string;',
      ['as string'],
    ],
    ['import alias named as stays control', 'import * as as from "./m";', []],
    [
      'shebang line text is not scanned for assertions',
      '#!/usr/bin/env node as Fake\ntype Fake = string;\ndeclare const value: Fake;\nexport const result = value as Fake;',
      ['as Fake'],
    ],
    [
      'shebang line with a bang and angle text is not scanned',
      '#!/usr/bin/env node! <string>value\nexport {};',
      [],
    ],
    ['shebang line only has no assertions', '#!/usr/bin/env node', []],
    [
      'shebang line with CRLF keeps the next line assertion',
      '#!/usr/bin/env node\r\nconst x = value as any;',
      ['as any'],
    ],
    [
      'chained as assertions over a type named as keep both sites',
      'type as = string;\ndeclare const value: unknown;\nconst result = value as as as string;',
      ['as as', 'as string'],
    ],
    [
      'two chained assertions of a type named as keep both sites',
      'type as = string;\ndeclare const value: unknown;\nconst x = value as as as as;',
      ['as as', 'as as'],
    ],
    [
      'chained generic type named as assertions keep both sites',
      'type as<T> = T;\ndeclare const value: unknown;\nconst x = value as as<string> as as<number>;',
      ['as as<string>', 'as as<number>'],
    ],
    [
      'assertion of a variable named as to a type named as stays counted as control',
      'declare const as: any; const x = as as as;',
      ['as as'],
    ],
    [
      'compact mapped type after a type-parameter list keeps its key remap uncounted',
      'type M<T>={[K in keyof T as K]:T[K]};',
      [],
    ],
    [
      'compact mapped type after a type alias head keeps its key remap uncounted',
      'type M<T>= {[K in keyof T as K]:T[K]};',
      [],
    ],
    [
      'compact conditional mapped type false branch keeps its key remap uncounted',
      'type M<T> = T extends string ? never : {[K in keyof T as K]:T[K]};',
      [],
    ],
    [
      'mapped type with a defaulted type parameter keeps its key remap uncounted',
      'type M<T=string>={[K in keyof T as K]:T[K]};',
      [],
    ],
    [
      'mapped type with a nested generic default keeps its key remap uncounted',
      'type M<T=Foo<Bar>>={[K in keyof T as K]:T[K]};',
      [],
    ],
    [
      'comparison after a type-argument annotation keeps >= an operator as control',
      'interface Foo<B> { b: B }\ndeclare const a: any, b: any;\nlet x: Foo<Bar> = a >= b;',
      [],
    ],
    [
      'compact type annotation before an assignment is not a comparison as control',
      'interface Foo<B> {}\nlet x: Foo<Bar>={};',
      [],
    ],
    [
      '>= comparison in an expression stays an operator as control',
      'function f(a: number, b: number) { return a>=b; }',
      [],
    ],
    [
      '>= comparison after a generic call stays an operator as control',
      'declare function f<T>(x: T): T;\ndeclare const y: number;\nconst r = f<number>(1)>=y;',
      [],
    ],
    [
      '>= comparison after an arrow body stays an operator as control',
      'const f = <T>(x: T) => x>=1;',
      [],
    ],
    [
      'comparison inside an if condition stays an operator as control',
      'declare const x: any, y: any;\nif (x<y) {}',
      [],
    ],
  ]) {
    assert.deepEqual(assertionsOf(source), expected, name);
  }

  assert.deepEqual(
    assertionsOf('<div>{type as (Foo)}</div>', { jsx: true }),
    ['as (Foo)'],
    'assertion after an identifier named type inside a JSX expression container',
  );
  assert.deepEqual(
    assertionsOf('export default type as { a: number };'),
    ['as {a: number}'],
    'export default type is an expression, not a type alias',
  );
  assert.deepEqual(
    sitesOf(
      '#!/usr/bin/env node as Fake\ntype Fake = string;\ndeclare const value: Fake;\nexport const result = value as Fake;',
    ),
    [{ key: 'as Fake', line: 4 }],
    'shebang line is skipped and later lines keep their numbers',
  );

  assert.deepEqual(
    assertionsOf('const x = typeof <p>Use this as example!</p>;', { jsx: true }),
    [],
    'JSX after typeof',
  );
  assert.deepEqual(
    assertionsOf('const x = void <p>Use this as example!</p>;', { jsx: true }),
    [],
    'JSX after void',
  );
  assert.deepEqual(
    assertionsOf(
      'declare const key: string, value: unknown; const x = key in <div></div>; const y = value as string;',
      { jsx: true },
    ),
    ['as string'],
    'JSX after in keeps the following assertion',
  );
  assert.deepEqual(
    assertionsOf('declare const key: string; const x = key in <div>Use this as example</div>;', {
      jsx: true,
    }),
    [],
    'JSX text after in is not scanned for assertions',
  );
  assert.deepEqual(
    assertionsOf('function f(xs) { for (const x of <div/>) {} }', { jsx: true }),
    [],
    'JSX after for-of',
  );
  assert.deepEqual(
    assertionsOf(
      'declare const cond: boolean;\nexport function f() {\n  do <div>Use this as example</div>;\n  while (cond);\n  return 1;\n}',
      { jsx: true },
    ),
    [],
    'JSX after do in a do-while statement',
  );
  assert.deepEqual(
    assertionsOf(
      'declare const cond: boolean; function f() { do <div>{cond as any}</div>; while (cond); }',
      {
        jsx: true,
      },
    ),
    ['as any'],
    'assertion inside JSX after do stays counted as control',
  );
  assert.deepEqual(
    assertionsOf('declare const obj: any;\nconst r = obj.default < div;', { jsx: true }),
    [],
    'a member name after the comparison is not JSX',
  );
  assert.deepEqual(
    assertionsOf('declare const obj: any;\nconst r = obj.do < div;', { jsx: true }),
    [],
    'a member named do before a comparison is not JSX',
  );

  const crOnly = sitesOf('const x = 1;\rconst y = value as string;');
  assert.deepEqual(crOnly, [{ key: 'as string', line: 2 }], 'CR line terminator');
  const ls = sitesOf('const x = 1;\u2028const y = value as string;');
  assert.deepEqual(ls, [{ key: 'as string', line: 2 }], 'U+2028 line terminator');
  const crlf = sitesOf('const x = 1;\r\nconst y = value as string;');
  assert.deepEqual(crlf, [{ key: 'as string', line: 2 }], 'CRLF counts once');
});
