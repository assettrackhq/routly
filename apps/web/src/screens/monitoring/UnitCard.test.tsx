import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import type { Me, Unit } from '@/api';
import { unit } from '@/mock/fixtures/units';

vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useLoad: () => ({ data: null, error: null, reload: () => {} }),
}));

import { UnitCard } from './UnitCard';

const card = (one: Unit, role: Me['role'] = 'owner') =>
  renderToStaticMarkup(
    <MemoryRouter>
      <UnitCard
        unit={one}
        me={{ role } as Me}
        path={[]}
        chips={[]}
        onChips={() => {}}
        onModule={() => {}}
        onBack={() => {}}
      />
    </MemoryRouter>,
  );

const stripOf = (html: string) =>
  html.match(/<div class="shrink-0 px-2 py-2"><div[^>]*>([\s\S]*?)<\/div><\/div>/)?.[1] ?? '';
const tabsOf = (strip: string) =>
  [...strip.matchAll(/<button[^>]*aria-pressed="(true|false)"[^>]*>([^<]*)<\/button>/g)].map(
    ([, pressed, label]) => `${label}:${pressed}`,
  );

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
  vi.stubGlobal('localStorage', {
    getItem: (key: string) =>
      key === 'fs.card.rows' ? 'commands:1,timeline:1,info:1,video:1' : null,
    setItem: () => {},
  });
  const html = card(unit('v1', 'Van 1', 'AB 1', 'moving', {}));
  vi.unstubAllGlobals();
  const strip = stripOf(html);
  expect(html.match(/class="shrink-0 px-2 py-2"/g) ?? []).toHaveLength(1);
  expect(strip.match(/<button/g) ?? []).toHaveLength(4);
  expect(tabsOf(strip)).toEqual(['Commands:false', 'Timeline:false', 'Info:false', 'Video:false']);
});
