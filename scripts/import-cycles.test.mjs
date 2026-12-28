// The cycle check itself is exercised on fixtures: one pair that imports each other, and one whose
// only reverse reference is a type import, which emits no JavaScript.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { baselineEdges, graphOf, newCycles } from './import-cycles.mjs';

const script = resolve(import.meta.dirname, 'import-cycles.mjs');
const fixtures = join(import.meta.dirname, 'fixtures/import-cycles');

test('a runtime cycle between two files is reported', () => {
  const root = join(fixtures, 'cycle');
  const cycles = newCycles(graphOf(root), { root });
  assert.deepEqual(cycles, ['a.ts -> b.ts -> a.ts']);
  const run = spawnSync(process.execPath, [script, root], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /a\.ts -> b\.ts -> a\.ts/);
  assert.match(run.stderr, /moving what both sides need into an independent module/);
});

test('a type-only import is not a runtime edge', () => {
  const root = join(fixtures, 'type-only');
  const graph = graphOf(root);
  assert.deepEqual(
    graph.get(join(root, 'a.ts')).map((file) => file.slice(root.length + 1)),
    [],
  );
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
