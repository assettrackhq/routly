import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Unit, UnitGroup, UnitViews } from '@/api/schema';
import { fixtureUnit } from '@/api/unit.fixture';
import UnitScreen from '../../app/(app)/(fleet)/unit/[id]/index';
import {
  infoCard,
  mapCard,
  noteCard,
  reportCard,
  sensorCard,
  unsupportedCard,
  videoCard,
} from './fixtures';
import { UnitViewCards } from './UnitViewCards';

const probe = vi.hoisted(() => ({
  params: { id: 'u1', 'view-id': 'fleet' } as Record<string, string>,
  unit: null as Unit | null,
  answer: null as UnitViews | null,
  groups: [{ id: 'g1', name: 'Region', createdAt: '2026-07-26T00:00:00Z', unitIds: ['u1'] }] as
    | UnitGroup[]
    | null,
  rowPress: {} as Record<string, () => void>,
  calls: [] as unknown[][],
  runs: {} as Record<
    string,
    { answer: unknown; error: string | null; permission: string | null; loading: boolean }
  >,
  pushed: [] as unknown[],
  reach: vi.fn(),
  requests: [] as { method: string; path: string; body: unknown }[],
  realRuns: false,
  choices: [] as {
    options: { value: string; label: string }[];
    choose: (value: string | null) => void;
  }[],
}));
vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => probe.params,
  useRouter: () => ({
    push: (value: unknown) => probe.pushed.push(value),
    replace: (value: unknown) => probe.pushed.push(value),
    back: vi.fn(),
  }),
  useCanGoBack: () => false,
  router: { back: vi.fn(), replace: (value: unknown) => probe.pushed.push(value) },
}));
vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  StyleSheet: { hairlineWidth: 1 },
}));
vi.mock('@/ui', () => {
  const Box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Busy: ({ label }: { label: string }) => <span>{label}</span>,
    Button: ({ label, onPress }: { label: string; onPress?: () => void }) => {
      if (onPress) probe.rowPress[`button:${label}`] = onPress;
      return <button type="button">{label}</button>;
    },
    Card: Box,
    Empty: Box,
    Group: ({ title, children }: { title?: string; children?: ReactNode }) => (
      <section>
        {title}
        {children}
      </section>
    ),
    Icon: () => null,
    Inset: Box,
    Page: Box,
    Pill: ({ label }: { label: string }) => <span>{label}</span>,
    Refusal: Box,
    Row: Box,
    Tap: Box,
    TownsCredit: () => null,
    Txt: Box,
    Chips: (props: {
      choices: { value: string; label: string }[];
      onChoose: (value: string | null) => void;
    }) => {
      probe.choices.push({ options: props.choices, choose: props.onChoose });
      return (
        <nav>
          {props.choices.map((one) => (
            <span key={one.value}>{one.label}</span>
          ))}
        </nav>
      );
    },
    ListRow: (props: {
      title: string;
      subtitle?: string;
      value?: string;
      onPress?: () => void;
    }) => {
      if (props.title && props.onPress) probe.rowPress[props.title] = props.onPress;
      const { title, subtitle, value } = props;
      return (
        <div>
          {title}
          {subtitle}
          {value}
        </div>
      );
    },
  };
});
vi.mock('@/api/session', () => ({
  useSession: () => ({
    measurement: { speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' },
    readerTimezone: 'UTC',
  }),
}));
vi.mock('@/api/access', () => ({
  accessDecision: () => ({ state: 'ready', message: null }),
  useAccess: () => ({}),
}));
vi.mock('@/api/hooks', () => ({
  usePoll: (path: string) =>
    path === '/v1/unit-views'
      ? {
          data: probe.answer ?? undefined,
          error: null,
          cause: null,
          loading: probe.answer === null,
          pending: false,
        }
      : path === '/v1/unit-groups'
        ? {
            data: { groups: probe.groups ?? [] },
            error: null,
            loading: probe.groups === null,
            pending: false,
          }
        : path === '/v1/vehicles/{id}'
          ? { data: probe.unit, error: null, cause: null, loading: false, pending: false }
          : { data: { sensors: [] }, error: null, pending: false },
  useSend: () => ({ send: probe.reach }),
}));
vi.mock('@/api/client', () => ({
  ApiError: class ApiError extends Error {
    cancelled = false;
  },
  call: (_base: unknown, method: string, path: string, options: { body: unknown }) => {
    probe.requests.push({ method, path, body: options.body });
    return Promise.resolve({ widgets: [] });
  },
}));
vi.mock('@/flows/go', () => ({ go: (href: unknown) => () => probe.pushed.push(href) }));
vi.mock('@/media', () => ({
  LiveView: ({ stream }: { stream: { vehicleId: string; channel: number } }) =>
    createElement('span', {}, `live:${stream.vehicleId}:${stream.channel}`),
}));
vi.mock('@/map', () => ({
  FleetMap: ({ units }: { units: Unit[] }) =>
    createElement('span', {}, `map:${units.map((one) => one.id).join(',')}`),
}));
vi.mock('@/reports/render', () => ({
  ResultView: ({ kind, result }: { kind: string; result: { rows: Record<string, unknown>[] } }) =>
    createElement('span', {}, `result:${kind}:${JSON.stringify(result.rows)}`),
}));
vi.mock('@/provenance/UnitSensorSources', () => ({ UnitSensorSources: () => null }));
vi.mock('./useUnitViewRun', async () => {
  const { useUnitViewRun: actual } =
    await vi.importActual<typeof import('./useUnitViewRun')>('./useUnitViewRun');
  return {
    useUnitViewRun: (...args: Parameters<typeof actual>) => {
      probe.calls.push(args);
      const card = args[0];
      return (
        probe.runs[card.key] ??
        (probe.realRuns
          ? actual(...args)
          : { answer: null, error: null, permission: null, loading: false, reload: vi.fn() })
      );
    },
  };
});

beforeEach(() => {
  probe.unit = {
    ...fixtureUnit(1),
    id: 'u1',
    name: 'Unit one',
    channels: [{ name: 'Road', on: true }],
  };
  probe.groups = [{ id: 'g1', name: 'Region', createdAt: '2026-07-26T00:00:00Z', unitIds: ['u1'] }];
  probe.rowPress = {};
  probe.calls = [];
  probe.reach.mockReset();
  probe.reach.mockResolvedValue({ state: 'silent', rttMs: null });
  probe.requests = [];
  probe.realRuns = false;
});

const result = (id: string) => ({
  id,
  view: { kind: 'table' },
  answer: {
    columns: [{ key: 'distance', label: 'Distance', shape: 'distance', align: 'right' }],
    rows: [{ distance: 42 }],
    credits: [],
  },
});

describe('UnitViewCards', () => {
  beforeEach(() => {
    probe.runs = {};
  });
  it('keeps stored card order, titles, reports, notes, maps, live cameras and unsupported cards', () => {
    probe.runs.report = { answer: result('report'), error: null, permission: null, loading: false };
    probe.runs.note = {
      answer: { id: 'note', view: { kind: 'text', text: 'North gate' } },
      error: null,
      permission: null,
      loading: false,
    };
    const html = renderToStaticMarkup(
      <UnitViewCards
        view={{
          id: 'fleet',
          name: 'Fleet',
          version: 1,
          cards: [reportCard(), mapCard(), videoCard(), noteCard(), infoCard(), unsupportedCard()],
        }}
        unit={probe.unit!}
      />,
    );
    expect(html.indexOf('Seven-day trips')).toBeLessThan(html.indexOf('map:u1'));
    expect(html.indexOf('map:u1')).toBeLessThan(html.indexOf('live:u1:1'));
    expect(html.indexOf('live:u1:1')).toBeLessThan(html.indexOf('North gate'));
    expect(html).toContain('result:table:[{&quot;distance&quot;:42}]');
    expect(html).toContain('map:u1');
    expect(html).toContain('live:u1');
    expect(html).toContain('Unit information');
    expect(html).toContain('Control-room stream');
    expect(html).toContain('available in the console');
  });

  it('selects the saved usable live camera and never falls back to an excluded one', () => {
    const units = {
      ...probe.unit!,
      channels: [
        { n: 1, name: 'One', on: true },
        { n: 2, name: 'Two', on: true },
      ],
      cameraLostChannels: [],
    };
    const body = (camera: string[]) =>
      renderToStaticMarkup(
        <UnitViewCards
          view={{
            id: 'fleet',
            name: 'Fleet',
            version: 1,
            cards: [{ ...videoCard(), config: { ...videoCard().config, only: { camera } } }],
          }}
          unit={units}
        />,
      );
    expect(body(['2'])).toContain('live:u1:2');
    expect(body(['3'])).toContain('This camera is offline');
    expect(body(['3'])).not.toContain('live:u1:1');
    expect(body([])).toContain('live:u1:1');
  });

  it('collapses a titled card and gates its read until expanded', async () => {
    let screen!: ReturnType<typeof create>;
    await act(async () => {
      screen = create(
        <UnitViewCards
          view={{ id: 'compact', name: 'Compact', version: 1, cards: [videoCard()] }}
          unit={probe.unit!}
        />,
      );
    });
    await act(async () => probe.rowPress['Collapse Live cameras']?.());
    expect(
      screen.root.findAll((node) => node.children.includes('Live cameras')).length,
    ).toBeGreaterThan(0);
    expect(screen.root.findAll((node) => node.children.includes('live:u1'))).toHaveLength(0);
    expect(probe.calls.at(-1)?.[3]).toBe(false);
  });

  it('makes sensor cards explicitly unavailable through the real runner, even with queries', () => {
    probe.realRuns = true;
    const html = renderToStaticMarkup(
      <UnitViewCards
        view={{
          id: 'fleet',
          name: 'Fleet',
          version: 1,
          cards: [sensorCard(), sensorCard('query', true)],
        }}
        unit={probe.unit!}
      />,
    );
    expect(html.match(/Sensor voltage/g)).toHaveLength(4);
    expect(html.match(/available in the console/g)).toHaveLength(2);
    expect(html).not.toContain('result:');
    expect(probe.requests).toEqual([]);
  });

  it('retains the native camera for a video card with a leftover query', () => {
    probe.realRuns = true;
    const html = renderToStaticMarkup(
      <UnitViewCards
        view={{
          id: 'fleet',
          name: 'Fleet',
          version: 1,
          cards: [
            {
              ...videoCard(),
              config: { ...videoCard().config, widget: reportCard().config.widget },
            },
          ],
        }}
        unit={probe.unit!}
      />,
    );
    expect(html).toContain('live:u1');
    expect(html).not.toContain('available in the console');
    expect(probe.requests).toEqual([]);
  });

  it('shows a real no-answer failure in its own card', async () => {
    probe.realRuns = true;
    let screen!: ReturnType<typeof create>;
    await act(async () => {
      screen = create(
        <UnitViewCards
          view={{ id: 'fleet', name: 'Fleet', version: 1, cards: [reportCard()] }}
          unit={probe.unit!}
        />,
      );
    });
    expect(JSON.stringify(screen.toJSON())).toContain(
      'The install returned no answer for this card',
    );
    expect(JSON.stringify(screen.toJSON())).not.toContain('result:');
    expect(probe.requests).toHaveLength(1);
    await act(async () => screen.unmount());
  });

  it('keeps a missing saved report isolated from the other cards', () => {
    probe.runs.report = {
      answer: null,
      error: 'Saved report r-missing was not found.',
      permission: null,
      loading: false,
    };
    probe.runs.note = {
      answer: { id: 'note', view: { kind: 'text', text: 'Still readable' } },
      error: null,
      permission: null,
      loading: false,
    };
    const html = renderToStaticMarkup(
      <UnitViewCards
        view={{ id: 'fleet', name: 'Fleet', version: 1, cards: [reportCard(), noteCard()] }}
        unit={probe.unit!}
      />,
    );
    expect(html).toContain('Saved report r-missing was not found.');
    expect(html).toContain('Still readable');
    expect(html).toContain('Seven-day trips');
  });
});

describe('UnitScreen saved views', () => {
  beforeEach(() => {
    probe.runs = {};
    probe.pushed = [];
    probe.choices = [];
    probe.params = { id: 'u1', 'view-id': 'fleet' };
    probe.answer = {
      views: [
        { id: 'fleet', name: 'Fleet', version: 1, cards: [noteCard()] },
        { id: 'group', name: 'Region', shownOn: { groupId: 'g1' }, version: 1, cards: [] },
        { id: 'unit', name: 'Private', shownOn: { unitId: 'u1' }, version: 1, cards: [] },
      ],
      deleted: [],
    };
    probe.runs.note = {
      answer: { id: 'note', view: { kind: 'text', text: 'Fleet note' } },
      error: null,
      permission: null,
      loading: false,
    };
  });
  it('reads saved views and lists Standard before the server response order', () => {
    const html = renderToStaticMarkup(<UnitScreen />);
    expect(html).toContain('Standard');
    expect(html.indexOf('Standard')).toBeLessThan(html.indexOf('Fleet'));
    expect(probe.choices[0]?.options.map((one) => one.label)).toEqual([
      'Standard',
      'Fleet',
      'Region',
      'Private',
    ]);
    expect(html.indexOf('Fleet')).toBeLessThan(html.indexOf('Region'));
    expect(html.indexOf('Region')).toBeLessThan(html.indexOf('Private'));
    expect(html).toContain('Fleet note');
    expect(html).not.toContain('>Driving<');
    probe.choices[0]?.choose('fleet');
    expect(probe.pushed[0]).toEqual({
      pathname: '/unit/[id]',
      params: { id: 'u1', 'view-id': 'fleet' },
    });
  });
  it('renders a stored Standard once, ahead of the other applicable views', () => {
    probe.params = { id: 'u1' };
    probe.answer = {
      views: [
        { id: 'fleet', name: 'Fleet', version: 1, cards: [] },
        {
          id: 'standard',
          name: 'Weekend Summary',
          version: 2,
          cards: [noteCard()],
          shownOn: { unitId: 'u2' },
        },
      ],
      deleted: [],
    };
    const html = renderToStaticMarkup(<UnitScreen />);
    expect(probe.choices[0]?.options).toEqual([
      { value: 'standard', label: 'Weekend Summary' },
      { value: 'fleet', label: 'Fleet' },
    ]);
    expect(html).toContain('Fleet note');
    expect(html).not.toContain('>Driving<');
  });

  it('does not offer group views to another unit, or guess before membership loads', () => {
    probe.params = { id: 'u1', 'view-id': 'group' };
    probe.groups = [
      { id: 'g1', name: 'Elsewhere', createdAt: '2026-07-26T00:00:00Z', unitIds: ['u-other'] },
    ];
    probe.answer = {
      views: [{ id: 'group', name: 'Region', shownOn: { groupId: 'g1' }, version: 1, cards: [] }],
      deleted: [],
    };
    let html = renderToStaticMarkup(<UnitScreen />);
    expect(probe.choices[0]?.options.map((one) => one.value)).toEqual(['standard']);
    html = renderToStaticMarkup(<UnitScreen />);
    expect(html).toContain('not available for this unit');
    probe.groups = null;
    html = renderToStaticMarkup(<UnitScreen />);
    expect(html).toContain('Asking the install for this view');
    expect(html).not.toContain('>Driving<');
  });

  it('waits for saved views before opening a connected unit, without sending native reach', async () => {
    probe.params = { id: 'u1' };
    probe.answer = null;
    probe.unit = { ...probe.unit!, connected: true };
    let screen!: ReturnType<typeof create>;
    await act(async () => {
      screen = create(<UnitScreen />);
      await Promise.resolve();
    });
    expect(probe.reach).not.toHaveBeenCalled();
    probe.answer = {
      views: [{ id: 'standard', name: 'Weekend Summary', version: 1, cards: [noteCard()] }],
      deleted: [],
    };
    await act(async () => {
      screen.update(<UnitScreen />);
      await Promise.resolve();
    });
    expect(probe.reach).not.toHaveBeenCalled();
    expect(renderToStaticMarkup(<UnitScreen />)).not.toContain('>Driving<');
    await act(async () => screen.unmount());
  });

  it('runs this unit only through the real hook, and opens native information outside Standard', async () => {
    probe.realRuns = true;
    probe.params = { id: 'u1' };
    probe.unit = { ...probe.unit!, connected: true };
    probe.groups = [
      { id: 'g-own', name: 'Own', createdAt: '2026-07-26T00:00:00Z', unitIds: ['u1'] },
      { id: 'g-other', name: 'Other', createdAt: '2026-07-26T00:00:00Z', unitIds: ['u2'] },
    ];
    const card = reportCard();
    probe.answer = {
      views: [{ id: 'standard', name: 'Weekend Summary', version: 1, cards: [card, infoCard()] }],
      deleted: [],
    };
    await act(async () => {
      create(<UnitScreen />);
      await Promise.resolve();
    });
    expect(probe.requests).toEqual([
      {
        method: 'post',
        path: '/v1/dashboards/run',
        body: {
          definition: {
            cards: [card],
            parameters: { range: '7d', unitIds: ['u1'], groupIds: [] },
          },
          range: '7d',
          unitIds: ['u1'],
          groupIds: [],
        },
      },
    ]);
    await act(async () => probe.rowPress['Current information']?.());
    expect(probe.pushed).toEqual([{ pathname: '/unit/[id]', params: { id: 'u1', native: '1' } }]);
    probe.params = { id: 'u1', native: '1' };
    const html = renderToStaticMarkup(<UnitScreen />);
    expect(html).toContain('>Driving<');
    expect(html).not.toContain('Current information');
  });

  it('returns to native Standard when the stored Standard was removed, but not when deleted', () => {
    probe.params = { id: 'u1' };
    probe.answer = { views: [], deleted: [] };
    expect(renderToStaticMarkup(<UnitScreen />)).toContain('>Driving<');
    probe.answer!.deleted = [
      {
        id: 'standard',
        name: 'Deleted Standard',
        version: 2,
        cards: [],
        deletedAt: '2026-07-26T20:30:00.000Z',
        purgeAfter: '2026-08-25T20:30:00.000Z',
      },
    ];
    const html = renderToStaticMarkup(<UnitScreen />);
    expect(html).toContain('was deleted');
    expect(html).not.toContain('>Driving<');
  });

  it('overrides a requested saved view with native information, and keeps deleted Standard local', async () => {
    probe.params = { id: 'u1', 'view-id': 'gone', native: '1' };
    expect(renderToStaticMarkup(<UnitScreen />)).toContain('>Driving<');
    probe.answer = {
      views: [],
      deleted: [
        {
          id: 'standard',
          name: 'Deleted Standard',
          version: 2,
          cards: [],
          deletedAt: '2026-07-27T00:00:00Z',
          purgeAfter: '2026-08-26T00:00:00Z',
        },
      ],
    };
    probe.params = { id: 'u1' };
    expect(renderToStaticMarkup(<UnitScreen />)).toContain('This view was deleted');
    await act(async () => probe.rowPress['button:Back']?.());
    expect(probe.pushed).toEqual([{ pathname: '/unit/[id]', params: { id: 'u1', native: '1' } }]);
    await act(async () => probe.reach.mock.results[0]?.value);
    expect(probe.reach).not.toHaveBeenCalled();
  });

  it('does not open a deleted view, and says when it was deleted', () => {
    probe.params = { id: 'u1', 'view-id': 'gone' };
    probe.answer!.deleted = [
      {
        id: 'gone',
        name: 'Yesterday',
        version: 3,
        cards: [noteCard()],
        deletedAt: '2026-07-26T20:30:00.000Z',
        purgeAfter: '2026-08-25T20:30:00.000Z',
      },
    ];
    const html = renderToStaticMarkup(<UnitScreen />);
    expect(html).toContain('Yesterday');
    expect(html).toContain('Jul 26, 08:30 PM');
    expect(html).toContain('The console can restore it.');
    expect(html).not.toContain('>Driving<');
    expect(html).not.toContain('North gate');
  });
});
