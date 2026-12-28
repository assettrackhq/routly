import type { UnitCard, UnitGroup, UnitView } from '@/api/schema';

export const appliesToUnit = (view: UnitView, unitId: string, groups: UnitGroup[]): boolean => {
  if (!view.shownOn) return true;
  const shownOn = view.shownOn;
  if ('unitId' in shownOn) return shownOn.unitId === unitId;
  return groups.some((group) => group.id === shownOn.groupId && group.unitIds.includes(unitId));
};

/** Standard is first, but a stored Standard has its own cards rather than the default journey. */
export const viewsOf = (views: UnitView[], unitId: string, groups: UnitGroup[]): UnitView[] => {
  const standard = views.find((view) => view.id === 'standard');
  return [
    ...(standard ? [standard] : []),
    ...views.filter((view) => view.id !== 'standard' && appliesToUnit(view, unitId, groups)),
  ];
};

export const needsGroups = (views: UnitView[] | undefined, id: string): boolean => {
  const shownOn = views?.find((view) => view.id === id)?.shownOn;
  return shownOn == null || 'groupId' in shownOn;
};

export const isReport = (card: UnitCard): boolean => {
  // The report engine deliberately omits every sensor card, even one saved with a query.
  if (card.config.data === 'sensors') return false;
  return Boolean(
    card.config.reportId || card.config.widget || card.config.data === 'note' || card.config.text,
  );
};

export const titleOf = (card: UnitCard): string => {
  const title = card.config.title?.trim() || card.config.widget?.title?.trim();
  if (title) return title;
  switch (card.config.data) {
    case 'note':
    case 'info_format':
    case 'info':
      return 'Unit information';
    case 'map':
      return 'Location';
    case 'video':
      return 'Live cameras';
    case 'report':
      return 'Report';
    default:
      return 'Card';
  }
};
