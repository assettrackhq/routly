// The Tasks page reads its group filter from the address and shows and removes the group chip.
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import type { Me } from '@/api';

const seen = vi.hoisted(() => ({ query: '' }));
vi.mock('@/api', async (original) => {
  const actual = await original<typeof import('@/api')>();
  return {
    ...actual,
    useLoad: (path: string | null) => ({
      data: path === '/vehicles' ? { vehicles: [] } : path === '/users' ? { users: [] } : null,
      error: null,
      loading: false,
      reload: () => {},
    }),
  };
});
vi.mock('@/domain/unitGroups', () => ({
  useUnitGroups: () => ({
    groups: [
      { id: 'g1', name: 'North depot', unitIds: ['v1'], createdAt: '2026-01-01T00:00:00.000Z' },
    ],
    error: null,
    reload: () => {},
  }),
}));
vi.mock('./events/Board', () => ({
  Board: ({ query }: { query: URLSearchParams }) => {
    seen.query = query.toString();
    return <div data-board={query.toString()} />;
  },
}));
vi.mock('./events/Listing', () => ({ Listing: () => null }));

import { Events } from './Events';

it('passes the URL group filter to the task lists and names the group in a removable chip', () => {
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={['/events?groups=g1']}>
      <Events me={{ id: 'me', role: 'owner' } as Me} />
    </MemoryRouter>,
  );
  expect(seen.query).toBe('groups=g1');
  expect(html).toContain('North depot');
  expect(html).toContain('aria-label="Remove North depot"');
});
