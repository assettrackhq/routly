// Which units Monitoring hands the map and the list, for what the address and the groups say.
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Me, Unit, UnitGroup } from '@/api';
import { unit } from '@/mock/fixtures/units';

type Answer = { data: unknown; error: string | null };
const seen = vi.hoisted(() => ({
  answers: {} as Record<string, { data: unknown; error: string | null }>,
  map: [] as string[],
  list: { title: '', units: null as string[] | null, groups: 0 },
}));
vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useLoad: (path: string | null) => ({
    ...(seen.answers[path ?? ''] ?? { data: null, error: null }),
    reload: () => {},
  }),
}));
vi.mock('@/components/domain/maps', () => ({
  FleetMap: ({ units }: { units: Unit[] }) => {
    seen.map = units.map((u) => u.id);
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
  UnitList: (list: { title: string; units: Unit[] | null; groups: UnitGroup[] }) => {
    seen.list = {
      title: list.title,
      units: list.units?.map((u) => u.id) ?? null,
      groups: list.groups.length,
    };
    return null;
  },
}));

import { Monitoring } from './Monitoring';

const units = [
  unit('v1', 'Van 1', 'AB 1', 'moving', {}),
  unit('v2', 'Van 2', 'AB 2', 'offline', {}),
  unit('v3', 'Van 3', 'AB 3', 'stopped', {}),
];
const group = { id: 'g1', name: 'North depot', unitIds: ['v3', 'v1'], createdAt: '' };
const ALL = ['v1', 'v2', 'v3'];

const open = (at: string, groups: Answer) => {
  seen.answers = {
    '/vehicles': { data: { vehicles: units }, error: null },
    '/unit-groups': groups,
  };
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[at]}>
      <Monitoring me={{ role: 'viewer' } as Me} />
    </MemoryRouter>,
  );
};
const LOADED = { data: { groups: [group] }, error: null };

beforeEach(() => {
  seen.map = [];
  seen.list = { title: '', units: null, groups: 0 };
});

it('hands the map and the list the units of the picked group, flat and under its name', () => {
  open('/?group=g1', LOADED);
  expect(seen.map).toEqual(['v1', 'v3']);
  expect(seen.list).toEqual({ title: 'North depot', units: ['v1', 'v3'], groups: 0 });
});

it.each(['/', '/?status=moving', '/?status=cameras', '/?group=gone'])(
  'hands both every unit, in groups, at %s',
  (at) => {
    open(at, LOADED);
    expect(seen.map).toEqual(ALL);
    expect(seen.list).toEqual({ title: 'Units', units: ALL, groups: 1 });
  },
);

it('shows no unit until the groups have answered', () => {
  open('/?group=g1', { data: null, error: null });
  expect(seen.map).toEqual([]);
  expect(seen.list.units).toBeNull();
});

it('shows every unit flat, and says so, when the groups could not be loaded', () => {
  const html = open('/?group=g1', { data: null, error: 'the groups are not there' });
  expect(seen.map).toEqual(ALL);
  expect(seen.list).toEqual({ title: 'Units', units: ALL, groups: 0 });
  expect(html).toContain('the groups are not there');
  expect(html).toContain('Try again');
});
