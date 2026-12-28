import type { UnitCard, UnitView } from '@/api/schema';

export const appliesToUnit = (view: UnitView, unitId: string, groupIds: string[]): boolean => {
  if (!view.shownOn) return true;
  if ('unitId' in view.shownOn) return view.shownOn.unitId === unitId;
  return groupIds.includes(view.shownOn.groupId);
};

export const isReport = (card: UnitCard): boolean =>
  Boolean(
    card.config.reportId || card.config.widget || card.config.data === 'note' || card.config.text,
  );

export const titleOf = (card: UnitCard): string => {
  const title = card.config.title?.trim() || card.config.widget?.title?.trim();
  if (title) return title;
  switch (card.config.data) {
    case 'note':
    case 'info_format':
      return 'Unit information';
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
