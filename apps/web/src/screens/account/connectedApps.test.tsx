import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { Me, OAuthGrantInfo } from '@/api';

const load = vi.hoisted(() => ({
  data: null as { grants: OAuthGrantInfo[] } | null,
  error: null as string | null,
  loading: false,
  paths: [] as (string | null)[],
}));
vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useLoad: (path: string | null) => {
    load.paths.push(path);
    return { data: load.data, error: load.error, loading: load.loading, reload: () => {} };
  },
}));

import { ConnectedAppRows, ConnectedAppsSection } from './connectedApps';

const grant: OAuthGrantInfo = {
  id: 'g1',
  clientName: 'Example Chat',
  clientDomain: 'chat.example.com',
  person: { id: 'u1', name: 'Olga Owner' },
  access: 'write',
  createdAt: '2026-12-01T10:00:00Z',
  lastUsedAt: null,
};

const reset = () => {
  load.data = null;
  load.error = null;
  load.loading = false;
  load.paths = [];
};

it('lists the app, access, dates and Disconnect, and names the person in the manager list', () => {
  const own = renderToStaticMarkup(<ConnectedAppRows grants={[grant]} onDisconnect={() => {}} />);
  for (const text of [
    'Example Chat',
    'chat.example.com',
    'Read and change',
    'Connected',
    'Last used',
    'Never',
    'Disconnect',
  ])
    expect(own).toContain(text);
  expect(own).not.toContain('Olga Owner');

  const all = renderToStaticMarkup(
    <ConnectedAppRows grants={[grant]} everyone onDisconnect={() => {}} />,
  );
  expect(all).toContain('Person');
  expect(all).toContain('Olga Owner');
  expect(all).toContain(
    '<span class="text-caption text-muted-foreground sm:hidden">Olga Owner</span>',
  );
});

it('says why there are no apps, but not while loading or after a failed read', () => {
  expect(renderToStaticMarkup(<ConnectedAppRows grants={[]} onDisconnect={() => {}} />)).toContain(
    'Apps you approve',
  );
  expect(
    renderToStaticMarkup(<ConnectedAppRows grants={[]} loading onDisconnect={() => {}} />),
  ).not.toContain('No connected apps');

  load.error = 'The server did not answer';
  const failed = renderToStaticMarkup(
    <ConnectedAppsSection me={{ id: 'u1', role: 'viewer' } as Me} refresh={() => {}} />,
  );
  expect(failed).toContain('The server did not answer');
  expect(failed).not.toContain('No connected apps');
  reset();
});

it('reads everyone for a key manager and only the caller for another person', () => {
  renderToStaticMarkup(<ConnectedAppsSection me={{ role: 'owner' } as Me} refresh={() => {}} />);
  renderToStaticMarkup(<ConnectedAppsSection me={{ role: 'viewer' } as Me} refresh={() => {}} />);
  expect(load.paths).toEqual(['/oauth/grants/all', '/oauth/grants']);
  reset();
});

it('keeps Disconnect behind a confirmation dialog', () => {
  load.data = { grants: [grant] };
  const html = renderToStaticMarkup(
    <ConnectedAppsSection me={{ role: 'viewer' } as Me} refresh={() => {}} />,
  );
  expect(html).toContain('Disconnect');
  expect(html).not.toContain('<dialog');
  reset();
});
