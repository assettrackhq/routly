// The trip sensor section: one series request for the whole trip, only the chosen sensors drawn,
// the replay cursor marked at the same moment, touch seeking the clock, trip-only statistics, a
// table carrying the same values, and distinct states for no sensors, no readings and failure.
import type { ComponentProps, ReactNode } from 'react';
import { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Measurement, SensorSeries, Trip } from '@/api/schema';
import { dateTime, timeSeconds } from '@/lib/readerTime';
import { TRIP } from './fixtures';
import { atFraction, fractionAt, windowOfTrip } from './replay';
import { TripSensors } from './TripSensors';

type Children = { children?: ReactNode };
type Chips = {
  label?: string;
  choices: Array<{ value: string; label: string }>;
  chosen: readonly string[];
  onToggle: (value: string) => void;
};
type ViewProps = {
  testID?: string;
  style?: Record<string, unknown>;
  accessibilityLabel?: string;
  onLayout?: (event: { nativeEvent: { layout: { width: number } } }) => void;
  onResponderGrant?: (event: { nativeEvent: { locationX: number } }) => void;
  onResponderMove?: (event: { nativeEvent: { locationX: number } }) => void;
};

const probe = vi.hoisted(() => ({
  rows: [] as Array<ComponentProps<typeof import('@/ui')['ListRow']>>,
  buttons: [] as Array<ComponentProps<typeof import('@/ui')['Button']>>,
  chips: [] as Array<Chips>,
  views: [] as ViewProps[],
  requests: [] as Array<{ method: string; path: string; query: Record<string, string> }>,
  series: null as SensorSeries | null,
  seriesFor: null as ((url: URL, init?: RequestInit) => Response | Promise<Response>) | null,
  measurement: undefined as Measurement | undefined,
  seek: vi.fn(),
  lost: vi.fn(),
  signal: null as AbortSignal | null,
}));

vi.mock('expo-router', () => ({
  useFocusEffect: (effect: () => undefined | (() => void)) => {
    useEffect(() => effect(), [effect]);
  },
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: 'https://fleet.test',
    lost: probe.lost,
    measurement: probe.measurement,
    readerTimezone: undefined,
  }),
}));
vi.mock('@/theme', () => ({
  RADIUS: { md: 12, pill: 999 },
  SPACE: { xs: 4, sm: 8, md: 12, xl: 16, xxl: 24 },
  toneColor: () => 'blue',
  useTheme: () => ({ c: { foreground: '#000000', card: '#ffffff', muted: '#eeeeee' } }),
}));
vi.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: () => ({ remove: vi.fn() }),
  },
  View: (props: ViewProps & Children) => {
    probe.views.push(props);
    return <div>{props.children}</div>;
  },
}));
vi.mock('@/ui', () => ({
  Busy: ({ label }: { label: string }) => <span>{label}</span>,
  Button: (props: ComponentProps<typeof import('@/ui')['Button']>) => {
    probe.buttons.push(props);
    return (
      <button type="button" disabled={props.disabled}>
        {props.label}
      </button>
    );
  },
  Empty: ({ children }: Children) => <section>{children}</section>,
  Group: ({ title, note, children }: Children & { title?: string; note?: string }) => (
    <section>
      {title}
      {note}
      {children}
    </section>
  ),
  Inset: ({ children }: Children) => <div>{children}</div>,
  ListRow: (props: ComponentProps<typeof import('@/ui')['ListRow']>) => {
    probe.rows.push(props);
    return (
      <div>
        {props.title}
        {props.value}
      </div>
    );
  },
  MultiChips: (props: Chips) => {
    probe.chips.push(props);
    return <div>{props.choices.map((choice) => choice.label).join(' ')}</div>;
  },
  Refusal: ({ children }: Children) => (children ? <aside>{children}</aside> : null),
  Txt: ({ children }: Children) => <span>{children}</span>,
}));

const point = (at: string, values: Record<string, number>) => ({
  at,
  position: null,
  values,
  params: {},
  alarms: [],
});

const SERIES: SensorSeries = {
  sensors: [
    { key: 'fuel', label: 'Tank', unit: 'L', type: 'fuelLevel', icon: 'fuel', digital: false },
    { key: 'ignition', label: 'Ignition', unit: '', type: 'ignition', icon: 'key', digital: true },
  ],
  points: [
    point('2026-03-28T22:00:00.000Z', { fuel: 99, ignition: 1 }),
    point('2026-03-28T22:45:00.000Z', { fuel: 10, ignition: 0 }),
    point('2026-03-28T23:15:00.000Z', { fuel: 20, ignition: 1 }),
    point('2026-03-28T23:45:00.000Z', { ignition: 0 }),
    point('2026-03-29T01:15:00.000Z', { fuel: 30, ignition: 1 }),
    point('2026-03-29T02:00:00.000Z', { fuel: 50, ignition: 1 }),
  ],
};

const SERIES_PATH = '/v1/vehicles/unit-1/sensors/series';
const TRIP_B: Trip = {
  ...TRIP,
  begin: '2026-04-01T10:00:00.000Z',
  end: '2026-04-01T11:00:00.000Z',
};
const SERIES_B: SensorSeries = {
  sensors: SERIES.sensors,
  points: [
    point('2026-04-01T10:00:00.000Z', { fuel: 70, ignition: 0 }),
    point('2026-04-01T11:00:00.000Z', { fuel: 80, ignition: 1 }),
  ],
};

const row = (title: string) => probe.rows.findLast((entry) => entry.title === title);
const markup = (widget: ReactTestRenderer) => JSON.stringify(widget.toJSON());
const fetched = vi.fn<typeof fetch>();
let widget: ReactTestRenderer | null = null;
let seek = vi.fn();

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function element(trip: Trip, at: number) {
  return (
    <TripSensors
      unitId="unit-1"
      trip={trip}
      measurement={probe.measurement}
      at={at}
      onSeek={seek}
    />
  );
}

async function mount(trip: Trip = TRIP, at = Date.parse(TRIP.begin)) {
  await act(async () => {
    widget = create(element(trip, at));
  });
  await settle();
  await settle();
  return widget as ReactTestRenderer;
}

async function show(trip: Trip, at: number) {
  await act(async () => {
    widget?.update(element(trip, at));
  });
  await settle();
}

async function toggle(key: string) {
  await act(async () => {
    probe.chips.at(-1)?.onToggle(key);
  });
  await settle();
}

function chart(sensor: string) {
  return probe.views.findLast((view) => view.testID === `trip-sensor-chart-${sensor}`);
}

function plot(sensor: string) {
  return probe.views.findLast((view) => view.testID === `trip-sensor-plot-${sensor}`);
}

function cursor(sensor: string) {
  return probe.views.findLast((view) => view.testID === `trip-sensor-cursor-${sensor}`);
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  probe.rows.length = 0;
  probe.buttons.length = 0;
  probe.chips.length = 0;
  probe.views.length = 0;
  probe.requests.length = 0;
  probe.series = SERIES;
  probe.seriesFor = null;
  probe.measurement = undefined;
  probe.signal = null;
  seek = vi.fn();
  probe.seek = seek;
  probe.lost.mockClear();
  vi.stubGlobal('fetch', fetched);
  fetched.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    probe.requests.push({
      method: init?.method ?? 'GET',
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
    });
    if (url.pathname === SERIES_PATH) {
      return probe.seriesFor?.(url, init) ?? Response.json(probe.series ?? SERIES);
    }
    return Response.json({ error: `Unexpected ${url.pathname}` }, { status: 500 });
  });
});

describe('trip sensor charts', () => {
  it('asks once for the trip series and draws only the chosen sensors', async () => {
    const screen = await mount();
    const reads = () => probe.requests.filter((entry) => entry.path === SERIES_PATH);
    expect(reads()).toHaveLength(1);
    expect(reads()[0]).toMatchObject({
      method: 'GET',
      query: { from: TRIP.begin, to: TRIP.end },
    });
    expect(probe.chips.at(-1)?.choices).toEqual([
      { value: 'fuel', label: 'Tank' },
      { value: 'ignition', label: 'Ignition' },
    ]);
    expect(markup(screen)).toContain('No sensor is chosen yet');
    expect(chart('fuel')).toBeUndefined();

    await toggle('fuel');
    expect(probe.chips.at(-1)?.chosen).toEqual(['fuel']);
    expect(chart('fuel')).toBeDefined();
    expect(chart('ignition')).toBeUndefined();
    expect(row('Lowest')?.value).toBe('10 L');
    expect(row('Highest')?.value).toBe('30 L');
    expect(row('Average')?.value).toBe('20 L');
    expect(row('Missing values')?.value).toBe('1');
    expect(markup(screen)).not.toContain('99 L');
    expect(markup(screen)).not.toContain('50 L');

    await toggle('ignition');
    expect(probe.chips.at(-1)?.chosen).toEqual(['fuel', 'ignition']);
    expect(chart('ignition')).toBeDefined();
    expect(markup(screen)).toContain('On/off sensor, drawn as steps.');
    // Changing what is drawn changes no request: the one answer covers every sensor of the trip.
    expect(reads()).toHaveLength(1);
  });

  it('keeps exact returned values in the trip table as the Sensors table does', async () => {
    probe.series = {
      sensors: SERIES.sensors,
      points: [
        point('2026-03-28T22:45:00.000Z', { fuel: 0.001, ignition: 1 }),
        point('2026-03-29T01:15:00.000Z', { fuel: 12.345, ignition: 0 }),
      ],
    };
    const screen = await mount();
    await toggle('fuel');
    expect(markup(screen)).toContain('0.001 L');
    expect(markup(screen)).toContain('12.345 L');
    const first = '2026-03-28T22:45:00.000Z';
    const last = '2026-03-29T01:15:00.000Z';
    expect(row(`${dateTime(first)} · ${timeSeconds(first)}`)?.value).toBe('0.001 L');
    expect(row(`${dateTime(last)} · ${timeSeconds(last)}`)?.value).toBe('12.345 L');
  });

  it('marks the replay cursor at the same moment, seeks on touch and never estimates', async () => {
    const first = await mount(TRIP, Date.parse('2026-03-28T23:15:00.000Z'));
    await toggle('fuel');
    const sampleTime = timeSeconds('2026-03-28T23:15:00.000Z');
    const sampleMark = fractionAt(windowOfTrip(TRIP), Date.parse('2026-03-28T23:15:00.000Z'));
    expect(markup(first)).toContain(`${sampleTime} · 20 L`);
    expect(cursor('fuel')?.style?.left).toBe(`${sampleMark * 100}%`);
    expect(plot('fuel')?.accessibilityLabel).toContain(`20 L at ${sampleTime}`);

    // Moving the cursor between returned points says there is no reading there.
    const between = Date.parse('2026-03-28T23:00:00.000Z');
    await show(TRIP, between);
    const betweenTime = timeSeconds('2026-03-28T23:00:00.000Z');
    const betweenMark = fractionAt(windowOfTrip(TRIP), between);
    expect(markup(widget as ReactTestRenderer)).toContain(`No reading at ${betweenTime}`);
    expect(cursor('fuel')?.style?.left).toBe(`${betweenMark * 100}%`);
    expect(plot('fuel')?.accessibilityLabel).toContain(`no reading at ${betweenTime}`);

    // Touching the chart seeks the replay clock to the same fraction of the trip.
    const target = chart('fuel');
    await act(async () => {
      target?.onLayout?.({ nativeEvent: { layout: { width: 200 } } });
    });
    const laidOut = chart('fuel');
    await act(async () => {
      laidOut?.onResponderGrant?.({ nativeEvent: { locationX: 100 } });
    });
    expect(seek).toHaveBeenLastCalledWith(atFraction(windowOfTrip(TRIP), 0.5));
    await act(async () => {
      laidOut?.onResponderMove?.({ nativeEvent: { locationX: 0 } });
    });
    expect(seek).toHaveBeenLastCalledWith(windowOfTrip(TRIP).from);
    expect(plot('fuel')?.accessibilityLabel).toContain('chart over this trip');
  });

  it('shows its own state for a unit without sensors, no readings in the trip and failure', async () => {
    probe.series = { sensors: [], points: [] };
    const none = await mount();
    expect(markup(none)).toContain('This unit has no sensors.');
    expect(probe.chips).toHaveLength(0);
    await act(async () => widget?.unmount());
    widget = null;

    probe.series = {
      sensors: SERIES.sensors,
      points: [point('2026-03-28T22:00:00.000Z', { fuel: 99, ignition: 1 })],
    };
    const empty = await mount();
    await toggle('fuel');
    expect(markup(empty)).toContain('No readings for Tank in this trip.');
    expect(chart('fuel')).toBeUndefined();
    expect(row('Lowest')).toBeUndefined();
    await act(async () => widget?.unmount());
    widget = null;

    probe.chips.length = 0;
    probe.requests.length = 0;
    // A refusal the client does not retry, so the failed state is reached without a backoff.
    probe.seriesFor = () =>
      Response.json({ error: 'Sensor history is unavailable' }, { status: 400 });
    const failed = await mount();
    await settle();
    expect(markup(failed)).toContain('The install could not be reached. Try again.');
    expect(probe.chips).toHaveLength(0);
    probe.seriesFor = null;
    await act(async () => {
      probe.buttons.findLast((entry) => entry.label === 'Try again')?.onPress?.();
    });
    await settle();
    await settle();
    expect(probe.requests.filter((entry) => entry.path === SERIES_PATH)).toHaveLength(2);
    expect(probe.chips.at(-1)?.choices.map((choice) => choice.value)).toEqual(['fuel', 'ignition']);
  });

  it('never shows an earlier trip values and drops its chosen sensors when the trip changes', async () => {
    let release: (response: Response) => void = () => {};
    const early = new Promise<Response>((resolve) => {
      release = resolve;
    });
    let served = 0;
    probe.seriesFor = (url) => {
      if (url.searchParams.get('from') !== TRIP.begin) return Response.json(SERIES_B);
      served += 1;
      return served === 1 ? early : Response.json(SERIES);
    };
    await mount(TRIP);
    expect(markup(widget as ReactTestRenderer)).toContain('Reading sensors for this trip');

    await show(TRIP_B, Date.parse(TRIP_B.begin));
    await settle();
    expect(probe.chips.at(-1)?.chosen).toEqual([]);
    await toggle('fuel');
    expect(row('Highest')?.value).toBe('80 L');
    expect(row('Lowest')?.value).toBe('70 L');

    // The first trip's answer lands after the second trip's chart is already on screen.
    await act(async () => release(Response.json(SERIES)));
    await settle();
    await settle();
    expect(row('Highest')?.value).toBe('80 L');
    expect(row('Lowest')?.value).toBe('70 L');
    expect(markup(widget as ReactTestRenderer)).not.toContain('30 L');
    expect(probe.requests.filter((entry) => entry.path === SERIES_PATH)).toHaveLength(2);

    // A trip switch after a choice starts the next trip with no sensor chosen.
    probe.views.length = 0;
    await show(TRIP, Date.parse(TRIP.begin));
    await settle();
    expect(probe.chips.at(-1)?.chosen).toEqual([]);
    expect(chart('fuel')).toBeUndefined();
    expect(markup(widget as ReactTestRenderer)).not.toContain('80 L');
  });

  it('cancels the trip series request when the screen is left', async () => {
    probe.seriesFor = (_url, init) => {
      probe.signal = init?.signal ?? null;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError')),
        );
      });
    };
    await mount();
    expect(probe.signal?.aborted).toBe(false);
    await act(async () => {
      widget?.unmount();
    });
    widget = null;
    expect(probe.signal?.aborted).toBe(true);
  });
});
