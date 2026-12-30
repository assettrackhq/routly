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

it('removes a count alias when a later prose metric writes text into its row', () => {
  const query = {
    metrics: [
      { field: 'place', agg: 'count', as: 'where' },
      { field: 'place', agg: 'first', as: 'where' },
    ],
  };
  const scrubbed = scrubAnswer(query, {
    columns: [
      { key: 'where', label: 'Where' },
      { key: 'trips', label: 'Trips' },
    ],
    rows: [{ where: '1 Harbour Street', trips: 4 }],
    totals: { where: '1 Harbour Street', trips: 4 },
    ranAt: '2026-03-02T00:00:00.000Z',
    credits: [],
  });
  expect(scrubbed.columns.map((column) => column.key)).toEqual(['trips']);
  expect(scrubbed.rows).toEqual([{ trips: 4 }]);
  expect(scrubbed.totals).toEqual({ trips: 4 });
});

it('keeps a count alias when a prose metric comes before it', () => {
  const query = {
    metrics: [
      { field: 'place', agg: 'first', as: 'where' },
      { field: 'place', agg: 'count', as: 'where' },
    ],
  };
  expect(scrubAnswer(query, answer(['where'], { where: 4 }))).toMatchObject({
    columns: [{ key: 'where' }],
    rows: [{ where: 4 }],
  });
});

it('keeps a numeric count column when the answer is grouped by the prose field', () => {
  const query = { groupBy: ['place'], metrics: [{ field: 'place', agg: 'count' }] };
  expect(scrubAnswer(query, answer(['place'], { place: 3 }))).toMatchObject({
    columns: [{ key: 'place' }],
    rows: [{ place: 3 }],
  });
});

it('keeps a counted column whose totals line labels it Total', () => {
  const query = { metrics: [{ field: 'place', agg: 'countDistinct', as: 'places' }] };
  const scrubbed = scrubAnswer(query, {
    columns: [{ key: 'places', label: 'Places' }],
    rows: [{ places: 2 }],
    totals: { places: 'Total' },
    ranAt: '2026-03-02T00:00:00.000Z',
    credits: [],
  });
  expect(scrubbed.columns.map((column) => column.key)).toEqual(['places']);
  expect(scrubbed.rows).toEqual([{ places: 2 }]);
  expect(scrubbed.totals).toEqual({ places: 'Total' });
});
