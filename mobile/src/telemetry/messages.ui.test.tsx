// The raw-message screen against a scripted install: real API hooks, real telemetry model, and
// only native controls and sharing replaced. Covers the day strip, exact message window, message
// fields, narrower periods, exact replay handoff, export warning/name, FlatList virtualization and
// cancellation on leaving.
import type { ComponentProps, ReactNode } from 'react';
import { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Messages } from '@/api/schema';
import {
  TELEMETRY_DAYS,
  TELEMETRY_MESSAGES,
  TELEMETRY_SERIES,
  TELEMETRY_SERIES_COMPLETE,
  TELEMETRY_WINDOW,
} from '@/api/telemetry.fixture';
import { dayLabel } from '@/lib/readerTime';
import { FIXED, PALETTE } from '@/theme/tokens';
import { exportRows, narrowerWindows, telemetryCsv, telemetryFilename } from './model';

const probe = vi.hoisted(() => ({
  params: { id: 'unit-1', day: '2026-01-07' } as Record<string, string | undefined>,
  readerTimezone: 'UTC' as string | null,
  messages: null as Messages | null,
  series: null as typeof TELEMETRY_SERIES | null,
  holdMessages: false,
  holdSeries: false,
  requests: [] as Array<{
    method: string;
    path: string;
    query: Record<string, string>;
    signal: AbortSignal | null;
  }>,
  buttons: [] as Array<ComponentProps<typeof import('@/ui')['Button']>>,
  pressables: [] as Array<{ label?: string; onPress?: () => void }>,
  flatLists: [] as Array<{ count: number }>,
  pushes: [] as unknown[],
  setParams: [] as unknown[],
  handoff: vi.fn(),
  write: vi.fn(),
  remove: vi.fn(),
  order: [] as string[],
  written: null as Uint8Array | null,
  lost: vi.fn(),
}));

vi.hoisted(() => Object.assign(globalThis, { __DEV__: false }));

type Children = { children?: ReactNode };
vi.mock('expo-router', () => ({
  useLocalSearchParams: () => probe.params,
  useFocusEffect: (effect: () => undefined | (() => void)) => {
    useEffect(() => effect(), [effect]);
  },
  Stack: { Screen: () => null },
  router: {
    push: (href: unknown) => probe.pushes.push(href),
    setParams: (params: Record<string, string | undefined>) => {
      probe.setParams.push(params);
      probe.params = { ...probe.params, ...params };
    },
  },
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: 'https://fleet.test',
    lost: probe.lost,
    readerTimezone: probe.readerTimezone,
    measurement: undefined,
  }),
}));
vi.mock('@/media/handoff', () => ({
  createHandoffFile: (extension: string, name?: string) => {
    const filename = name ?? `routly-1-1${extension}`;
    return {
      name: filename,
      uri: `file:///cache/routly-shared/${filename}`,
      write: async (bytes: Uint8Array) => {
        probe.order.push('write');
        probe.written = bytes;
      },
    };
  },
  handoffFile: async (...args: unknown[]) => {
    probe.order.push('share');
    await probe.handoff(...args);
  },
  removeHandoffFile: probe.remove,
}));
vi.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: () => ({ remove: vi.fn() }),
  },
  ScrollView: ({ children }: Children) => <div>{children}</div>,
  View: ({ children }: Children) => <div>{children}</div>,
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
  }: Children & { onPress?: () => void; accessibilityLabel?: string }) => {
    probe.pressables.push({ label: accessibilityLabel, onPress });
    return (
      <button type="button" aria-label={accessibilityLabel} onClick={onPress}>
        {children}
      </button>
    );
  },
  FlatList: ({
    data,
    renderItem,
    keyExtractor,
    ListHeaderComponent,
    ListEmptyComponent,
  }: {
    data: readonly unknown[];
    renderItem: (info: { item: unknown; index: number }) => ReactNode;
    keyExtractor?: (item: unknown, index: number) => string;
    ListHeaderComponent?: ReactNode;
    ListEmptyComponent?: ReactNode;
  }) => {
    probe.flatLists.push({ count: data.length });
    const rows =
      data.length === 0
        ? (ListEmptyComponent ?? null)
        : data
            .slice(0, 10)
            .map((item, index) => (
              <div key={keyExtractor ? keyExtractor(item, index) : index}>
                {renderItem({ item, index })}
              </div>
            ));
    return (
      <div data-flatlist>
        {ListHeaderComponent ?? null}
        {rows}
      </div>
    );
  },
}));
vi.mock('@/theme', () => ({
  FIXED: { ground: '#000000', ink: '#ffffff' },
  GUTTER: 16,
  RADIUS: { md: 8 },
  SPACE: { xs: 2, sm: 4, md: 8, xl: 16 },
  useTheme: () => ({ c: { subtle: '#eee', accent: '#09f', accentForeground: '#fff' } }),
}));
vi.mock('@/ui', () => ({
  Inset: ({ children }: Children) => <div>{children}</div>,
  Row: ({ children, style }: Children & { style?: { flexWrap?: string } }) => (
    <div data-wrap={style?.flexWrap}>{children}</div>
  ),
  Txt: ({ children, style }: Children & { style?: { color?: string } }) => (
    <span data-color={style?.color}>{children}</span>
  ),
  Busy: ({ label }: { label?: string }) => <span>{label}</span>,
  Empty: ({ children }: Children) => <div>{children}</div>,
  Refusal: ({ children }: Children) => <aside>{children}</aside>,
  Button: (props: ComponentProps<typeof import('@/ui')['Button']>) => {
    probe.buttons.push(props);
    return (
      <button type="button" onClick={props.onPress}>
        {props.label}
      </button>
    );
  },
  RowDivider: () => <hr />,
}));

const fetched = vi.fn<typeof fetch>();

async function settle() {
  for (let round = 0; round < 4; round += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function mount() {
  let widget!: ReactTestRenderer;
  await act(async () => {
    widget = create(<MessagesScreen />);
  });
  await settle();
  return widget;
}

async function pressButton(label: string) {
  const button = probe.buttons.findLast((one) => one.label === label);
  if (!button) throw new Error(`missing button ${label}`);
  await act(async () => {
    await button.onPress();
  });
  await settle();
}

const pressable = (label: string) => {
  const found = probe.pressables.findLast((one) => one.label === label);
  if (!found) throw new Error(`missing pressable ${label}`);
  return found;
};

const MessagesScreen = (await import('../../app/(app)/(fleet)/unit/[id]/messages')).default;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  probe.params = { id: 'unit-1', day: '2026-01-07' };
  probe.readerTimezone = 'UTC';
  probe.messages = TELEMETRY_MESSAGES;
  probe.series = TELEMETRY_SERIES_COMPLETE;
  probe.holdMessages = false;
  probe.holdSeries = false;
  probe.requests.length = 0;
  probe.buttons.length = 0;
  probe.pressables.length = 0;
  probe.flatLists.length = 0;
  probe.pushes.length = 0;
  probe.setParams.length = 0;
  probe.handoff.mockClear();
  probe.write.mockClear();
  probe.remove.mockClear();
  probe.order.length = 0;
  probe.written = null;
  probe.lost.mockClear();
  vi.stubGlobal('fetch', fetched);
  fetched.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    probe.requests.push({
      method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      signal: init?.signal ?? null,
    });
    if (url.pathname === '/v1/vehicles/unit-1/days') return Response.json(TELEMETRY_DAYS);
    if (url.pathname === '/v1/vehicles/unit-1/messages') {
      if (probe.holdMessages) return new Promise<Response>(() => {});
      return Response.json(probe.messages ?? TELEMETRY_MESSAGES);
    }
    if (url.pathname === '/v1/vehicles/unit-1/sensors/series') {
      if (probe.holdSeries) return new Promise<Response>(() => {});
      return Response.json(probe.series ?? TELEMETRY_SERIES_COMPLETE);
    }
    return Response.json({ error: `Unexpected ${method} ${url.pathname}` }, { status: 500 });
  });
});

describe('raw telemetry messages screen', () => {
  it('shows every day count, reads the exact local day and lists every field newest first', async () => {
    const widget = await mount();
    const stripRead = probe.requests.find(({ path }) => path.endsWith('/days'));
    expect(stripRead?.query.to).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(stripRead?.query.from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const messagesRead = probe.requests.find(({ path }) => path.endsWith('/messages'));
    expect(messagesRead?.query).toEqual({
      from: TELEMETRY_WINDOW.from,
      to: TELEMETRY_WINDOW.to,
    });

    const text = JSON.stringify(widget.toJSON());
    expect(text).toContain('6 messages · 2 trips');
    expect(text).toContain('1 events · 3 media');
    expect(text).toContain('overspeed, harshBrake');
    expect(text).toContain('jt808.alarm=1024');
    expect(text).toContain('fuel-1=42.5');
    expect(text).toContain('Device 2026-01-07T10:00:05.900Z · Server 2026-01-07T10:00:06.000Z');
    expect(text).toContain('Position not valid');
    expect(text).toContain('Device reported no fix');
    expect(text).toContain('No position captured');
    expect(text).toContain('custom.flag=\\"kept\\"');
    expect(text.indexOf('2026-01-07T10:00:05.900Z')).toBeLessThan(
      text.indexOf('2026-01-07T09:30:00.000Z'),
    );

    await act(async () => {
      pressable('Message at 2026-01-07T10:00:05.900Z, open replay at this time').onPress?.();
    });
    expect(probe.pushes).toEqual([
      {
        pathname: '/unit/[id]/track',
        params: {
          id: 'unit-1',
          day: '2026-01-07',
          at: '2026-01-07T10:00:05.900Z',
        },
      },
    ]);
    await act(async () => widget.unmount());
  });

  it('says the period holds more and offers narrower halves and other days', async () => {
    const widget = await mount();
    const text = JSON.stringify(widget.toJSON());
    expect(text).toContain('This period holds more messages than one page.');
    const [first] = narrowerWindows(TELEMETRY_WINDOW);
    const firstButton = probe.buttons.find(({ label }) => label.startsWith('First half'));
    const secondButton = probe.buttons.find(({ label }) => label.startsWith('Second half'));
    expect(firstButton).toBeDefined();
    expect(secondButton).toBeDefined();
    await act(async () => {
      firstButton?.onPress?.();
    });
    await settle();
    const narrowed = probe.requests.filter(({ path }) => path.endsWith('/messages')).at(-1);
    expect(narrowed?.query).toEqual({ from: first.from, to: first.to });

    const other = dayLabel('2026-01-06', 'UTC');
    const dayPressable = probe.pressables.find((one) =>
      one.label?.startsWith(`${other}: 3 messages, 2 trips, 1 events, 1 media`),
    );
    expect(dayPressable).toBeDefined();
    await act(async () => dayPressable?.onPress?.());
    await settle();
    expect(probe.setParams.at(-1)).toEqual({ day: '2026-01-06' });
    const reread = probe.requests.filter(({ path }) => path.endsWith('/messages')).at(-1);
    expect(reread?.query.from).toBe('2026-01-06T00:00:00.000Z');
    expect(reread?.query.to).toBe('2026-01-06T23:59:59.999Z');
    await act(async () => widget.unmount());
  });

  it('exports every message as CSV and names the file when truncated, asking first', async () => {
    let widget = await mount();
    await pressButton('Export CSV');
    const seriesRead = probe.requests.find(({ path }) => path.endsWith('/sensors/series'));
    expect(seriesRead?.query).toEqual({
      from: TELEMETRY_WINDOW.from,
      to: TELEMETRY_WINDOW.to,
      every: '1',
    });
    expect(probe.handoff).toHaveBeenCalledWith(
      expect.anything(),
      'text/csv',
      telemetryFilename('unit-1', TELEMETRY_WINDOW, 'csv', false),
      expect.anything(),
    );
    expect(new TextDecoder().decode(probe.written ?? undefined)).toBe(
      telemetryCsv(exportRows(TELEMETRY_SERIES_COMPLETE)),
    );
    await act(async () => widget.unmount());

    probe.handoff.mockClear();
    probe.write.mockClear();
    probe.order.length = 0;
    probe.series = TELEMETRY_SERIES;
    widget = await mount();
    await pressButton('Export CSV');
    expect(probe.handoff).not.toHaveBeenCalled();
    const warning = JSON.stringify(widget.toJSON());
    expect(warning).toContain('incomplete before sharing');
    expect(warning).toContain('Share incomplete CSV');
    await pressButton('Share incomplete CSV');
    expect(probe.order).toEqual(['write', 'share']);
    expect(probe.handoff).toHaveBeenCalledWith(
      expect.anything(),
      'text/csv',
      telemetryFilename('unit-1', TELEMETRY_WINDOW, 'csv', true),
      expect.anything(),
    );
    const filename = probe.handoff.mock.calls[0]?.[2] as string;
    expect(filename).toContain('-incomplete.csv');
    await act(async () => widget.unmount());
  });

  it('passes a large day to FlatList without mounting every row itself', async () => {
    const base = Date.parse('2026-01-07T12:00:00.000Z');
    probe.messages = {
      messages: Array.from({ length: 500 }, (_, index) => ({
        ...TELEMETRY_MESSAGES.messages[1]!,
        timestamp: new Date(base + index * 1000).toISOString(),
      })),
      more: false,
    };
    const widget = await mount();
    expect(probe.flatLists.at(-1)?.count).toBe(500);
    const rows = probe.pressables.filter((one) => one.label?.startsWith('Message at '));
    expect(rows.length).toBe(10);
    expect(JSON.stringify(widget.toJSON())).not.toContain(
      new Date(base + 499 * 1000).toISOString(),
    );
    await act(async () => widget.unmount());
  });

  it('aborts the messages and export reads when the screen is left', async () => {
    probe.holdMessages = true;
    let widget = await mount();
    const messagesRead = probe.requests.find(({ path }) => path.endsWith('/messages'));
    expect(messagesRead?.signal?.aborted).toBe(false);
    await act(async () => widget.unmount());
    expect(messagesRead?.signal?.aborted).toBe(true);

    probe.holdMessages = false;
    probe.holdSeries = true;
    widget = await mount();
    await pressButton('Export CSV');
    const seriesRead = probe.requests.filter(({ path }) => path.endsWith('/sensors/series')).at(-1);
    expect(seriesRead?.signal?.aborted).toBe(false);
    await act(async () => widget.unmount());
    expect(seriesRead?.signal?.aborted).toBe(true);
  });
});
