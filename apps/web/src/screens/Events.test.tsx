// The Tasks page reads its group filter from the address and shows and removes the group chip.
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { expect, it, vi } from 'vitest';
import type { Me } from '@/api';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
vi.stubGlobal('window', {
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  addEventListener() {},
  removeEventListener() {},
});
vi.stubGlobal('document', {
  visibilityState: 'visible',
  addEventListener() {},
  removeEventListener() {},
});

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

let where = '';
function Where() {
  where = useLocation().search;
  return null;
}

it('drops unknown group ids from the Tasks address and chips once groups load', async () => {
  const cases = [
    ['/events?groups=g1,gone', '?groups=g1', true],
    ['/events?groups=gone', '', false],
  ] as const;
  for (const [before, after, kept] of cases) {
    where = '';
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(
        <MemoryRouter initialEntries={[before]}>
          <Events me={{ id: 'me', role: 'owner' } as Me} />
          <Where />
        </MemoryRouter>,
      );
    });
    const html = JSON.stringify(root.toJSON());
    expect(where).toBe(after);
    expect(html).not.toContain('gone');
    expect(html).not.toContain('aria-label="Remove gone"');
    expect(html.includes('North depot')).toBe(kept);
    expect(seen.query).toBe(kept ? 'groups=g1' : '');
    await act(async () => root.unmount());
  }
});
