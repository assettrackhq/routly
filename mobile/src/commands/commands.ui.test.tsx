// One unit's command history against a scripted install: read-only, paged, and honest in every state.
import type { ComponentProps, ReactNode } from 'react';
import { act, useEffect } from 'react';
import { create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { COMMAND_FIXTURES, COMMANDS, EMPTY_COMMANDS } from '@/api/commands.fixture';
import type { UnitCommand, UnitCommands } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { COMMAND_STATUS } from '@/domain/meta';
import { dateTime } from '@/lib/readerTime';
import CommandScreen from '../../app/(app)/(fleet)/unit/[id]/commands';

vi.hoisted(() => Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true }));

type RowProps = ComponentProps<typeof import('@/ui')['ListRow']>;
type ButtonProps = ComponentProps<typeof import('@/ui')['Button']>;
type FlatProps = {
  data?: unknown[];
  renderItem?: (input: { item: unknown; index: number }) => ReactNode;
  ListHeaderComponent?: ReactNode;
  ListEmptyComponent?: ReactNode;
  ListFooterComponent?: ReactNode;
  onEndReached?: () => void;
};

const probe = vi.hoisted(() => ({
  unitId: 'unit-1',
  role: 'owner',
  readerTimezone: 'Europe/Berlin' as string | null,
  rows: [] as RowProps[],
  groups: [] as Array<{ title?: string; note?: string }>,
  pills: [] as string[],
  buttons: [] as ButtonProps[],
  flat: null as FlatProps | null,
  requests: [] as Array<{
    method: string;
    path: string;
    query: Record<string, string>;
    body?: unknown;
  }>,
  respond: null as null | ((url: URL, init?: RequestInit) => Response | Promise<Response>),
  lost: vi.fn(),
}));

type Children = { children?: ReactNode };

vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ id: probe.unitId }),
  useFocusEffect: (effect: () => undefined | (() => void)) => {
    useEffect(() => effect(), [effect]);
  },
  useCanGoBack: () => true,
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn() },
}));

vi.mock('@/navigation/RecordMissing', () => ({
  RecordMissing: ({ children }: Children) => <section>{children}</section>,
}));

vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: 'https://fleet.test',
    lost: probe.lost,
    measurement: undefined,
    me: { id: 'person-1', role: probe.role },
    readerTimezone: probe.readerTimezone,
    organizationTimezone: 'UTC',
  }),
}));

vi.mock('@/lib/feel', () => ({
  feel: { tap: vi.fn(), done: vi.fn(), refused: vi.fn(), select: vi.fn() },
}));

vi.mock('react-native', () => ({
  View: ({ children }: Children) => <div>{children}</div>,
  Text: ({ children }: Children) => <span>{children}</span>,
  FlatList: (props: FlatProps) => {
    probe.flat = props;
    return (
      <div>
        {props.ListHeaderComponent}
        {props.data && props.data.length > 0
          ? props.data.map((item, index) => (
              <div key={JSON.stringify(item)}>{props.renderItem?.({ item, index })}</div>
            ))
          : props.ListEmptyComponent}
        {props.ListFooterComponent}
      </div>
    );
  },
  RefreshControl: () => null,
  AppState: {
    currentState: 'active',
    addEventListener: () => ({ remove: vi.fn() }),
  },
  Platform: { OS: 'ios', select: ({ ios }: { ios: unknown }) => ios },
  StyleSheet: { hairlineWidth: 0.5 },
}));

vi.mock('@/ui', () => {
  const box = ({ children }: Children) => <div>{children}</div>;
  return {
    Page: box,
    Inset: box,
    Empty: ({ children }: Children) => <div>{children}</div>,
    Refusal: ({ children }: Children) => <aside>{children}</aside>,
    Busy: ({ label }: { label?: string }) => <span>{label}</span>,
    Icon: () => null,
    Txt: ({ children }: Children) => <span>{children}</span>,
    Group: ({ title, note, children }: Children & { title?: string; note?: string }) => {
      probe.groups.push({ title, note });
      return (
        <section>
          {title}
          {note}
          {children}
        </section>
      );
    },
    ListRow: (props: RowProps) => {
      probe.rows.push(props);
      return (
        <div>
          {props.title}
          {props.subtitle}
          {props.value}
          {props.trailing}
        </div>
      );
    },
    Pill: ({ label }: { label?: string }) => {
      if (label !== undefined) probe.pills.push(label);
      return <span>{label}</span>;
    },
    Button: (props: ButtonProps) => {
      probe.buttons.push(props);
      return <button type="button">{props.label}</button>;
    },
  };
});

const fetched = vi.fn<typeof fetch>();

const settle = async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

async function mount() {
  let widget!: ReactTestRenderer;
  await act(async () => {
    widget = create(<CommandScreen />);
  });
  await settle();
  await settle();
  return widget;
}

const textOf = (value: unknown): string => {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(textOf).join(' ');
  if (value && typeof value === 'object' && 'children' in value)
    return textOf((value as { children?: unknown }).children);
  return '';
};

const rows = (title: string) => probe.rows.filter((row) => row.title === title);
const values = (title: string) => rows(title).map((row) => row.value);
const subtitles = (title: string) => rows(title).map((row) => row.subtitle);
const requests = () =>
  probe.requests.filter((request) => request.path === `/v1/vehicles/${probe.unitId}/commands`);
const pageOf = (commands: UnitCommand[], page: number, total: number): UnitCommands => ({
  commands,
  waiting: commands.filter((command) => command.state === 'queued'),
  waitingLimit: 10,
  total,
  page,
  pageSize: LIMITS.pageSize,
});

beforeEach(() => {
  probe.unitId = 'unit-1';
  probe.role = 'owner';
  probe.readerTimezone = 'Europe/Berlin';
  probe.rows.length = 0;
  probe.groups.length = 0;
  probe.pills.length = 0;
  probe.buttons.length = 0;
  probe.flat = null;
  probe.requests.length = 0;
  probe.respond = null;
  probe.lost.mockClear();
  fetched.mockReset();
  vi.stubGlobal('fetch', fetched);
  fetched.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    probe.requests.push({
      method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      body,
    });
    if (!probe.respond) return Response.json({ error: 'Unexpected request' }, { status: 500 });
    return probe.respond(url, init);
  });
});

describe('unit command history', () => {
  it('shows each of the six states with its fields, properties and literals', async () => {
    probe.respond = () => Response.json(COMMANDS);
    const widget = await mount();
    const html = JSON.stringify(widget.toJSON());
    expect(requests()).toHaveLength(1);
    expect(requests()[0]).toMatchObject({
      method: 'GET',
      query: { page: '1', pageSize: String(LIMITS.pageSize) },
    });
    expect(html).toContain("This is history, not the device's current condition.");
    expect(new Set(probe.pills).size).toBe(6);
    for (const state of Object.keys(COMMAND_STATUS) as UnitCommand['state'][]) {
      expect(probe.pills).toContain(COMMAND_STATUS[state].label);
    }
    expect(values('Asked by')).toContain('System');
    expect(values('Asked by')).toContain('Owner One');
    expect(values('Tries')).toEqual(expect.arrayContaining(['0 tries', '1 try', '3 tries']));
    expect(values('Round trip')).toEqual(expect.arrayContaining(['1450 ms', '2100 ms', 'None']));
    expect(subtitles('Reply')).toEqual(expect.arrayContaining(['ok', 'None']));
    expect(subtitles('Error')).toEqual(
      expect.arrayContaining(['device refused the request', 'expired before the device answered']),
    );
    expect(subtitles('Properties')).toEqual(
      expect.arrayContaining([
        'text=Return to depot, driverId=fixture-driver-1',
        'index=1, on=true',
        'keys=["apn","server"]',
        'text=AT+CSQ, vendorMode=raw, channels=[1,2]',
      ]),
    );
    expect(rows('Properties').some((row) => row.subtitle === 'None')).toBe(true);
    const zone = probe.readerTimezone ?? undefined;
    expect(values('Created')).toContain(dateTime(COMMAND_FIXTURES.queued.createdAt, zone));
    expect(values('Expires')).toContain(dateTime(COMMAND_FIXTURES.queued.expiresAt ?? '', zone));
    expect(values('Sent')).toContain(dateTime(COMMAND_FIXTURES.answered.sentAt ?? '', zone));
    expect(values('Answered')).toContain(
      dateTime(COMMAND_FIXTURES.answered.answeredAt ?? '', zone),
    );
    expect(probe.buttons).toEqual([]);
    await act(async () => widget.unmount());
  });

  it('reads page by page using page and pageSize and appends the next page', async () => {
    probe.respond = (url) => {
      const page = url.searchParams.get('page');
      return Response.json(
        page === '1'
          ? pageOf([COMMAND_FIXTURES.queued], 1, 2)
          : pageOf([COMMAND_FIXTURES.sent], 2, 2),
      );
    };
    const widget = await mount();
    expect(requests()[0]?.query).toEqual({
      page: '1',
      pageSize: String(LIMITS.pageSize),
    });
    expect(rows('Asked by').map((row) => row.value)).toEqual(['System']);
    await act(async () => probe.flat?.onEndReached?.());
    await settle();
    await settle();
    expect(requests()).toHaveLength(2);
    expect(requests()[1]?.query).toEqual({
      page: '2',
      pageSize: String(LIMITS.pageSize),
    });
    expect(subtitles('Properties')).toContain('text=Return to depot, driverId=fixture-driver-1');
    await act(async () => widget.unmount());
  });

  it('gives an empty history its own words', async () => {
    probe.respond = () => Response.json(EMPTY_COMMANDS);
    const widget = await mount();
    const html = JSON.stringify(widget.toJSON());
    expect(html).toContain('No commands have been sent to this unit yet.');
    expect(html).toContain("This is history, not the device's current condition.");
    expect(probe.rows).toEqual([]);
    expect(probe.buttons).toEqual([]);
    await act(async () => widget.unmount());
  });

  it('names a deleted unit whose command history is gone', async () => {
    probe.respond = () => Response.json({ error: 'No such unit' }, { status: 404 });
    const widget = await mount();
    const html = JSON.stringify(widget.toJSON());
    expect(html).toContain('This unit is no longer on the install.');
    expect(html).toContain('Its command history cannot be shown.');
    expect(probe.buttons).toEqual([]);
    await act(async () => widget.unmount());
  });

  it('explains an unreachable install and still only reads', async () => {
    probe.respond = () => Promise.reject(new TypeError('Network request failed'));
    const widget = await mount();
    await act(async () => {
      await new Promise((resolve) =>
        setTimeout(resolve, LIMITS.retryPauseMs * LIMITS.readAttempts + 50),
      );
    });
    await settle();
    const html = JSON.stringify(widget.toJSON());
    expect(html).toContain('The install could not be reached.');
    expect(html).toContain('Command history is unavailable until the connection returns.');
    expect(html).toContain("This is history, not the device's current condition.");
    expect(probe.buttons.map((button) => button.label)).toEqual(['Try again']);
    expect(requests().every((request) => request.method === 'GET')).toBe(true);
    await act(async () => widget.unmount());
  });

  it('keeps the rows already read when the next page fails', async () => {
    probe.respond = (url) => {
      const page = url.searchParams.get('page');
      return page === '1'
        ? Response.json(pageOf([COMMAND_FIXTURES.queued], 1, 2))
        : Response.json({ error: 'Install unavailable' }, { status: 503 });
    };
    const widget = await mount();
    await act(async () => probe.flat?.onEndReached?.());
    await act(async () => {
      await new Promise((resolve) =>
        setTimeout(resolve, LIMITS.retryPauseMs * LIMITS.readAttempts + 50),
      );
    });
    await settle();
    expect(requests()).toHaveLength(1 + LIMITS.readAttempts);
    expect(
      requests()
        .slice(1)
        .every((request) => request.query.page === '2'),
    ).toBe(true);
    expect(new Set(values('Asked by'))).toEqual(new Set(['System']));
    const html = JSON.stringify(widget.toJSON());
    expect(html).toContain('The next page could not be read.');
    expect(probe.buttons.map((button) => button.label)).toEqual(['Try again']);
    await act(async () => widget.unmount());
  });

  it.each(['owner', 'operator', 'viewer'])(
    'gives a %s only GET requests and no send, cancel or retry control for a queued command',
    async (role) => {
      probe.role = role;
      probe.respond = () => Response.json(pageOf([COMMAND_FIXTURES.queued], 1, 1));
      const widget = await mount();
      expect(COMMAND_FIXTURES.queued.state).toBe('queued');
      expect(requests()).toHaveLength(1);
      for (const request of probe.requests) {
        expect(request.method).toBe('GET');
        expect(request.path).toBe(`/v1/vehicles/${probe.unitId}/commands`);
        expect(request.body).toBeUndefined();
      }
      expect(probe.buttons).toEqual([]);
      expect(probe.rows.every((row) => row.onPress === undefined)).toBe(true);
      const html = textOf(widget.toJSON());
      expect(html).toContain('Queued');
      expect(html).toContain('position.request');
      expect(html).toContain('System');
      await act(async () => widget.unmount());
    },
  );
});
