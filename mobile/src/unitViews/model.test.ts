import { describe, expect, it } from 'vitest';
import type { UnitViews } from '@/api/schema';
import { infoCard, mapCard, noteCard, reportCard, videoCard } from './fixtures';
import { appliesToUnit, isReport, titleOf } from './model';

describe('unit-view model', () => {
  it('preserves all-unit, unit-group and per-unit views in server order', () => {
    const answer: UnitViews = {
      views: [
        { id: 'all', name: 'Fleet overview', version: 1, cards: [noteCard('first')] },
        { id: 'group', name: 'Group', shownOn: { groupId: 'g1' }, version: 1, cards: [infoCard()] },
        {
          id: 'unit',
          name: 'This unit',
          shownOn: { unitId: 'u1' },
          version: 1,
          cards: [videoCard()],
        },
      ],
      deleted: [],
    };
    expect(answer.views.map((one) => one.id)).toEqual(['all', 'group', 'unit']);
    expect(
      answer.views.filter((view) => appliesToUnit(view, 'u1', ['g1'])).map((view) => view.id),
    ).toEqual(['all', 'group', 'unit']);
    expect(
      answer.views.filter((view) => appliesToUnit(view, 'u1', [])).map((view) => view.id),
    ).toEqual(['all', 'unit']);
    expect(appliesToUnit({ ...answer.views[1]!, cards: [] }, 'u1', ['elsewhere'])).toBe(false);
  });
  it('uses report results for saved reports and notes, not native cards', () => {
    expect(isReport(reportCard())).toBe(true);
    expect(isReport(noteCard())).toBe(true);
    for (const card of [mapCard(), infoCard(), videoCard()]) expect(isReport(card)).toBe(false);
  });
  it('preserves configured titles and labels notes', () => {
    expect(titleOf(reportCard())).toBe('Seven-day trips');
    expect(titleOf(noteCard())).toBe('Unit information');
  });
});
