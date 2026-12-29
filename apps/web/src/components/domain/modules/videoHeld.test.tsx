import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import type { Me } from '@/api';
import { fresh, type Rec } from '@/components/domain/recording-rec';
import { unit } from '@/mock/fixtures/units';

const held = vi.hoisted(() => ({ recs: [] as Rec[] }));
vi.mock('@/components/domain/recording', async (original) => ({
  ...(await original<typeof import('@/components/domain/recording')>()),
  useRecordings: () => held.recs,
}));
vi.mock('@/components/domain/tiles', async (original) => ({
  ...(await original<typeof import('@/components/domain/tiles')>()),
  LiveTile: () => <i data-tile />,
}));

import { LiveModule } from './video';

const van = unit('v1', 'Van 1', 'AB 1', 'moving', {});
const owner = { role: 'owner' } as Me;
const running: Rec = { ...fresh(1, van), channels: [1] };
const drawn = (on: boolean) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <LiveModule unit={van} me={owner} held={on} />
    </MemoryRouter>,
  );

it('holds a running recording back until Watch when opened by itself', () => {
  held.recs = [running];
  const html = drawn(true);
  expect(html).toContain('Watch');
  expect(html).not.toContain('data-tile');
});

it('shows a running recording when the person opened it', () => {
  held.recs = [running];
  const html = drawn(false);
  expect(html).toContain('data-tile');
  expect(html).not.toContain('Watch');
});
