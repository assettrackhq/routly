import { expect, it } from 'vitest';
import type { UnitGroup } from '@/api';
import { unit } from '@/mock/fixtures/units';
import { sectionsOf } from './sections';

const of = (id: string, openEvents = 0) => unit(id, id, id, 'moving', { openEvents });
const group = (id: string, unitIds: string[], name = id): UnitGroup => ({
  id,
  name,
  unitIds,
  createdAt: '2026-01-01T00:00:00Z',
});
const drawn = (...args: Parameters<typeof sectionsOf>) =>
  sectionsOf(...args).map((one) => [one.name, one.units.map((u) => u.id), one.tasks]);

it('puts a unit under each of its groups in the fleet’s order, and those in none last', () => {
  const units = [of('v1', 2), of('v2', 1), of('v3'), of('v4', 4)];
  const groups = [group('a', ['v3', 'v1']), group('b', []), group('c', ['v1', 'v2'])];
  expect(drawn(units, groups, 'No group')).toEqual([
    ['a', ['v1', 'v3'], 2],
    ['b', [], 0],
    ['c', ['v1', 'v2'], 3],
    ['No group', ['v4'], 4],
  ]);
});

it('has no section for units in no group when there are none, and leaves out members not listed', () => {
  expect(drawn([of('v1')], [group('a', ['v1', 'gone'])], 'No group')).toEqual([['a', ['v1'], 0]]);
});

it('tells apart groups that share a name, one of them the last section’s', () => {
  const groups = [group('a', ['v1'], 'No group'), group('b', ['v1'], 'No group')];
  const ids = sectionsOf([of('v1'), of('v2')], groups, 'No group').map((one) => one.id);
  expect(new Set(ids).size).toBe(3);
});
