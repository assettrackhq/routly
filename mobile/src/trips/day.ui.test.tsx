import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dayLabel, dayOf, dayWindow } from '@/lib/readerTime';
import Track from '../../app/(app)/(fleet)/unit/[id]/track';
import { TRIP } from './fixtures';
import { clearReplays } from './replayMemory';

type Reading = {
  data: unknown;
  error: string | null;
  cause: unknown;
  loading: boolean;
  pending: boolean;
  reload: () => void;
};
type Row = { title: string; onPress?: () => void };
const probe = vi.hoisted(() => ({
  day: '2026-03-29',
  at: undefined as string | undefined,
  reads: {} as Record<string, Reading>,
  loads: [] as Array<{ path: string; options?: Record<string, unknown> }>,
  rows: [] as Row[],
  maps: [] as Array<{
    points: unknown[];
    cursor?: { at: string; coordinate: number[] } | null;
  }>,
  keyed: {} as Record<string, Record<string, Reading>>,
  chips: [] as Array<{
    chosen: string | null;
    onChoose: (value: string | null) => void;
    choices: unknown[];
  }>,
  push: vi.fn(),
  setParams: vi.fn(),
}));
const reading = (data: unknown, overrides: Partial<Reading> = {}): Reading => ({
  data,
  error: null,
  cause: null,
  loading: false,
  pending: false,
  reload: vi.fn(),
  ...overrides,
});

vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ id: 'unit-1', day: probe.day, at: probe.at }),
  router: {
    push: probe.push,
    setParams: (params: Record<string, string | undefined>) => {
      probe.setParams(params);
      if (params.day !== undefined) probe.day = params.day;
      if ('at' in params) probe.at = params.at;
    },
  },
}));
vi.mock('@/api/hooks', () => ({
  useWatching: () => true,
  useLoad: (path: string, options?: Record<string, unknown>) => {
    probe.loads.push({ path, options });
    const query = (options?.query ?? {}) as { day?: string; from?: string };
    return probe.keyed[query.day ?? query.from ?? '']?.[path] ?? probe.reads[path] ?? reading(null);
  },
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    measurement: { speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' },
    readerTimezone: 'Europe/Berlin',
  }),
}));
vi.mock('@/map', () => ({
  TrackMap: (props: {
    points: unknown[];
    cursor?: { at: string; coordinate: number[] } | null;
  }) => {
    probe.maps.push(props);
    return null;
  },
}));
vi.mock('react-native', () => ({
  AccessibilityInfo: {
    isReduceMotionEnabled: () => Promise.resolve(false),
    addEventListener: () => ({ remove: () => {} }),
  },
  ScrollView: ({ children }: { children?: ReactNode }) => <section>{children}</section>,
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Pressable: ({
    children,
    onPress,
  }: {
    children?: ReactNode | ((state: { pressed: boolean }) => ReactNode);
    onPress?: () => void;
  }) => (
    <button type="button" onClick={onPress}>
      {typeof children === 'function' ? children({ pressed: false }) : children}
    </button>
  ),
}));
vi.mock('@/theme', () => ({
  GUTTER: 16,
  SPACE: { sm: 8, md: 12 },
  RADIUS: { md: 12, pill: 999 },
  TOUCH: 44,
  useTheme: () => ({
    c: {
      accent: '#007aff',
      accentForeground: '#ffffff',
      subtle: '#eeeeee',
      card: '#ffffff',
      border: '#cccccc',
    },
  }),
}));
vi.mock('@/ui', () => ({
  ask: vi.fn(),
  Button: ({
    label,
    onPress,
    disabled,
  }: {
    label: string;
    onPress: () => void;
    disabled?: boolean;
  }) => (
    <button type="button" disabled={disabled} onClick={onPress}>
      {label}
    </button>
  ),
  Busy: ({ label }: { label: string }) => <section>{label}</section>,
  Card: ({ children }: { children?: ReactNode }) => <section>{children}</section>,
  Chips: (props: {
    chosen: string | null;
    onChoose: (value: string | null) => void;
    choices: unknown[];
  }) => {
    probe.chips.push(props);
    return null;
  },
  Empty: ({ children }: { children?: ReactNode }) => <section>{children}</section>,
  Group: ({ children }: { children?: ReactNode }) => <section>{children}</section>,
  ListRow: (props: Row) => {
    probe.rows.push(props);
    return <button type="button">{props.title}</button>;
  },
  Refusal: ({ children }: { children?: ReactNode }) => <aside>{children}</aside>,
  Segments: () => null,
  TownsCredit: () => null,
  Txt: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));

const TRIPS = '/v1/vehicles/{id}/trips';
const TRACK = '/v1/vehicles/{id}/track';
const UNIT = '/v1/vehicles/{id}';
const show = () => renderToStaticMarkup(<Track />);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-03-30T12:00:00.000Z'));
  probe.day = '2026-03-29';
  probe.at = undefined;
  clearReplays();
  probe.loads.length = 0;
  probe.rows.length = 0;
  probe.maps.length = 0;
  probe.keyed = {};
  probe.chips.length = 0;
  vi.clearAllMocks();
  probe.reads = {
    [TRIPS]: reading({ trips: [TRIP] }),
    [TRACK]: reading({
      points: [
        {
          at: '2026-03-27T22:45:00.000Z',
          position: { latitude: 52.5, longitude: 13.4, speed: 0 },
        },
      ],
    }),
    [UNIT]: reading(null),
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});
afterEach(() => vi.useRealTimers());

describe('trip day navigation and states', () => {
  it('choosing a local day rereads it and opens a trip by begin, not interval ID', async () => {
    await act(async () => {
      create(<Track />);
    });
    await act(async () => probe.chips.at(-1)?.onChoose('2026-03-28'));
    expect(probe.setParams).toHaveBeenLastCalledWith({ day: '2026-03-28' });
    expect(probe.loads.filter((entry) => entry.path === TRIPS).at(-1)?.options).toEqual({
      params: { id: 'unit-1' },
      query: { day: '2026-03-28' },
      resetOnKeyChange: true,
    });
    await act(async () => probe.rows.at(-1)?.onPress?.());
    expect(probe.push).toHaveBeenCalledExactlyOnceWith({
      pathname: '/unit/[id]/trip',
      params: { id: 'unit-1', day: '2026-03-28', begin: TRIP.begin },
    });
    expect(JSON.stringify(probe.push.mock.calls)).not.toContain(TRIP.id);
  });

  it('has distinct empty-day and offline states', () => {
    probe.reads[TRIPS] = reading({ trips: [] });
    expect(show()).toContain('It did not move on this day.');
    probe.reads[TRIPS] = reading(null, { error: 'Cannot reach install' });
    const page = show();
    expect(page).toContain('Cannot reach install');
    expect(page).toContain('This day could not be read. Reconnect and try again.');
    expect(page).not.toContain('It did not move on this day.');
  });

  it('keeps a route failure separate from the successfully read day', () => {
    probe.reads[TRACK] = reading(null, { error: 'Track is offline' });
    const page = show();
    expect(page).toContain('Track is offline');
    expect(page).toContain('42 km · 6 min idling');
    expect(page).not.toContain('It did not move on this day.');
  });

  it('retains an event-linked day outside history through the real Track selection', async () => {
    const begin = '2026-02-28T23:45:00.000Z';
    probe.day = dayOf(new Date(begin), 'Europe/Berlin');
    probe.reads[TRIPS] = reading({ trips: [{ ...TRIP, begin }] });
    let screen!: ReactTestRenderer;
    await act(async () => {
      screen = create(<Track />);
    });
    expect(probe.day).toBe('2026-03-01');
    expect(probe.chips.at(-1)?.chosen).toBe(probe.day);
    expect(probe.chips.at(-1)?.choices).toContainEqual({
      value: probe.day,
      label: dayLabel(probe.day, 'Europe/Berlin'),
    });
    expect(probe.setParams).not.toHaveBeenCalled();
    expect(probe.loads.filter((entry) => entry.path === TRIPS).at(-1)?.options).toEqual({
      params: { id: 'unit-1' },
      query: { day: probe.day },
      resetOnKeyChange: true,
    });
    expect(probe.loads.filter((entry) => entry.path === TRACK).at(-1)?.options).toEqual({
      params: { id: 'unit-1' },
      query: dayWindow(probe.day, 'Europe/Berlin'),
      resetOnKeyChange: true,
    });
    await act(async () => probe.rows.at(-1)?.onPress?.());
    expect(probe.push).toHaveBeenCalledExactlyOnceWith({
      pathname: '/unit/[id]/trip',
      params: { id: 'unit-1', day: probe.day, begin },
    });
    await act(async () => {
      probe.day = '2026-03-29';
      screen.update(<Track />);
    });
    expect(probe.chips.at(-1)?.chosen).toBe('2026-03-29');
    await act(async () => screen.unmount());
  });

  it('restores a message handoff at its exact moment for the linked day', async () => {
    const first = {
      at: '2026-03-29T10:00:00.000Z',
      position: { latitude: 52.5, longitude: 13.4, speed: 37 },
    };
    const second = {
      at: '2026-03-29T10:00:30.000Z',
      position: { latitude: 52.51, longitude: 13.41, speed: 44 },
    };
    probe.reads[TRACK] = reading({ points: [first, second] });
    probe.at = second.at;
    let screen!: ReactTestRenderer;
    await act(async () => {
      screen = create(<Track />);
    });
    expect(probe.maps.at(-1)?.cursor).toEqual({
      at: second.at,
      coordinate: [13.41, 52.51],
    });
    expect(probe.setParams).not.toHaveBeenCalled();
    await act(async () => screen.unmount());
  });

  it('drops the handoff on a day change so that day restores on its own', async () => {
    const linked = {
      at: '2026-03-29T10:00:30.000Z',
      position: { latitude: 52.51, longitude: 13.41, speed: 44 },
    };
    probe.reads[TRACK] = reading({
      points: [
        {
          at: '2026-03-29T10:00:00.000Z',
          position: { latitude: 52.5, longitude: 13.4, speed: 37 },
        },
        linked,
      ],
    });
    probe.at = linked.at;
    const nextFirst = {
      at: '2026-03-28T10:00:00.000Z',
      position: { latitude: 52.5, longitude: 13.4, speed: 20 },
    };
    const nextSecond = {
      at: '2026-03-28T10:00:30.000Z',
      position: { latitude: 52.6, longitude: 13.5, speed: 30 },
    };
    probe.keyed['2026-03-28'] = { [TRIPS]: reading({ trips: [TRIP] }) };
    probe.keyed[dayWindow('2026-03-28', 'Europe/Berlin').from] = {
      [TRACK]: reading({ points: [nextFirst, nextSecond] }),
    };
    let screen!: ReactTestRenderer;
    await act(async () => {
      screen = create(<Track />);
    });
    expect(probe.maps.at(-1)?.cursor?.at).toBe(linked.at);
    await act(async () => probe.chips.at(-1)?.onChoose('2026-03-28'));
    expect(probe.setParams).toHaveBeenCalledWith({ day: '2026-03-28', at: undefined });
    expect(probe.chips.at(-1)?.chosen).toBe('2026-03-28');
    expect(probe.maps.at(-1)?.cursor).toEqual({
      at: nextFirst.at,
      coordinate: [13.4, 52.5],
    });
    await act(async () => screen.unmount());
  });

  it('does not show a successful day after its selected successor fails to load', async () => {
    let screen!: ReactTestRenderer;
    await act(async () => {
      screen = create(<Track />);
    });
    probe.keyed['2026-03-28'] = {
      [TRIPS]: reading(null, { error: 'Cannot read the next day' }),
    };
    probe.keyed[dayWindow('2026-03-28', 'Europe/Berlin').from] = {
      [TRACK]: reading(
        { points: [{ at: '2026-03-28T22:50:00.000Z', lat: 1, lng: 2 }] },
        {
          error: 'Cannot read the next route',
          pending: true,
        },
      ),
    };
    probe.rows.length = 0;
    probe.maps.length = 0;
    await act(async () => probe.chips.at(-1)?.onChoose('2026-03-28'));
    for (const path of [TRIPS, TRACK]) {
      expect(probe.loads.filter((entry) => entry.path === path).at(-1)?.options).toMatchObject({
        resetOnKeyChange: true,
      });
    }
    expect(probe.rows).toHaveLength(0);
    expect(probe.maps.at(-1)?.points).toEqual([]);
    const page = JSON.stringify(screen.toJSON());
    expect(page).toContain('Cannot read the next day');
    expect(page).toContain('This day could not be read. Reconnect and try again.');
    expect(page).not.toContain('11:45 PM');
    await act(async () => screen.unmount());
  });
});
