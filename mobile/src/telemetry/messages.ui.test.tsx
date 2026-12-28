// The raw-message screen against a scripted install: real API hooks, real telemetry model, and
// only native controls and sharing replaced. Covers the day strip, exact message window, message
// fields, narrower periods, exact replay handoff, export warning/name, FlatList virtualization and
// cancellation on leaving.
import type { ComponentProps, ReactNode } from 'react';
import { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import type { Messages } from '@/api/schema';
import {
  TELEMETRY_DAYS,
  TELEMETRY_MESSAGES,
  TELEMETRY_SERIES,
  TELEMETRY_SERIES_COMPLETE,
  TELEMETRY_STRIP,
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
  seriesStatus: 200,
  requests: [] as Array<{
    method: string;
    path: string;
    query: Record<string, string>;
    signal: AbortSignal | null;
  }>,
  buttons: [] as Array<ComponentProps<typeof import('@/ui')['Button']>>,
  pressables: [] as Array<{ label?: string; hint?: string; onPress?: () => void }>,
  flatLists: [] as Array<{ count: number }>,
  pushes: [] as unknown[],
  setParams: [] as unknown[],
  created: [] as Array<{ extension: string; name?: string }>,
  availability: Promise.resolve() as Promise<void>,
  handoffStarted: 0,
  focusCleanups: [] as Array<() => void>,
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
    useEffect(() => {
      const cleanup = effect();
      if (typeof cleanup !== 'function') return undefined;
      probe.focusCleanups.push(cleanup);
      return () => {
        const at = probe.focusCleanups.indexOf(cleanup);
        if (at >= 0) probe.focusCleanups.splice(at, 1);
        cleanup();
      };
    }, [effect]);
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
  HandoffError: class HandoffError extends Error {
    name = 'HandoffError';
  },
  createHandoffFile: (extension: string, name?: string) => {
    probe.created.push({ extension, name });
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
    probe.handoffStarted += 1;
    await probe.availability;
    const signal = args[3] as AbortSignal | undefined;
    if (signal?.aborted) throw new ApiError(0, 'The request was cancelled.', true);
    probe.order.push('share');
    await probe.handoff(...args);
  },
  removeHandoffFile: probe.remove,
}));
vi.mock('react-native', () => ({
  StyleSheet: { hairlineWidth: 1 },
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
    accessibilityHint,
  }: Children & {
    onPress?: () => void;
    accessibilityLabel?: string;
    accessibilityHint?: string;
  }) => {
    probe.pressables.push({ label: accessibilityLabel, hint: accessibilityHint, onPress });
    return (
      <button
        type="button"
        aria-label={accessibilityLabel}
        aria-description={accessibilityHint}
        onClick={onPress}
      >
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

const pressable = (prefix: string) => {
  const found = probe.pressables.findLast((one) => one.label?.startsWith(prefix));
  if (!found) throw new Error(`missing pressable ${prefix}`);
  return found;
};

const blur = async () => {
  const cleanups = probe.focusCleanups.splice(0);
  await act(async () => {
    for (const cleanup of cleanups) cleanup();
  });
  await settle();
};

const MessagesScreen = (await import('../../app/(app)/(fleet)/unit/[id]/messages')).default;

afterEach(() => vi.useRealTimers());

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  probe.params = { id: 'unit-1', day: '2026-01-07' };
  probe.readerTimezone = 'UTC';
  probe.messages = TELEMETRY_MESSAGES;
  probe.series = TELEMETRY_SERIES_COMPLETE;
  probe.holdMessages = false;
  probe.holdSeries = false;
  probe.seriesStatus = 200;
  probe.requests.length = 0;
  probe.buttons.length = 0;
  probe.pressables.length = 0;
  probe.flatLists.length = 0;
  probe.pushes.length = 0;
  probe.setParams.length = 0;
  probe.created.length = 0;
  probe.availability = Promise.resolve();
  probe.handoffStarted = 0;
  probe.focusCleanups.length = 0;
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
      if (probe.seriesStatus !== 200) {
        return Response.json(
          { error: probe.seriesStatus === 401 ? 'session ended' : 'forbidden' },
          { status: probe.seriesStatus },
        );
      }
      return Response.json(probe.series ?? TELEMETRY_SERIES_COMPLETE);
    }
    return Response.json({ error: `Unexpected ${method} ${url.pathname}` }, { status: 500 });
  });
});

describe('raw telemetry messages screen', () => {
  it('shows every day count, reads the exact local day and lists every field newest first', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-11T12:00:00.000Z'));
    const widget = await mount();
    const stripRead = probe.requests.find(({ path }) => path.endsWith('/days'));
    expect(stripRead?.query).toEqual(TELEMETRY_STRIP);
    expect(stripRead?.query).toEqual({ from: '2025-12-29', to: '2026-01-11' });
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
    expect(text).toContain('"data-color":"#000000"');
    expect(text.indexOf('2026-01-07T10:00:05.900Z')).toBeLessThan(
      text.indexOf('2026-01-07T09:30:00.000Z'),
    );

    const row = pressable('Message at 2026-01-07T10:00:05.900Z');
    expect(row.hint).toBe('Open replay at this time');
    expect(row.label).toContain(
      'Position: 36.721, -4.421 · 48.5 km/h · 32 m · 120° · 9 satellites',
    );
    expect(row.label).toContain('Alarms: overspeed, harshBrake');
    expect(row.label).toContain(
      'Parameters: position.valid=true · position.fix=true · jt808.alarm=1024 · source="live"',
    );
    expect(row.label).toContain('Sensors: fuel-1=42.5 · ignition=1');
    expect(pressable('Message at 2026-01-07T09:15:00.000Z').label).toContain(
      'Position: Device reported no fix',
    );
    await act(async () => {
      row.onPress?.();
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
    expect(text).toContain('"data-wrap":"wrap"');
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
    expect(probe.created.at(-1)).toEqual({
      extension: '.csv',
      name: telemetryFilename('unit-1', TELEMETRY_WINDOW, 'csv', false),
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
    expect(probe.created).toContainEqual({
      extension: '.csv',
      name: telemetryFilename('unit-1', TELEMETRY_WINDOW, 'csv', true),
    });
    expect(probe.created.at(-1)?.name).toContain('-incomplete.csv');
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

  it('rebuilds the selected window when the reader timezone changes', async () => {
    const widget = await mount();
    probe.requests.length = 0;
    probe.readerTimezone = 'Europe/Berlin';
    await act(async () => {
      widget.update(<MessagesScreen />);
    });
    await settle();
    const reread = probe.requests.filter(({ path }) => path.endsWith('/messages')).at(-1);
    expect(reread?.query).toEqual({
      from: '2026-01-06T23:00:00.000Z',
      to: '2026-01-07T22:59:59.999Z',
    });
    const text = JSON.stringify(widget.toJSON());
    expect(text).toContain(
      'Every message from 12:00 AM to 11:59 PM, with time, position, values, parameters and alarms.',
    );
    expect(text).not.toContain('01:00 AM');
    expect(text).toContain('11:00:05 · live');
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

  it('ends the session on a 401 export read and keeps other refusals in the screen', async () => {
    probe.seriesStatus = 401;
    let widget = await mount();
    await pressButton('Export CSV');
    expect(probe.lost).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(widget.toJSON())).toContain('Your session has ended. Sign in again.');
    await act(async () => widget.unmount());

    probe.seriesStatus = 403;
    probe.lost.mockClear();
    widget = await mount();
    await pressButton('Export CSV');
    expect(probe.lost).not.toHaveBeenCalled();
    const page = JSON.stringify(widget.toJSON());
    expect(page).toContain('Forbidden');
    expect(page).not.toContain('Your session has ended');
    await act(async () => widget.unmount());
  });

  it('cancels an active share before the export controls hide and drops a pending export on blur', async () => {
    probe.series = TELEMETRY_SERIES;
    let release!: () => void;
    probe.availability = new Promise<void>((resolve) => {
      release = resolve;
    });
    let widget = await mount();
    await pressButton('Export CSV');
    expect(JSON.stringify(widget.toJSON())).toContain('Share incomplete CSV');
    await act(async () => {
      probe.buttons.findLast((one) => one.label === 'Share incomplete CSV')?.onPress?.();
    });
    await settle();
    expect(probe.handoffStarted).toBe(1);
    expect(probe.handoff).not.toHaveBeenCalled();
    expect(probe.order).toEqual(['write']);
    await pressButton('Cancel export');
    expect(JSON.stringify(widget.toJSON())).not.toContain('Share incomplete CSV');
    release();
    await settle();
    expect(probe.handoff).not.toHaveBeenCalled();
    expect(probe.remove).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(widget.toJSON())).not.toContain('Export cancelled');
    await act(async () => widget.unmount());

    probe.availability = Promise.resolve();
    probe.created.length = 0;
    probe.remove.mockClear();
    widget = await mount();
    await pressButton('Export CSV');
    expect(JSON.stringify(widget.toJSON())).toContain('Share incomplete CSV');
    await blur();
    expect(JSON.stringify(widget.toJSON())).not.toContain('Share incomplete CSV');
    await act(async () => widget.unmount());
  });

  it('aborts the export read when the route blurs without unmounting', async () => {
    probe.holdSeries = true;
    const widget = await mount();
    await pressButton('Export CSV');
    const seriesRead = probe.requests.filter(({ path }) => path.endsWith('/sensors/series')).at(-1);
    expect(seriesRead?.signal?.aborted).toBe(false);
    await blur();
    expect(seriesRead?.signal?.aborted).toBe(true);
    await act(async () => widget.unmount());
  });
});

describe('raw telemetry day strip contrast', () => {
  const channel = (value: number): number => {
    const scaled = value / 255;
    return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  };
  const luminance = (hex: string): number =>
    0.2126 * channel(Number.parseInt(hex.slice(1, 3), 16)) +
    0.7152 * channel(Number.parseInt(hex.slice(3, 5), 16)) +
    0.0722 * channel(Number.parseInt(hex.slice(5, 7), 16));
  const contrast = (one: string, other: string): number => {
    const first = luminance(one);
    const second = luminance(other);
    return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
  };

  it('keeps the selected capsule text at WCAG AA contrast in both appearances', () => {
    for (const mode of ['light', 'dark'] as const) {
      expect(contrast(FIXED.ground, PALETTE[mode].accent), mode).toBeGreaterThanOrEqual(4.5);
    }
  });
});
