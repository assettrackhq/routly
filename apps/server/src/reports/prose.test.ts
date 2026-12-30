import { expect, it } from 'vitest';
import { scrubAnswer } from './prose.js';
import type { Answer } from './spec.js';

const answer = (columns: string[], row: Record<string, string | number>): Answer => ({
  columns: columns.map((key) => ({ key, label: key })),
  rows: [row],
  totals: null,
  ranAt: '2026-03-02T00:00:00.000Z',
  credits: [],
});

it('holds back a prose column under the alias a metric gave it', () => {
  const query = { metrics: [{ field: 'address', agg: 'first', as: 'location' }] };
  expect(
    scrubAnswer(query, answer(['location', 'trips'], { location: '1 Harbour St', trips: 4 })),
  ).toMatchObject({
    columns: [{ key: 'trips' }],
    rows: [{ trips: 4 }],
  });
});

it('keeps a count of a prose field, aliased or under the field name', () => {
  const aliased = { metrics: [{ field: 'place', agg: 'countDistinct', as: 'places' }] };
  expect(scrubAnswer(aliased, answer(['places'], { places: 2 }))).toMatchObject({
    columns: [{ key: 'places' }],
    rows: [{ places: 2 }],
  });
  const bare = { metrics: [{ field: 'place', agg: 'count' }] };
  expect(scrubAnswer(bare, answer(['place'], { place: 3 }))).toMatchObject({
    columns: [{ key: 'place' }],
    rows: [{ place: 3 }],
  });
});
