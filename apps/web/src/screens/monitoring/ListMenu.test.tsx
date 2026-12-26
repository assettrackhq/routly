import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { UnitGroup } from '@/api';
import type { MenuItem } from '@/components/ui/menu';
import { unit } from '@/mock/fixtures/units';

const menu = vi.hoisted(() => ({ items: [] as unknown[] }));
vi.mock('@/components/ui/menu', () => ({
  MoreMenu: ({ items }: { items: unknown[] }) => {
    menu.items = items;
    return null;
  },
}));

import { ListMenu } from './ListMenu';

const units = ['v1', 'v2', 'v3'].map((id) => unit(id, id, id, 'moving', {}));
const GROUPS: UnitGroup[] = [
  { id: 'a', name: 'All units', unitIds: ['v1', 'v2', 'gone'], createdAt: '' },
  { id: 'b', name: 'Vans', unitIds: [], createdAt: '' },
];

function rows(groupId: string | null) {
  renderToStaticMarkup(
    <ListMenu
      units={units}
      groups={GROUPS}
      groupId={groupId}
      onGroup={() => {}}
      grouped
      onGrouped={() => {}}
      onBadges={() => {}}
    />,
  );
  return menu.items as MenuItem[];
}

it('lists every unit, the groups, the switch and the badges, each with what it counts', () => {
  const items = rows(null);
  expect(items.map((item) => [item.label, item.value, item.pressed, item.on])).toEqual([
    ['All units', '3', true, undefined],
    ['All units', '2', false, undefined],
    ['Vans', '0', false, undefined],
    ['Group the list', undefined, undefined, true],
    ['Badges in the list', undefined, undefined, undefined],
  ]);
  // A group may be named as another row is.
  expect(new Set(items.map((item) => item.key ?? item.label)).size).toBe(items.length);
});

it('keeps the switch while a group is picked', () => {
  const items = rows('b');
  expect(items.filter((item) => item.pressed).map((item) => item.label)).toEqual(['Vans']);
  expect(items[3]!.on).toBe(true);
});
