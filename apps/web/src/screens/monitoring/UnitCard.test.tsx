import { act, type ReactNode, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import TestRenderer from 'react-test-renderer';
import { expect, it, vi } from 'vitest';
import type { Me, Unit } from '@/api';
import { unit } from '@/mock/fixtures/units';

vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useLoad: () => ({ data: null, error: null, reload: () => {} }),
}));
vi.mock('@/components/domain/vehicle-icon', () => ({ UnitVehicle: () => null }));

import { CardMenu } from './CardRows';
import { CardTabs } from './CardTabs';
import { type Rows, rowsCodec, showRow } from './rows';
import { UnitCard } from './UnitCard';

const card = (one: Unit, role: Me['role'] = 'owner', rows: Rows = rowsCodec.decode('')) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <UnitCard
        unit={one}
        me={{ role } as Me}
        path={[]}
        rows={rows}
        onRows={() => {}}
        module={null}
        titleTo={`/units/${one.id}`}
        chips={[]}
        onChips={() => {}}
        onModule={() => {}}
        onBack={() => {}}
      >
        {null}
      </UnitCard>
    </MemoryRouter>,
  );

const stripOf = (html: string) =>
  html.match(
    /<div class="sticky top-0 z-20 shrink-0 bg-card px-4 py-2"><div[^>]*>([\s\S]*?)<\/div><\/div>/,
  )?.[1] ?? '';
const tabsOf = (strip: string) =>
  [...strip.matchAll(/<button[^>]*aria-pressed="(true|false)"[^>]*>([^<]*)<\/button>/g)].map(
    ([, pressed, label]) => `${label}:${pressed}`,
  );

function Card({ initial, onLatest }: { initial: Rows; onLatest: (next: Rows) => void }): ReactNode {
  const [rows, setRows] = useState<Rows>(initial);
  return (
    <MemoryRouter>
      <UnitCard
        unit={unit('v1', 'Van 1', 'AB 1', 'moving', {})}
        me={{ role: 'owner' } as Me}
        path={[]}
        rows={rows}
        onRows={(next) => {
          onLatest(next);
          setRows(next);
        }}
        module={null}
        titleTo="/units/v1"
        chips={[]}
        onChips={() => {}}
        onModule={() => {}}
        onBack={() => {}}
      >
        {null}
      </UnitCard>
    </MemoryRouter>
  );
}

it('has a video tab for a unit with a camera, online or not, and none without one', () => {
  expect(card(unit('v1', 'Van 1', 'AB 1', 'moving', {}))).toContain('>Video<');
  expect(card(unit('v2', 'Van 2', 'AB 2', 'offline', {}))).toContain('>Video<');
  const tracker = card(
    unit('v3', 'Tracker 3', 'AB 3', 'moving', { cameraChannels: null, channels: [] }),
  );
  expect(tracker).not.toContain('>Video<');
  expect(tracker).toContain('>Info<');
  expect(tracker).toContain('>Timeline<');
});

it('has a commands tab for a person who may send one, with or without a camera', () => {
  const tracker = unit('v3', 'Tracker 3', 'AB 3', 'moving', { cameraChannels: null, channels: [] });
  expect(card(tracker)).toContain('>Commands<');
  expect(card(tracker, 'viewer')).not.toContain('>Commands<');
});

it('shows the module tabs as pressed buttons in one strip, in the stored order', () => {
  const html = card(
    unit('v1', 'Van 1', 'AB 1', 'moving', {}),
    'owner',
    rowsCodec.decode('commands:1,timeline:1,info:1,video:1'),
  );
  const strip = stripOf(html);
  expect(html.match(/class="sticky top-0 z-20 shrink-0 bg-card px-4 py-2"/g) ?? []).toHaveLength(1);
  expect(strip.match(/<button/g) ?? []).toHaveLength(4);
  expect(tabsOf(strip)).toEqual(['Commands:false', 'Timeline:false', 'Info:false', 'Video:false']);
});

it('hiding a tab in the card menu takes it out of the strip at once', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
  });
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  });
  let latest: Rows = rowsCodec.decode('');
  let renderer!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = TestRenderer.create(
      <Card
        initial={rowsCodec.decode('')}
        onLatest={(next) => {
          latest = next;
        }}
      />,
    );
  });
  const labels = () =>
    renderer.root
      .findByType(CardTabs)
      .findAllByType('button')
      .map((button) => button.children.join(''));
  expect(labels()).toEqual(['Info', 'Timeline', 'Video', 'Commands']);
  const menu = renderer.root.findByType(CardMenu);
  await act(async () => {
    menu.props.onRows(showRow(menu.props.rows, 'timeline', false));
  });
  expect(labels()).toEqual(['Info', 'Video', 'Commands']);
  expect(latest).toContainEqual({ key: 'timeline', on: false });
  await act(async () => renderer.unmount());
  vi.unstubAllGlobals();
});
