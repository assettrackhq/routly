import { describe, expect, it } from 'vitest';
import type { UnitView } from '@/api/schema';
import { infoCard, mapCard, noteCard, reportCard, sensorCard, videoCard } from './fixtures';
import { appliesToUnit, isReport, titleOf, viewsOf } from './model';

describe('unit-view model', () => {
  it('preserves all-unit, unit-group and per-unit views in server order', () => {
    const views: UnitView[] = [
      { id: 'all', name: 'Fleet overview', version: 1, cards: [noteCard('first')] },
      { id: 'group', name: 'Group', shownOn: { groupId: 'g1' }, version: 1, cards: [infoCard()] },
      {
        id: 'unit',
        name: 'This unit',
        shownOn: { unitId: 'u1' },
        version: 1,
        cards: [videoCard()],
      },
    ];
    const groups = [
      { id: 'g1', name: 'Region', createdAt: '2026-07-26T00:00:00Z', unitIds: ['u1'] },
      { id: 'elsewhere', name: 'Other', createdAt: '2026-07-26T00:00:00Z', unitIds: ['u2'] },
    ];
    expect(viewsOf(views, 'u1', groups).map((one) => one.id)).toEqual(['all', 'group', 'unit']);
    expect(viewsOf(views, 'u1', [groups[1]!]).map((one) => one.id)).toEqual(['all', 'unit']);
    expect(viewsOf(views, 'u1', []).map((one) => one.id)).toEqual(['all', 'unit']);
  });
  it('puts one stored Standard first with its saved cards; other views keep server order', () => {
    const standard: UnitView = {
      id: 'standard',
      name: 'Stored Standard',
      version: 3,
      cards: [noteCard()],
      shownOn: { unitId: 'u2' },
    };
    const all: UnitView = { id: 'all', name: 'Fleet', version: 1, cards: [] };
    const chosen = viewsOf([all, standard], 'u1', []);
    expect(chosen.map((one) => one.id)).toEqual(['standard', 'all']);
    expect(chosen[0]).toBe(standard);
    expect(appliesToUnit(all, 'u1', [])).toBe(true);
    expect(appliesToUnit(standard, 'u2', [])).toBe(true);
  });
  it('uses report results for saved reports and notes, not native cards', () => {
    expect(isReport(reportCard())).toBe(true);
    expect(isReport(noteCard())).toBe(true);
    for (const card of [
      mapCard(),
      infoCard(),
      videoCard(),
      sensorCard(),
      sensorCard('inline', true),
    ])
      expect(isReport(card)).toBe(false);
  });
  it('keeps native presets and mismatched cards out of the report runner', () => {
    expect(
      isReport({
        ...videoCard(),
        config: { ...videoCard().config, widget: reportCard().config.widget },
      }),
    ).toBe(false);
    for (const card of [
      { ...reportCard(), config: { ...reportCard().config, data: 'events', show: 'list' } },
      { ...reportCard(), config: { ...reportCard().config, widget: undefined } },
    ])
      expect(isReport(card)).toBe(false);
    for (const show of [
      'number',
      'line',
      'bars',
      'pie',
      'stack',
      'meter',
      'rank',
      'spread',
      'grid',
      'delta',
      'column',
      'area',
      'spark',
      'calendar',
      'lanes',
      'uptime',
    ])
      expect(
        isReport({ ...reportCard(), config: { ...reportCard().config, data: 'events', show } }),
      ).toBe(true);
    expect(
      isReport({
        ...reportCard(),
        config: { ...reportCard().config, reportId: 'trips', widget: undefined },
      }),
    ).toBe(true);
  });
  it('preserves configured titles and labels notes', () => {
    expect(titleOf(reportCard())).toBe('Seven-day trips');
    expect(titleOf(noteCard())).toBe('Unit information');
  });
});
