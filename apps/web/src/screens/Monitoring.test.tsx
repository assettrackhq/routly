// Which units Monitoring hands the map and the list, for what the address and the groups say.
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import type { Me, Unit, UnitGroup } from '@/api';
import { unit } from '@/mock/fixtures/units';

const seen = vi.hoisted(() => ({
  groups: null as unknown,
  map: null as Unit[] | null,
  list: null as { title: string; units: Unit[] | null; groups: UnitGroup[] } | null,
}));
vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useLoad: (path: string | null) => ({
    data: path === '/vehicles' ? { vehicles } : path === '/unit-groups' ? seen.groups : null,
    error: null,
    reload: () => {},
  }),
}));
vi.mock('@/components/domain/maps', () => ({
  FleetMap: ({ units }: { units: Unit[] }) => {
    seen.map = units;
    return null;
  },
}));
vi.mock('@/components/domain/recording', async (original) => ({
  ...(await original<typeof import('@/components/domain/recording')>()),
  useRecordings: () => [],
}));
vi.mock('@/components/domain/timeline', async (original) => ({
  ...(await original<typeof import('@/components/domain/timeline')>()),
  usePicked: () => [[], () => {}],
}));
vi.mock('./monitoring/UnitList', () => ({
  UnitList: (list: typeof seen.list) => {
    seen.list = list;
    return null;
  },
}));

import { Monitoring } from './Monitoring';

const vehicles = (['moving', 'offline', 'stopped'] as const).map((s, i) =>
  unit(`v${i}`, s, s, s, {}),
);
const groups = [
  { id: 'g1', name: 'North depot', unitIds: ['v0'], createdAt: '' },
  { id: 'quiet', name: 'Quiet depot', unitIds: [], createdAt: '' },
];

const open = (at: string, answer: unknown) => {
  seen.groups = answer;
  renderToStaticMarkup(
    <MemoryRouter initialEntries={[at]}>
      <Monitoring me={{ role: 'viewer' } as Me} />
    </MemoryRouter>,
  );
};

it.each(['/', '/?status=moving', '/?status=cameras', '/?group=gone'])(
  'hands both every unit, in groups, at %s',
  (at) => {
    open(at, { groups });
    expect(seen.map).toEqual(vehicles);
    expect(seen.list).toMatchObject({ title: 'Units', units: vehicles, groups });
  },
);

it('shows no unit until the groups have answered', () => {
  open('/?group=g1', null);
  expect(seen.map).toEqual([]);
  expect(seen.list?.units).toBeNull();
});

it('keeps an empty picked group named for the sections of the grouped list', () => {
  open('/?group=quiet', { groups });
  expect(seen.map).toEqual([]);
  expect(seen.list).toMatchObject({ title: 'Quiet depot', units: [], groups: [groups[1]] });
});
