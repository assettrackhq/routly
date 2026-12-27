import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrackPoint } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import Track from '../../app/(app)/(fleet)/unit/[id]/track';
import { TRIP } from './fixtures';
import { fractionAt, windowOfDay } from './replay';
import { clearReplays } from './replayMemory';

type Reading = {
  data: unknown;
  error: string | null;
  cause: unknown;
  loading: boolean;
  pending: boolean;
  reload: () => void;
};
const P1: TrackPoint = {
  at: '2026-03-29T10:00:00.000Z',
  position: { latitude: 52.5, longitude: 13.4, speed: 37 },
};
const P2: TrackPoint = {
  at: '2026-03-29T10:00:30.000Z',
  position: { latitude: 52.51, longitude: 13.41, speed: 44 },
};
const P3: TrackPoint = {
  at: '2026-03-29T10:01:00.000Z',
  position: { latitude: 52.52, longitude: 13.42, speed: 51 },
};
// Half an hour after P1, so the silence between them is longer than the gap threshold.
const FAR: TrackPoint = {
  at: '2026-03-29T10:30:00.000Z',
  position: { latitude: 52.55, longitude: 13.45, speed: 60 },
};
const DAY = '2026-03-29';
const ZONE = 'Europe/Berlin';
const WINDOW = windowOfDay(DAY, ZONE);
const FROM_ISO = new Date(WINDOW.from).toISOString();
const FLEET = '/v1/vehicles';
const TRIPS = '/v1/vehicles/{id}/trips';
const TRACK = '/v1/vehicles/{id}/track';
const UNIT = '/v1/vehicles/{id}';

const probe = vi.hoisted(() => ({
  params: { id: 'unit-1', day: '2026-03-29' } as { id: string; day?: string },
  reads: {} as Record<string, Reading>,
  keyed: {} as Record<string, Reading>,
  loads: [] as Array<{ path: string; options?: Record<string, unknown> }>,
  rows: [] as Array<{ title: string; value?: string; onPress?: () => void }>,
  maps: [] as Array<Record<string, unknown>>,
  chips: [] as Array<{
    chosen: string | null;
    onChoose: (value: string | null) => void;
    choices: unknown[];
  }>,
  buttons: [] as Array<{ label: string; onPress: () => void; disabled?: boolean }>,
  segments: [] as Array<{
    label?: string;
    chosen: string;
    onChoose: (value: string) => void;
    choices: Array<{ value: string; label: string }>;
  }>,
  seek: [] as Array<{
    onLayout?: (event: unknown) => void;
    onAccessibilityAction?: (event: unknown) => void;
  }>,
  pressables: [] as Array<{ onPress?: (event: unknown) => void }>,
  asks: [] as Array<{
    title: string;
    picks: Array<{ label: string }>;
    then: (at: number | null) => void;
  }>,
  reducedMotion: false,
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
  useLocalSearchParams: () => probe.params,
  router: { push: probe.push, setParams: probe.setParams },
}));
vi.mock('@/api/hooks', () => ({
  useWatching: () => true,
  useLoad: (path: string, options?: Record<string, unknown>) => {
    probe.loads.push({ path, options });
    const params = (options?.params ?? {}) as { id?: string };
    const query = (options?.query ?? {}) as { day?: string; from?: string };
    const key = `${path}|${params.id ?? ''}|${query.day ?? query.from ?? ''}`;
    return probe.keyed[key] ?? probe.reads[path] ?? reading(null);
  },
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: 'https://install.test',
    me: { id: 'viewer-1' },
    measurement: { speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' },
    readerTimezone: 'Europe/Berlin',
  }),
}));
vi.mock('@/map', () => ({
  TrackMap: (props: Record<string, unknown>) => {
    probe.maps.push(props);
    return null;
  },
}));
vi.mock('react-native', () => ({
  AccessibilityInfo: {
    isReduceMotionEnabled: () => Promise.resolve(probe.reducedMotion),
    addEventListener: () => ({ remove: () => {} }),
  },
  ScrollView: ({ children }: { children?: ReactNode }) => <section>{children}</section>,
  View: (props: {
    children?: ReactNode;
    accessibilityRole?: string;
    onLayout?: (event: unknown) => void;
    onAccessibilityAction?: (event: unknown) => void;
  }) => {
    if (props.accessibilityRole === 'adjustable') {
      probe.seek.push({
        onLayout: props.onLayout,
        onAccessibilityAction: props.onAccessibilityAction,
      });
    }
    return <div>{props.children}</div>;
  },
  Pressable: (props: {
    children?: ReactNode | ((state: { pressed: boolean }) => ReactNode);
    onPress?: (event: unknown) => void;
  }) => {
    probe.pressables.push(props);
    return (
      <button type="button">
        {typeof props.children === 'function' ? props.children({ pressed: false }) : props.children}
      </button>
    );
  },
}));
vi.mock('@/theme', () => ({
  GUTTER: 16,
  SPACE: { xs: 4, sm: 8, md: 12 },
  RADIUS: { sm: 8, md: 12, pill: 999 },
  TOUCH: 44,
  useTheme: () => ({
    c: {
      accent: '#007aff',
      accentForeground: '#ffffff',
      subtle: '#eeeeee',
      card: '#ffffff',
      border: '#cccccc',
      danger: '#ff3b30',
      success: '#34c759',
    },
  }),
}));
vi.mock('@/ui', () => ({
  ask: (title: string, picks: Array<{ label: string }>, then: (at: number | null) => void) => {
    probe.asks.push({ title, picks, then });
  },
  Button: (props: { label: string; onPress: () => void; disabled?: boolean }) => {
    probe.buttons.push(props);
    return (
      <button type="button" disabled={props.disabled}>
        {props.label}
      </button>
    );
  },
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
  Group: ({ title, note, children }: { title?: string; note?: string; children?: ReactNode }) => (
    <section>
      {title}
      {children}
      {note}
    </section>
  ),
  ListRow: (props: { title: string; value?: string; onPress?: () => void }) => {
    probe.rows.push(props);
    return (
      <button type="button" onClick={props.onPress}>
        {props.title}
        {props.value}
      </button>
    );
  },
  Refusal: ({ children }: { children?: ReactNode }) =>
    children ? <aside>{children}</aside> : null,
  Segments: (props: {
    label?: string;
    chosen: string;
    onChoose: (value: string) => void;
    choices: Array<{ value: string; label: string }>;
  }) => {
    probe.segments.push(props);
    return null;
  },
  Txt: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  TownsCredit: () => null,
}));

const text = (screen: ReactTestRenderer): string => JSON.stringify(screen.toJSON());
const open = async (): Promise<ReactTestRenderer> => {
  let screen!: ReactTestRenderer;
  await act(async () => {
    screen = create(<Track />);
  });
  return screen;
};
const press = async (screen: ReactTestRenderer, label: string): Promise<void> => {
  const button = probe.buttons.findLast((entry) => entry.label === label);
  expect(button, `button ${label}`).toBeDefined();
  await act(async () => button?.onPress());
  void screen;
};
const advance = async (ms: number): Promise<void> => {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
};
const chooseSpeed = async (screen: ReactTestRenderer, value: '1' | '2'): Promise<void> => {
  const speed = probe.segments.findLast((entry) => entry.label === 'Speed');
  expect(speed).toBeDefined();
  await act(async () => speed?.onChoose(value));
  void screen;
};
const seekTo = async (screen: ReactTestRenderer, at: number): Promise<void> => {
  const bar = probe.seek.at(-1);
  expect(bar).toBeDefined();
  await act(async () => bar?.onLayout?.({ nativeEvent: { layout: { width: 1000 } } }));
  const fraction = fractionAt(WINDOW, at);
  await act(async () =>
    probe.pressables.at(-1)?.onPress?.({ nativeEvent: { locationX: fraction * 1000 } }),
  );
  void screen;
};
const compareAdd = async (screen: ReactTestRenderer): Promise<void> => {
  const before = probe.asks.length;
  await press(screen, 'Compare another unit');
  expect(probe.asks.length).toBe(before + 1);
  await act(async () => probe.asks.at(-1)?.then(0));
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-03-30T12:00:00.000Z'));
  clearReplays();
  vi.clearAllMocks();
  probe.params = { id: 'unit-1', day: DAY };
  probe.loads.length = 0;
  probe.rows.length = 0;
  probe.maps.length = 0;
  probe.chips.length = 0;
  probe.buttons.length = 0;
  probe.segments.length = 0;
  probe.seek.length = 0;
  probe.pressables.length = 0;
  probe.asks.length = 0;
  probe.reducedMotion = false;
  probe.push.mockReset();
  probe.setParams.mockReset();
  probe.keyed = {};
  probe.reads = {
    [FLEET]: reading({ vehicles: [], total: 0, page: 1, pageSize: 50 }),
    [TRIPS]: reading({ trips: [TRIP] }),
    [TRACK]: reading({ points: [P1, P2] }),
    [UNIT]: reading(null),
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});
afterEach(() => vi.useRealTimers());

describe('local-day replay on the track screen', () => {
  it('plays, pauses, speeds, seeks and follows, showing an exact returned point', async () => {
    probe.reads[TRACK] = reading({ points: [P1, P2, P3] });
    const screen = await open();
    expect(probe.segments.findLast((entry) => entry.label === 'Speed')?.chosen).toBe('1');
    expect(text(screen)).toContain('52.50000, 13.40000');
    expect(text(screen)).toContain('37 km/h');
    expect(probe.maps.at(-1)?.cursor).toEqual({ at: P1.at, coordinate: [13.4, 52.5] });

    await press(screen, 'Play');
    expect(probe.buttons.findLast((entry) => entry.label === 'Pause')).toBeDefined();
    await advance(LIMITS.replayHoldMs);
    expect(text(screen)).toContain('52.51000, 13.41000');
    expect(probe.maps.at(-1)?.cursor).toEqual({ at: P2.at, coordinate: [13.41, 52.51] });

    await chooseSpeed(screen, '2');
    expect(probe.segments.findLast((entry) => entry.label === 'Speed')?.chosen).toBe('2');
    await advance(LIMITS.replayHoldMs / 2);
    expect(text(screen)).toContain('52.52000, 13.42000');
    expect(probe.maps.at(-1)?.cursor).toEqual({ at: P3.at, coordinate: [13.42, 52.52] });

    await press(screen, 'Follow');
    expect(probe.buttons.findLast((entry) => entry.label === 'Following')).toBeDefined();
    expect(probe.maps.at(-1)?.follow).toBe(true);

    await press(screen, 'Pause');
    const paused = probe.maps.at(-1)?.cursor;
    await advance(LIMITS.replayHoldMs * 4);
    expect(probe.maps.at(-1)?.cursor).toEqual(paused);
    expect(probe.buttons.findLast((entry) => entry.label === 'Play')).toBeDefined();

    await seekTo(screen, Date.parse(P2.at));
    expect(probe.maps.at(-1)?.cursor).toEqual({ at: P2.at, coordinate: [13.41, 52.51] });
    await press(screen, 'Next point');
    expect(probe.maps.at(-1)?.cursor).toEqual({ at: P3.at, coordinate: [13.42, 52.52] });
    await press(screen, 'Previous point');
    expect(probe.maps.at(-1)?.cursor).toEqual({ at: P2.at, coordinate: [13.41, 52.51] });
    await act(async () => screen.unmount());
  });

  it('says there is no reading between points and in a gap, inventing no position', async () => {
    probe.reads[TRACK] = reading({ points: [P1, P2] });
    const screen = await open();
    await seekTo(screen, Date.parse('2026-03-29T10:00:15.000Z'));
    expect(text(screen)).toContain('No reading at 12:00:15.');
    expect(text(screen)).toContain('No returned position at this moment.');
    expect(text(screen)).not.toContain('Gap in the record.');
    expect(probe.maps.at(-1)?.cursor).toBeNull();

    await act(async () => screen.unmount());
    clearReplays();
    probe.rows.length = 0;
    probe.reads[TRACK] = reading({ points: [P1, FAR] });
    const gapScreen = await open();
    await press(gapScreen, 'Play');
    await advance(LIMITS.replayHoldMs);
    expect(text(gapScreen)).toContain('No reading at 12:15:00.');
    expect(text(gapScreen)).toContain('Gap in the record.');
    expect(probe.maps.at(-1)?.cursor).toBeNull();
    // Only returned points appear as point rows; the gap is not a point.
    const pointRows = new Set(
      probe.rows.map((row) => row.title).filter((title) => title.includes('·')),
    );
    expect(pointRows.size).toBe(2);
    expect(text(gapScreen)).not.toContain('interpolat');
    await act(async () => gapScreen.unmount());
  });

  it('handles a single point and an empty day without inventing anything', async () => {
    probe.reads[TRACK] = reading({ points: [P1] });
    const single = await open();
    expect(text(single)).toContain('52.50000, 13.40000');
    expect(text(single)).toContain('37 km/h');
    await press(single, 'Play');
    await advance(LIMITS.replayHoldMs);
    expect(probe.buttons.findLast((entry) => entry.label === 'Play')).toBeDefined();
    expect(probe.maps.at(-1)?.cursor).toEqual({ at: P1.at, coordinate: [13.4, 52.5] });
    await act(async () => single.unmount());
    clearReplays();

    probe.reads[TRACK] = reading({ points: [] });
    probe.reads[TRIPS] = reading({ trips: [] });
    const empty = await open();
    expect(text(empty)).toContain('No positions were recorded in this window.');
    expect(text(empty)).toContain('No reading at 00:00:00.');
    expect(text(empty)).toContain('It did not move on this day.');
    expect(probe.buttons.findLast((entry) => entry.label === 'Play')?.disabled).toBe(true);
    expect(probe.maps.at(-1)?.cursor).toBeNull();
    await act(async () => empty.unmount());
  });

  it('chooses the last returned point when two share an instant and never blends them', async () => {
    const other: TrackPoint = {
      at: P1.at,
      position: { latitude: 52.6, longitude: 13.5, speed: 80 },
    };
    probe.reads[TRACK] = reading({ points: [P1, other] });
    const screen = await open();
    expect(text(screen)).toContain('52.60000, 13.50000');
    expect(text(screen)).toContain('80 km/h');
    expect(text(screen)).not.toContain('52.50000, 13.40000 ·');
    expect(probe.maps.at(-1)?.cursor).toEqual({ at: other.at, coordinate: [13.5, 52.6] });
    // Both returned rows remain available to VoiceOver, with their own facts.
    const rows = new Set(
      probe.rows
        .map((row) => row.title)
        .filter((title) => title.includes('52.50000') || title.includes('52.60000')),
    );
    expect(rows.size).toBe(2);
    await act(async () => screen.unmount());
  });

  it('gives the same point facts to the VoiceOver list and seeks on a row press', async () => {
    probe.reads[TRACK] = reading({ points: [P1, P2] });
    const screen = await open();
    const row = probe.rows.find((candidate) => candidate.value === '44 km/h');
    expect(row?.title).toBe('12:00:30 · 52.51000, 13.41000');
    await act(async () => row?.onPress?.());
    expect(text(screen)).toContain('44 km/h');
    expect(text(screen)).toContain('52.51000, 13.41000');
    expect(probe.maps.at(-1)?.cursor).toEqual({ at: P2.at, coordinate: [13.41, 52.51] });
    await act(async () => screen.unmount());
  });

  it('restores time, speed, day and follow without holding an old position as current', async () => {
    probe.reads[TRACK] = reading({ points: [P1, P2] });
    const first = await open();
    await press(first, 'Next point');
    await chooseSpeed(first, '2');
    await press(first, 'Follow');
    expect(probe.maps.at(-1)?.cursor).toEqual({ at: P2.at, coordinate: [13.41, 52.51] });
    await act(async () => first.unmount());

    const second = await open();
    expect(probe.maps.at(-1)?.cursor).toEqual({ at: P2.at, coordinate: [13.41, 52.51] });
    expect(probe.segments.findLast((entry) => entry.label === 'Speed')?.chosen).toBe('2');
    expect(probe.buttons.findLast((entry) => entry.label === 'Following')).toBeDefined();
    expect(probe.buttons.findLast((entry) => entry.label === 'Play')).toBeDefined();

    await seekTo(second, Date.parse('2026-03-29T10:00:15.000Z'));
    await act(async () => second.unmount());
    const third = await open();
    expect(text(third)).toContain('No reading at 12:00:15.');
    expect(probe.maps.at(-1)?.cursor).toBeNull();
    await act(async () => third.unmount());
  });

  it('restores the remembered day when the screen returns without a linked day', async () => {
    probe.reads[TRACK] = reading({ points: [P1, P2] });
    const first = await open();
    await act(async () => probe.chips.at(-1)?.onChoose('2026-03-28'));
    await act(async () => first.unmount());
    probe.params = { id: 'unit-1' };
    const second = await open();
    expect(probe.chips.at(-1)?.chosen).toBe('2026-03-28');
    expect(probe.setParams).toHaveBeenLastCalledWith({ day: '2026-03-28' });
    const tripRead = probe.loads.filter((entry) => entry.path === TRIPS).at(-1);
    expect(tripRead?.options?.query).toEqual({ day: '2026-03-28' });
    await act(async () => second.unmount());
  });

  it('runs several units on one clock and names a failing unit while the others play', async () => {
    const u2Point: TrackPoint = {
      at: '2026-03-29T10:00:00.000Z',
      position: { latitude: 53.5, longitude: 14.4, speed: 20 },
    };
    probe.reads[FLEET] = reading({
      vehicles: [
        { id: 'unit-1', name: 'Van one' },
        { id: 'unit-2', name: 'Van two' },
      ],
      total: 2,
      page: 1,
      pageSize: 50,
    });
    probe.keyed[`${TRACK}|unit-2|${FROM_ISO}`] = reading({ points: [u2Point] });
    const screen = await open();
    await compareAdd(screen);
    expect(text(screen)).toContain('Van two');
    expect(text(screen)).toContain('53.50000, 14.40000');
    await press(screen, 'Play');
    await advance(LIMITS.replayHoldMs);
    expect(probe.maps.at(-1)?.cursor).toEqual({ at: P2.at, coordinate: [13.41, 52.51] });

    await press(screen, 'Remove Van two');
    expect(text(screen)).not.toContain('Van two');
    await act(async () => screen.unmount());
  });

  it('names a failing unit while the other units still replay', async () => {
    probe.reads[FLEET] = reading({
      vehicles: [
        { id: 'unit-1', name: 'Van one' },
        { id: 'unit-2', name: 'Van two' },
      ],
      total: 2,
      page: 1,
      pageSize: 50,
    });
    probe.keyed[`${TRACK}|unit-2|${FROM_ISO}`] = reading(null, { error: 'Track is offline' });
    const screen = await open();
    await compareAdd(screen);
    expect(text(screen)).toContain('Van two');
    expect(text(screen)).toContain('Could not read this unit: Track is offline');
    expect(text(screen)).toContain('52.50000, 13.40000');
    await press(screen, 'Play');
    await advance(LIMITS.replayHoldMs);
    expect(probe.maps.at(-1)?.cursor).toEqual({ at: P2.at, coordinate: [13.41, 52.51] });
    expect(text(screen)).toContain('Could not read this unit: Track is offline');
    await act(async () => screen.unmount());
  });

  it('refuses a unit past the stated limit with a reason', async () => {
    expect(LIMITS.replayUnits).toBe(3);
    probe.reads[FLEET] = reading({
      vehicles: [
        { id: 'unit-1', name: 'Van one' },
        { id: 'unit-2', name: 'Van two' },
        { id: 'unit-3', name: 'Van three' },
        { id: 'unit-4', name: 'Van four' },
      ],
      total: 4,
      page: 1,
      pageSize: 50,
    });
    for (const id of ['unit-2', 'unit-3', 'unit-4']) {
      probe.keyed[`${TRACK}|${id}|${FROM_ISO}`] = reading({ points: [P1] });
    }
    const screen = await open();
    await compareAdd(screen);
    await compareAdd(screen);
    expect(text(screen)).toContain('On one clock · 3/3');
    const asked = probe.asks.length;
    await press(screen, 'Compare another unit');
    expect(probe.asks.length).toBe(asked);
    expect(text(screen)).toContain(
      'The replay holds at most 3 units on one clock. Remove one before adding another.',
    );
    await act(async () => screen.unmount());
  });

  it('passes reduced motion to the map so the marker jumps rather than glides', async () => {
    probe.reducedMotion = true;
    const screen = await open();
    expect(probe.maps.at(-1)?.reducedMotion).toBe(true);
    await act(async () => screen.unmount());
  });
});
