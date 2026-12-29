import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import type { ChatGptConnection, Me } from '@/api';

const load = vi.hoisted(() => ({
  data: null as ChatGptConnection | null,
  error: null as string | null,
  loading: false,
  paths: [] as string[],
  every: [] as (number | undefined)[],
}));
vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useLoad: (path: string, every?: number) => {
    load.paths.push(path);
    load.every.push(every);
    return { data: load.data, error: load.error, loading: load.loading, reload: () => {} };
  },
}));

import { ChatGptSection } from './chatgpt';

const me = { id: 'u1', role: 'viewer' } as Me;
const notConnected: ChatGptConnection = {
  connected: false,
  account: null,
  workspace: null,
  model: null,
  connectedAt: null,
  usageUrl: 'https://chatgpt.com/settings/usage',
  canConnect: true,
};
const connected: ChatGptConnection = {
  connected: true,
  account: 'ana@example.com',
  workspace: 'ws-ana',
  model: 'gpt-4.1',
  connectedAt: '2026-12-29T09:00:00.000Z',
  usageUrl: 'https://chatgpt.com/settings/usage',
  canConnect: true,
};

afterEach(() => {
  load.data = null;
  load.error = null;
  load.loading = false;
  load.paths = [];
  load.every = [];
});

it('reads only the signed-in person’s connection and polls for one completed by the CLI', () => {
  renderToStaticMarkup(<ChatGptSection me={me} refresh={() => {}} />);
  expect(load.paths).toEqual(['/ask-panel/connection']);
  expect(load.every[0]).toBeGreaterThan(0);
});

it('shows a loading line until the connection answer arrives', () => {
  load.loading = true;
  const html = renderToStaticMarkup(<ChatGptSection me={me} refresh={() => {}} />);
  expect(html).toContain('Checking your ChatGPT connection');
});

it('shows the connect hint and no usage link or Disconnect while not connected', () => {
  load.data = notConnected;
  const html = renderToStaticMarkup(<ChatGptSection me={me} refresh={() => {}} />);
  expect(html).toContain('ChatGPT plan');
  expect(html).toContain('Status');
  expect(html).toContain('Not connected');
  expect(html).toContain('routly chatgpt connect');
  expect(html).not.toContain('chatgpt.com/settings/usage');
  expect(html).not.toContain('>Disconnect<');
});

it('explains when an administrator must set FS_SECRET_KEY before a connection can be stored', () => {
  load.data = { ...notConnected, canConnect: false };
  const html = renderToStaticMarkup(<ChatGptSection me={me} refresh={() => {}} />);
  expect(html).toContain('FS_SECRET_KEY');
  expect(html).not.toContain('routly chatgpt connect');
});

it('shows the account, workspace, model, plan usage link and Disconnect when connected', () => {
  load.data = connected;
  const html = renderToStaticMarkup(<ChatGptSection me={me} refresh={() => {}} />);
  for (const text of [
    'Connected',
    'ana@example.com',
    'ws-ana',
    'gpt-4.1',
    'View usage',
    'https://chatgpt.com/settings/usage',
    'Disconnect',
  ])
    expect(html).toContain(text);
  expect(html).not.toContain('Not connected');
  expect(html).not.toContain('routly chatgpt connect');
  expect(html).not.toContain('<dialog');
});

it('shows a read failure and no empty state', () => {
  load.error = 'The server did not answer';
  const html = renderToStaticMarkup(<ChatGptSection me={me} refresh={() => {}} />);
  expect(html).toContain('The server did not answer');
  expect(html).not.toContain('Not connected');
});
