import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Unit, UnitViews } from '@/api/schema';
import { fixtureUnit } from '@/api/unit.fixture';
import UnitScreen from '../../app/(app)/(fleet)/unit/[id]/index';
import { infoCard, mapCard, noteCard, reportCard, unsupportedCard, videoCard } from './fixtures';
import { UnitViewCards } from './UnitViewCards';

const probe = vi.hoisted(() => ({
  params: { id: 'u1', 'view-id': 'fleet' } as Record<string, string>,
  unit: null as Unit | null,
  answer: { views: [], deleted: [] } as UnitViews,
  runs: {} as Record<
    string,
    { answer: unknown; error: string | null; permission: string | null; loading: boolean }
  >,
  pushed: [] as unknown[],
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
    replace: vi.fn(),
    back: vi.fn(),
  }),
  useCanGoBack: () => false,
  router: { back: vi.fn(), replace: vi.fn() },
}));
vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  StyleSheet: { hairlineWidth: 1 },
}));
vi.mock('@/ui', () => {
  const Box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Busy: ({ label }: { label: string }) => <span>{label}</span>,
    Button: ({ label }: { label: string }) => <button type="button">{label}</button>,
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
    ListRow: ({ title, subtitle, value }: { title: string; subtitle?: string; value?: string }) => (
      <div>
        {title}
        {subtitle}
        {value}
      </div>
    ),
  };
});
vi.mock('@/api/session', () => ({
  useSession: () => ({
    measurement: { speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' },
    readerTimezone: 'UTC',
  }),
}));
vi.mock('@/api/hooks', () => ({
  usePoll: (path: string) =>
    path === '/v1/unit-views'
      ? { data: probe.answer, error: null, cause: null, loading: false, pending: false }
      : path === '/v1/unit-groups'
        ? { data: { groups: [{ id: 'g1', name: 'Region' }] }, error: null }
        : path === '/v1/vehicles/{id}'
          ? { data: probe.unit, error: null, cause: null, loading: false, pending: false }
          : { data: { sensors: [] }, error: null, pending: false },
  useSend: () => ({ send: vi.fn() }),
}));
vi.mock('@/flows/go', () => ({ go: (href: unknown) => () => probe.pushed.push(href) }));
vi.mock('@/media', () => ({
  LiveView: ({ stream }: { stream: { vehicleId: string } }) =>
    createElement('span', {}, `live:${stream.vehicleId}`),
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
vi.mock('./useUnitViewRun', () => ({
  useUnitViewRun: (card: { key: string }) =>
    probe.runs[card.key] ?? {
      answer: null,
      error: null,
      permission: null,
      loading: false,
      reload: vi.fn(),
    },
}));

beforeEach(() => {
  probe.unit = {
    ...fixtureUnit(1),
    id: 'u1',
    name: 'Unit one',
    channels: [{ name: 'Road', on: true }],
  };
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
    expect(html.indexOf('Seven-day trips')).toBeLessThan(html.indexOf('Location'));
    expect(html.indexOf('Location')).toBeLessThan(html.indexOf('Live cameras'));
    expect(html.indexOf('Live cameras')).toBeLessThan(html.indexOf('North gate'));
    expect(html).toContain('result:table:[{&quot;distance&quot;:42}]');
    expect(html).toContain('map:u1');
    expect(html).toContain('live:u1');
    expect(html).toContain('Unit information');
    expect(html).toContain('Control-room stream');
    expect(html).toContain('available in the console');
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
  it('does not open a deleted view, and says when it was deleted', () => {
    probe.params = { id: 'u1', 'view-id': 'gone' };
    probe.answer.deleted = [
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
