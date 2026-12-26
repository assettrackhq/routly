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
const group = (id: string, name: string, unitIds: string[]): UnitGroup => ({
  id,
  name,
  unitIds,
  createdAt: '2026-01-01T00:00:00Z',
});
const GROUPS = [group('a', 'All units', ['v1', 'v2', 'gone']), group('b', 'Vans', [])];

function rows(over: Partial<Parameters<typeof ListMenu>[0]> = {}) {
  renderToStaticMarkup(
    <ListMenu
      units={units}
      groups={GROUPS}
      groupId={null}
      onGroup={() => {}}
      grouped
      onGrouped={() => {}}
      onBadges={() => {}}
      {...over}
    />,
  );
  return menu.items as MenuItem[];
}
const said = (items: MenuItem[]) =>
  items.map((item) => [item.label, item.value, item.pressed, item.on]);

it('lists every unit, the groups, the switch and the badges, each with what it counts', () => {
  const items = rows();
  expect(said(items)).toEqual([
    ['All units', '3', true, undefined],
    ['All units', '2', false, undefined],
    ['Vans', '0', false, undefined],
    ['Group the list', undefined, undefined, true],
    ['Badges in the list', undefined, undefined, undefined],
  ]);
  // A group may be named as another row is.
  expect(new Set(items.map((item) => item.key ?? item.label)).size).toBe(items.length);
});

it('keeps the switch while a group is picked, and has none without groups', () => {
  const onGrouped = vi.fn();
  const onGroup = vi.fn();
  const items = rows({ groupId: 'b', onGrouped, onGroup });
  expect(items.filter((item) => item.pressed).map((item) => item.label)).toEqual(['Vans']);
  items[0]!.onSelect();
  items[1]!.onSelect();
  expect(onGroup.mock.calls).toEqual([[null], ['a']]);
  items[3]!.onSelect();
  expect(onGrouped).toHaveBeenCalledWith(false);
  expect(said(rows({ groups: [], onBadges: undefined }))).toEqual([
    ['All units', '3', true, undefined],
  ]);
});
