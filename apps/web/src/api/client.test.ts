import { afterEach, expect, it, vi } from 'vitest';
import { m } from '@/paraglide/messages.js';
import { ApiError, api } from './client';
import { REQUEST_DEADLINE_MS } from './deadline';
import { onSessionLost } from './session';

const answer = (status: number, body: unknown) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('gives up on a request that never settles and says it cannot reach the server', async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>(() => {})),
  );
  const failed = expect(api.get('/vehicles')).rejects.toThrow(m.common_error_unreachable());
  await vi.advanceTimersByTimeAsync(REQUEST_DEADLINE_MS);
  await failed;
  expect(vi.mocked(fetch).mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
});

it('turns a failed fetch into the sentence the console shows instead of browser text', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }),
  );
  await expect(api.get('/vehicles')).rejects.toThrow(m.common_error_unreachable());
});

it('reports a lost session when a call outside the sign-in routes answers 401', async () => {
  const lost = vi.fn();
  const off = onSessionLost(lost);
  answer(401, { error: 'sign in' });
  await expect(api.get('/vehicles')).rejects.toThrow('sign in');
  expect(lost).toHaveBeenCalledTimes(1);
  off();
});

it('leaves a 401 that means a wrong password to the screen that asked', async () => {
  const lost = vi.fn();
  const off = onSessionLost(lost);
  answer(401, { error: 'wrong password' });
  await expect(api.post('/auth/password', { current: 'x', next: 'y' })).rejects.toThrow();
  await expect(api.post('/auth/sign-in', {})).rejects.toThrow();
  await expect(api.post('/share/abc/open', {})).rejects.toThrow();
  expect(lost).not.toHaveBeenCalled();
  off();
});

it('does not report a session lost for other failures', async () => {
  const lost = vi.fn();
  const off = onSessionLost(lost);
  answer(502, { error: 'bad gateway' });
  await expect(api.get('/vehicles')).rejects.toThrow('bad gateway');
  expect(lost).not.toHaveBeenCalled();
  off();
});

it('carries the stable code a refusal names beside its sentence', async () => {
  answer(409, {
    error: 'the template changed under this dialog',
    code: 'template_revision_conflict',
  });
  const failed = await api.get('/commands/templates/t1').catch((error: unknown) => error);
  expect(failed).toBeInstanceOf(ApiError);
  const refusal = failed as ApiError;
  expect(refusal.status).toBe(409);
  expect(refusal.message).toBe('the template changed under this dialog');
  expect(refusal.code).toBe('template_revision_conflict');
});

it("names the browser's time zone on every call, sign-in and uploads included", async () => {
  answer(200, { twoFactor: true });
  await api.get('/events');
  await api.post('/auth/sign-in', { email: 'a@example.com' });
  await api.upload('/tacho/files', new Blob(['x']));
  const sent = vi.mocked(fetch).mock.calls.map(([, init]) => new Headers(init?.headers));
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  expect(sent.map((h) => h.get('x-time-zone'))).toEqual([zone, zone, zone]);
  expect(sent.map((h) => h.get('content-type'))).toEqual([
    null,
    'application/json',
    'application/octet-stream',
  ]);
});

const iso = '2026-01-01T00:00:00.000Z';

const mediaItem = {
  id: 'm1',
  ident: 'cam-1',
  vehicleId: null,
  vehicleName: null,
  eventId: null,
  recordingId: null,
  kind: 'clip',
  source: 'event',
  channel: 1,
  startedAt: iso,
  durationMs: 1000,
  sizeBytes: 10,
  status: 'ready',
  contentType: 'video/mp4',
  fileName: 'a.mp4',
  expiresAt: null,
  heldUntil: null,
  heldReason: null,
  heldByName: null,
  heldAt: null,
  title: null,
  shared: false,
  story: { kind: 'event', id: 'e1', by: null, at: null },
  eventType: null,
};

const VALID = {
  commands: {
    commands: [],
    waiting: [],
    waitingLimit: 20,
    total: 0,
    page: 1,
    pageSize: 50,
  },
  allowed: { role: 'owner', actions: [], allowed: [] },
  media: { media: [], total: 0, page: 1, pageSize: 50 },
  reports: { reports: [] },
};

it.each([
  ['device commands', '/vehicles/v1/commands', VALID.commands],
  ['permissions', '/users/allowed', VALID.allowed],
  ['video archives', '/media', VALID.media],
  ['reports', '/reports/saved', VALID.reports],
])('accepts a valid %s answer', async (_name, path, body) => {
  answer(200, body);
  await expect(api.get(path)).resolves.toEqual(body);
});

it.each([
  [
    'device commands',
    '/vehicles/v1/commands',
    { ...VALID.commands, waitingLimit: undefined },
    { ...VALID.commands, waitingLimit: '20' },
  ],
  [
    'permissions',
    '/users/allowed',
    { role: 'owner', actions: [] },
    { ...VALID.allowed, allowed: 'all' },
  ],
  [
    'video archives',
    '/media',
    { media: [], page: 1, pageSize: 50 },
    { ...VALID.media, total: '0' },
  ],
  ['reports', '/reports/saved', {}, { ...VALID.reports, reports: {} }],
])('refuses a %s answer with a missing or mistyped field', async (_name, path, missing, wrong) => {
  for (const body of [missing, wrong]) {
    answer(200, body);
    const failed = await api.get(path).catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(ApiError);
    expect((failed as ApiError).status).toBe(200);
    expect((failed as ApiError).message).toBe(m.shell_error_bad_payload());
  }
});

it('accepts compatible extra fields at every level of a payload', async () => {
  const payload = {
    ...VALID.media,
    added: 'top',
    media: [
      {
        ...mediaItem,
        added: 'item',
        story: { ...mediaItem.story, added: 'story' },
      },
    ],
    total: 1,
  };
  answer(200, payload);
  await expect(api.get('/media')).resolves.toEqual(payload);
});

it('refuses a mistyped field nested in an item', async () => {
  answer(200, {
    ...VALID.media,
    media: [{ ...mediaItem, story: { ...mediaItem.story, kind: 'not-a-story' } }],
    total: 1,
  });
  await expect(api.get('/media')).rejects.toThrow(m.shell_error_bad_payload());
});

it('accepts a compatible extra field on one branch of a union answer', async () => {
  answer(200, { twoFactor: true, added: 'later' });
  await expect(api.post('/auth/sign-in', {})).resolves.toEqual({
    twoFactor: true,
    added: 'later',
  });
});

it('validates report runs, while a download format is left to its own route', async () => {
  answer(200, { columns: [], rows: [], totals: null, ranAt: iso, credits: [] });
  await expect(api.post('/reports/run', {})).resolves.toMatchObject({ rows: [] });
  answer(200, { columns: [], rows: [] });
  await expect(api.post('/reports/run?format=json', {})).rejects.toThrow(
    m.shell_error_bad_payload(),
  );
});

it('picks the literal route over a parameter of the same depth', async () => {
  answer(200, { held: 2, sizeBytes: 2048 });
  await expect(api.get('/media/held')).resolves.toEqual({ held: 2, sizeBytes: 2048 });
});

it('keeps a valid empty response and ignores routes outside the critical families', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('', { status: 200 })),
  );
  await expect(api.get('/reports/saved')).resolves.toBeNull();
  answer(200, { anything: true });
  await expect(api.get('/events')).resolves.toEqual({ anything: true });
});
