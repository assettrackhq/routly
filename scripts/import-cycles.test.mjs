// The cycle check itself is exercised on fixtures: one pair that imports each other, one whose
// only reverse reference is a type import, one pair per value binding named `type`, and one that
// closes the ring only through a module-level awaited dynamic import.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { baselineEdges, graphOf, newCycles } from './import-cycles.mjs';

const script = resolve(import.meta.dirname, 'import-cycles.mjs');
const fixtures = join(import.meta.dirname, 'fixtures/import-cycles');
const names = (root, file) =>
  graphOf(root)
    .get(join(root, file))
    .map((target) => target.slice(root.length + 1));

test('a runtime cycle between two files is reported', () => {
  const root = join(fixtures, 'cycle');
  const cycles = newCycles(graphOf(root), { root });
  assert.deepEqual(cycles, ['a.ts -> b.ts -> a.ts']);
  const run = spawnSync(process.execPath, [script, root], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /a\.ts -> b\.ts -> a\.ts/);
  assert.match(run.stderr, /moving what both sides need into an independent module/);
});

test('value bindings named type stay runtime edges', () => {
  const root = join(fixtures, 'value-type');
  const cycles = newCycles(graphOf(root), { root });
  assert.deepEqual(cycles, [
    'alias-export-a.ts -> alias-export-b.ts -> alias-export-a.ts',
    'alias-import-a.ts -> alias-import-b.ts -> alias-import-a.ts',
    'default-comma-a.ts -> default-comma-b.ts -> default-comma-a.ts',
    'default-type-a.ts -> default-type-b.ts -> default-type-a.ts',
  ]);
  const run = spawnSync(process.execPath, [script, root], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  for (const cycle of cycles) assert.ok(run.stderr.includes(cycle), cycle);
});

test('type-only imports and exports are not runtime edges', () => {
  const root = join(fixtures, 'type-only');
  const graph = graphOf(root);
  assert.deepEqual(names(root, 'a.ts'), []);
  assert.deepEqual(names(root, 'b.ts'), ['a.ts']);
  assert.deepEqual(newCycles(graph, { root }), []);
  const run = spawnSync(process.execPath, [script, root], { encoding: 'utf8' });
  assert.equal(run.status, 0);
});

test('dynamic imports, including module-level await import, are outside the check', () => {
  const root = join(fixtures, 'dynamic');
  const graph = graphOf(root);
  assert.deepEqual(names(root, 'a.ts'), ['b.ts']);
  assert.deepEqual(names(root, 'b.ts'), []);
  assert.deepEqual(newCycles(graph, { root }), []);
  const run = spawnSync(process.execPath, [script, root], { encoding: 'utf8' });
  assert.equal(run.status, 0);
});

test('a baseline edge allows the old cycle and an unlisted closing edge is new', () => {
  const root = join(fixtures, 'cycle');
  const graph = graphOf(root);
  const allowed = new Set(['a.ts -> b.ts', 'b.ts -> a.ts']);
  assert.deepEqual(newCycles(graph, { allowed, root }), []);
  const missingOne = new Set(['a.ts -> b.ts']);
  assert.deepEqual(newCycles(graph, { allowed: missingOne, root }), ['a.ts -> b.ts -> a.ts']);
  graph.get(join(root, 'b.ts')).splice(0);
  assert.deepEqual(newCycles(graph, { allowed, root }), []);
});

test('the server graph has no cycle outside its baseline and neither pair still cycles', () => {
  const repo = resolve(import.meta.dirname, '..');
  const root = join(repo, 'apps/server/src');
  const graph = graphOf(root);
  assert.deepEqual(newCycles(graph, { allowed: baselineEdges(), root }), []);
  const edge = (from, to) => graph.get(join(root, from)).includes(join(root, to));
  for (const [one, other] of [
    ['domain/settings/settings.ts', 'domain/settings/organization.ts'],
    ['adapters/engine/alerts.ts', 'adapters/engine/alertZones.ts'],
  ]) {
    assert.equal(edge(one, other) && edge(other, one), false, `${one} and ${other}`);
  }
});
