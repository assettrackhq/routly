import { expect, it } from 'vitest';
import { placesIn } from './near';

it('draws the lines a stretch of the list touches, and no others', () => {
  expect(placesIn([[0, 100]], 0, 1000, 50)).toEqual([0, 1]);
  expect(placesIn([[95, 201]], 0, 1000, 50)).toEqual([1, 2, 3, 4]);
  // A section that starts lower down, ends inside the stretch, or lies outside it.
  expect(placesIn([[0, 200]], 120, 1000, 50)).toEqual([0, 1]);
  expect(placesIn([[0, 1000]], 0, 3, 50)).toEqual([0, 1, 2]);
  expect(placesIn([[0, 200]], 500, 10, 50)).toEqual([]);
  expect(placesIn([[900, 1000]], 0, 10, 50)).toEqual([]);
});

it('adds the lines around the focused one, each once and in order', () => {
  const spans = [
    [500, 600],
    [100, 200],
  ] as const;
  expect(placesIn(spans, 0, 100, 50)).toEqual([2, 3, 10, 11]);
  expect(placesIn([spans[0], [550, 650]], 0, 100, 50)).toEqual([10, 11, 12]);
});
