// Pulled queue lifecycle against a scripted install: exact states, retry, cancel and 409 re-read.
import React, { type ComponentProps, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SdRequest } from '@/api/schema';
import { Pulled } from './Pulled';

interface Menu {
  title: string;
  picks: { label: string; run?: () => void }[];
  choose: (at: number | null) => void;
  message?: string;
}

interface ServedPage {
  requests: SdRequest[];
  total: number;
  page: number;
  pageSize: number;
}

const probe = vi.hoisted(() => {
  const state = {
    rows: [] as Array<ComponentProps<typeof import('@/ui')['ListRow']>>,
    groups: [] as Array<{ title?: string; note?: string }>,
    refusals: [] as ReactNode[],
    menus: [] as Menu[],
    buttons: [] as Array<ComponentProps<typeof import('@/ui')['Button']>>,
    queue: [] as SdRequest[],
    vehicles: [] as Array<{ id: string; name: string; plate: string }>,
    hiddenFromFilter: new Set<string>(),
    log: [] as string[],
    reads: [] as string[],
    retryFor: null as ((id: string) => Response) | null,
    deleteFor: null as ((id: string) => Response) | null,
    goHref: null as unknown,
    done: vi.fn(),
    refused: vi.fn(),
    lost: vi.fn(),
  };
  // The server's queue listing: newest first, one page at a time, narrowed by units/groups.
  // A page keeps its identity until the queue, the hidden rows or the query change, as the real
  // poll does: a fresh array on every render would keep the list's append effect running.
  let served: { key: string; answer: ServedPage } | null = null;
  const serve = (query?: Record<string, string | undefined>) => {
    const page = Math.max(1, Number(query?.page ?? '1') || 1);
    const pageSize = Math.max(1, Number(query?.pageSize ?? '25') || 25);
    const units = (query?.units ?? '').split(',').filter(Boolean);
    const groups = (query?.groups ?? '').split(',').filter(Boolean);
    const scoped = units.length > 0 || groups.length > 0;
    const matching = state.queue.filter(
      (one) =>
        !scoped ||
        (!state.hiddenFromFilter.has(one.id) &&
          (units.length === 0 || units.includes(one.vehicleId))),
    );
    const key = JSON.stringify([
      query ?? {},
      state.queue.map((one) => [one.id, one.status, one.progress, one.attempts, one.error]),
      [...state.hiddenFromFilter],
    ]);
    if (served?.key === key) return served.answer as ServedPage;
    const start = (page - 1) * pageSize;
    const answer: ServedPage = {
      requests: matching.slice(start, start + pageSize),
      total: matching.length,
      page,
      pageSize,
    };
    served = { key, answer };
    return answer;
  };
  return Object.assign(state, { serve });
});

type Children = { children?: ReactNode };

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  useColorScheme: () => 'light',
  StyleSheet: { hairlineWidth: 1 },
}));
vi.mock('expo-router', () => ({
  router: { push: vi.fn(), replace: vi.fn(), dismissTo: vi.fn() },
}));
vi.mock('@/api/hooks', () => ({
  usePoll: (path: string, options?: { query?: Record<string, string | undefined> }) => {
    const [, bump] = React.useState(0);
    const reload = () => bump((n: number) => n + 1);
    if (path === '/v1/sd/requests')
      return {
        data: probe.serve(options?.query),
        error: null,
        loading: false,
        pending: false,
        reload,
      };
    return {
      data: path === '/v1/vehicles' ? { vehicles: probe.vehicles } : { groups: [] },
      error: null,
      loading: false,
      pending: false,
      reload,
    };
  },
  useSend: () => ({ send: vi.fn(), error: null }),
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: 'https://fleet.test',
    phase: 'in',
    lost: probe.lost,
    readerTimezone: 'UTC',
  }),
}));
vi.mock('@/api/access', () => ({ useAccess: () => ({ can: () => true }) }));
vi.mock('@/flows/go', () => ({
  go: (href: unknown) => () => {
    probe.goHref = href;
  },
}));
vi.mock('@/lib/feel', () => ({
  feel: { done: probe.done, refused: probe.refused, select: vi.fn(), tap: vi.fn() },
}));
vi.mock('@/lib/format', () => ({
  dateTime: (value: string) => value,
  time: (value: string) => value,
}));
vi.mock('@/ui', () => ({
  Group: ({ title, note, children }: Children & { title?: string; note?: string }) => {
    probe.groups.push({ title, note });
    return (
      <section>
        {title}
        {children}
        {note}
      </section>
    );
  },
  ListRow: (props: ComponentProps<typeof import('@/ui')['ListRow']>) => {
    probe.rows.push(props);
    return (
      <div>
        <span>{props.title}</span>
        <span>{props.subtitle}</span>
        <span>{props.value}</span>
      </div>
    );
  },
  Refusal: ({ children }: Children) => {
    probe.refusals.push(children);
    return <aside>{children}</aside>;
  },
  Busy: () => null,
  Button: (props: ComponentProps<typeof import('@/ui')['Button']>) => {
    probe.buttons.push(props);
    return <button type="button">{props.label}</button>;
  },
  Empty: ({ children }: Children) => <div>{children}</div>,
  ask: (title: string, picks: Menu['picks'], choose: Menu['choose'], message?: string) => {
    probe.menus.push({ title, picks, choose, message });
  },
}));

const request = (
  over: Partial<SdRequest> & Pick<SdRequest, 'id' | 'vehicleName' | 'status'>,
): SdRequest => ({
  vehicleId: 'unit-1',
  channels: [1],
  from: '2026-12-24T10:00:00.000Z',
  to: '2026-12-24T10:05:00.000Z',
  mode: 'when_online',
  quality: 'sd',
  progress: 0,
  sizeBytes: 0,
  mediaIds: [],
  error: null,
  askedBy: 'fixture-user',
  askedAt: '2026-12-24T10:05:00.000Z',
  attempts: 0,
  dueAt: null,
  sentAt: null,
  eventId: null,
  ...over,
});
const STATE_REQUESTS = [
  request({ id: 'pull-queued', vehicleName: 'Queued van', status: 'queued' }),
  request({ id: 'pull-waiting', vehicleName: 'Waiting van', status: 'waiting' }),
  request({
    id: 'pull-running',
    vehicleName: 'Running van',
    status: 'running',
    progress: 0.42,
  }),
  request({
    id: 'pull-done',
    vehicleName: 'Done van',
    status: 'done',
    progress: 1,
    mediaIds: ['clip-1', 'clip-2'],
  }),
  request({
    id: 'pull-failed',
    vehicleName: 'Failed van',
    status: 'failed',
    attempts: 3,
    error: 'the camera never sent it',
  }),
];
const EMPTY_DONE = request({
  id: 'pull-empty',
  vehicleName: 'Empty done van',
  status: 'done',
  progress: 1,
});

const fetched = vi.fn<typeof fetch>();
const markup = (widget: ReactTestRenderer) => JSON.stringify(widget.toJSON());
const row = (title: string) => probe.rows.findLast((one) => one.title === title);

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}
async function until(check: () => boolean) {
  for (let turn = 0; turn < 50; turn += 1) {
    await settle();
    if (check()) return;
  }
  expect(check()).toBe(true);
}
async function mount(waitFor = probe.queue[0]?.vehicleName ?? '') {
  let widget!: ReactTestRenderer;
  await act(async () => {
    widget = create(<Pulled />);
  });
  await until(() => probe.rows.some((one) => one.title === waitFor));
  return widget;
}
async function open(title: string) {
  await act(async () => row(title)?.onPress?.());
  return probe.menus.findLast((one) => one.title === title);
}
async function pick(menu: Menu, label: string) {
  const index = menu.picks.findIndex((one) => one.label === label);
  expect(index).toBeGreaterThanOrEqual(0);
  await act(async () => {
    menu.choose(index);
    await settle();
  });
}
async function loadMore() {
  const button = probe.buttons.findLast((one) => one.label === 'Load more');
  expect(button).toBeDefined();
  await act(async () => button?.onPress?.());
  await settle();
}
async function chooseFilter(title: string) {
  await act(async () => row(title)?.onPress?.());
  await settle();
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  probe.rows.length = 0;
  probe.groups.length = 0;
  probe.refusals.length = 0;
  probe.menus.length = 0;
  probe.buttons.length = 0;
  probe.queue = STATE_REQUESTS;
  probe.vehicles.length = 0;
  probe.hiddenFromFilter.clear();
  probe.log.length = 0;
  probe.reads.length = 0;
  probe.retryFor = null;
  probe.deleteFor = null;
  probe.goHref = null;
  vi.clearAllMocks();
  vi.stubGlobal('fetch', fetched);
  fetched.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const method = (init?.method ?? 'GET').toUpperCase();
    probe.log.push(`${method} ${url.pathname}`);
    if (method === 'GET' && url.pathname === '/v1/sd/requests') {
      probe.reads.push(url.searchParams.toString());
      return Response.json(probe.serve(Object.fromEntries(url.searchParams)));
    }
    const retry = /^\/v1\/sd\/requests\/([^/]+)\/retry$/.exec(url.pathname);
    if (method === 'POST' && retry)
      return (
        probe.retryFor?.(decodeURIComponent(retry[1] ?? '')) ??
        Response.json({ id: retry[1], status: 'queued' })
      );
    const drop = /^\/v1\/sd\/requests\/([^/]+)$/.exec(url.pathname);
    if (method === 'DELETE' && drop)
      return probe.deleteFor?.(decodeURIComponent(drop[1] ?? '')) ?? Response.json({ ok: true });
    throw new Error(`Unexpected test request: ${method} ${String(input)}`);
  });
});

describe('SD pull queue lifecycle', () => {
  it('shows each contract state with its own text and progress, error and attempts', async () => {
    const widget = await mount();
    const texts = STATE_REQUESTS.map((one) => row(one.vehicleName)?.subtitle ?? '');
    expect(new Set(texts).size).toBe(5);
    expect(texts[0]).toContain('Queued for the camera');
    expect(texts[1]).toContain('Waiting for the camera to dial in');
    expect(texts[2]).toContain('42%');
    expect(texts[3]).toContain('2 files are in the library');
    expect(texts[4]).toContain('Failed after 3 attempts: the camera never sent it');
    expect(row('Running van')?.value).toBe('42%');
    expect(row('Running van')?.progress).toBe(0.42);
    expect(row('Failed van')?.value).toBe('Failed');
    expect(
      probe.groups.some((one) =>
        one.note?.includes('does not keep a pull going in the background'),
      ),
    ).toBe(true);
    await act(async () => widget.unmount());
  });

  it('offers Watch only for stored media and Try again only on a failed pull', async () => {
    probe.queue = [...STATE_REQUESTS, EMPTY_DONE];
    const widget = await mount();
    for (const title of ['Queued van', 'Waiting van', 'Running van']) {
      const menu = await open(title);
      expect(menu?.picks.map((one) => one.label)).toEqual(['Cancel the pull']);
    }
    const done = await open('Done van');
    expect(done?.picks.map((one) => one.label)).toEqual(['Watch', 'Remove from the list']);
    await act(async () => done?.choose(0));
    expect(probe.goHref).toEqual({ pathname: '/media/[id]', params: { id: 'clip-1' } });
    expect((await open('Failed van'))?.picks.map((one) => one.label)).toEqual([
      'Try again',
      'Cancel the pull',
    ]);
    const empty = await open('Empty done van');
    expect(empty?.picks.map((one) => one.label)).toEqual(['Remove from the list']);
    expect(empty?.message).toBe('Pulled, but no stored media is attached yet.');
    await act(async () => widget.unmount());
  });

  it('retries a failed pull and re-reads the real state after a 409', async () => {
    probe.queue = [STATE_REQUESTS[4]!];
    const widget = await mount();
    probe.retryFor = (id) => {
      expect(id).toBe('pull-failed');
      probe.queue = [
        request({
          id: 'pull-failed',
          vehicleName: 'Running van',
          status: 'running',
          progress: 0.42,
        }),
      ];
      return Response.json({ error: 'that one has not failed' }, { status: 409 });
    };
    const menu = await open('Failed van');
    await pick(menu!, 'Try again');
    await until(() => JSON.stringify(probe.refusals).includes('42%'));
    expect(probe.log).toEqual(['POST /v1/sd/requests/pull-failed/retry', 'GET /v1/sd/requests']);
    await until(() => markup(widget).includes('Running van'));
    await act(async () => widget.unmount());
  });

  it('removes the row after a 200 cancel even when the server still lists it', async () => {
    probe.queue = [STATE_REQUESTS[0]!];
    const widget = await mount();
    const menu = await open('Queued van');
    await pick(menu!, 'Cancel the pull');
    await until(() => probe.log.includes('DELETE /v1/sd/requests/pull-queued'));
    await until(() => !markup(widget).includes('Queued van'));
    expect(markup(widget)).not.toContain('Queued van');
    expect(probe.log).toEqual(['DELETE /v1/sd/requests/pull-queued']);
    await act(async () => widget.unmount());
  });

  it('keeps the row and names the real state when cancel answers 409', async () => {
    probe.queue = [STATE_REQUESTS[1]!];
    const widget = await mount();
    probe.deleteFor = () => {
      probe.queue = [
        request({
          id: 'pull-waiting',
          vehicleName: 'Waiting van',
          status: 'running',
          progress: 0.75,
        }),
      ];
      return Response.json({ error: 'the camera is sending it' }, { status: 409 });
    };
    const menu = await open('Waiting van');
    await pick(menu!, 'Cancel the pull');
    await until(() =>
      JSON.stringify(probe.refusals).includes('The camera is already sending this pull'),
    );
    expect(JSON.stringify(probe.refusals)).toContain('75%');
    await until(() => markup(widget).includes('75%'));
    expect(markup(widget)).toContain('Waiting van');
    expect(probe.log).toEqual(['DELETE /v1/sd/requests/pull-waiting', 'GET /v1/sd/requests']);
    await act(async () => widget.unmount());
  });

  it('finds a retained page-one row after loading page two so a 409 names its real state', async () => {
    const filler = Array.from({ length: 25 }, (_, at) =>
      request({
        id: `pull-fill-${at}`,
        vehicleName: `Filler ${at}`,
        status: 'done',
        progress: 1,
        mediaIds: [`clip-${at}`],
      }),
    );
    probe.queue = [STATE_REQUESTS[4]!, ...filler];
    const widget = await mount('Failed van');
    expect(probe.rows.some((one) => one.title === 'Filler 24')).toBe(false);
    await loadMore();
    await until(() => probe.rows.some((one) => one.title === 'Filler 24'));
    probe.retryFor = (id) => {
      expect(id).toBe('pull-failed');
      probe.queue = [
        request({
          id: 'pull-failed',
          vehicleName: 'Failed van',
          status: 'running',
          progress: 0.42,
        }),
        ...filler,
      ];
      return Response.json({ error: 'that one has not failed' }, { status: 409 });
    };
    const menu = await open('Failed van');
    await pick(menu!, 'Try again');
    await until(() => JSON.stringify(probe.refusals).includes('42%'));
    expect(JSON.stringify(probe.refusals)).toContain('The camera is sending this window');
    expect(probe.reads).toEqual(['page=2&pageSize=25', 'page=1&pageSize=25']);
    expect(probe.log).toEqual([
      'POST /v1/sd/requests/pull-failed/retry',
      'GET /v1/sd/requests',
      'GET /v1/sd/requests',
    ]);
    await act(async () => widget.unmount());
  });

  it('reads the unfiltered queue on a 409 for a pull the active filter no longer lists', async () => {
    probe.vehicles = [{ id: 'unit-1', name: 'Van One', plate: 'B-ONE' }];
    probe.queue = [STATE_REQUESTS[1]!];
    const widget = await mount('Waiting van');
    await chooseFilter('Van One');
    const menu = await open('Waiting van');
    probe.deleteFor = (id) => {
      expect(id).toBe('pull-waiting');
      probe.hiddenFromFilter.add('pull-waiting');
      probe.queue = [
        request({
          id: 'pull-waiting',
          vehicleName: 'Waiting van',
          status: 'running',
          progress: 0.55,
        }),
      ];
      return Response.json({ error: 'the camera is sending it' }, { status: 409 });
    };
    await pick(menu!, 'Cancel the pull');
    await until(() =>
      JSON.stringify(probe.refusals).includes('The camera is already sending this pull'),
    );
    expect(JSON.stringify(probe.refusals)).toContain('55%');
    expect(probe.reads).toEqual(['units=unit-1&page=1&pageSize=25', 'page=1&pageSize=25']);
    expect(probe.log).toEqual([
      'DELETE /v1/sd/requests/pull-waiting',
      'GET /v1/sd/requests',
      'GET /v1/sd/requests',
    ]);
    await act(async () => widget.unmount());
  });
});
