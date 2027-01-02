// Saved dashboards and their runs for the features fixture. Only the exact paths and methods
// the dashboard screens use are answered; every other request falls through.
import type { FixtureReply, FixtureResponse } from '../fixtures';
import type {
  Dashboard,
  Dashboards,
  RanScreen,
  RanWidget,
  ReportResult,
  ResultColumn,
  UnitCard,
} from '../schema';
import { readBody, text } from './body';

const AT = '2027-01-02T08:00:00.000Z';
const NOTE = 'Park at the north gate while the yard is resurfaced.';

const card = (
  key: string,
  title: string,
  x: number,
  y: number,
  w: number,
  h: number,
  data: string,
  show: string,
  extra: Partial<UnitCard['config']> = {},
): UnitCard => ({ key, x, y, w, h, config: { data, show, fields: [], only: {}, title, ...extra } });

const cards: UnitCard[] = [
  card('distance-line', 'Distance by day', 0, 0, 12, 3, 'report', 'line', {
    fields: ['day', 'distance'],
    reportId: 'fixture-report-distance',
  }),
  card('active-units', 'Active units', 0, 3, 4, 2, 'report', 'number', { fields: ['units'] }),
  card('gate-note', 'Gate note', 4, 3, 8, 2, 'note', 'note', { text: NOTE }),
  card('failed-card', 'Private zone dwell', 0, 5, 6, 2, 'report', 'table', {
    fields: ['zone', 'hours'],
  }),
  card('trips-cut', 'Trips (shortened)', 6, 5, 6, 2, 'report', 'table', {
    fields: ['unit', 'trips'],
  }),
  card('fleet-map', 'Fleet map', 0, 7, 4, 3, 'units', 'map'),
  card('fleet-list', 'Unit list', 4, 7, 4, 3, 'units', 'list'),
  card('live-video', 'Live video', 8, 7, 4, 3, 'video', 'live'),
];

const fleet: Dashboard = {
  id: 'fleet-overview',
  name: 'Fleet overview',
  visibility: 'install',
  definition: { parameters: { range: '7d', groupBy: 'day' }, cards },
  version: 3,
  createdBy: 'fixture-author-1',
  createdByName: 'Ash Morgan',
  updatedAt: '2026-12-30T10:00:00.000Z',
  createdAt: '2026-12-01T08:00:00.000Z',
};

const weekly: Dashboard = {
  id: 'private-weekly',
  name: 'Weekly private check',
  visibility: 'private',
  definition: {
    parameters: { range: '7d' },
    cards: [
      card('weekly-total', 'Weekly total', 0, 0, 12, 2, 'report', 'number', { fields: ['units'] }),
    ],
  },
  version: 1,
  createdBy: 'fixture-user',
  createdByName: 'Evidence Reader',
  updatedAt: '2026-12-28T09:00:00.000Z',
  createdAt: '2026-12-28T09:00:00.000Z',
};

interface RunFacts {
  readonly from?: string;
  readonly to?: string;
  readonly compare: boolean;
  readonly scoped: boolean;
}

const count = (value: unknown): number => (Array.isArray(value) ? value.length : 0);
const parseBody = (init?: RequestInit): RunFacts => {
  const body = readBody(init) ?? {};
  return {
    from: text(body.from),
    to: text(body.to),
    compare: body.compare !== undefined,
    scoped: count(body.unitIds) + count(body.groupIds) > 0,
  };
};

const cutoff = Date.parse('2021-01-01T00:00:00.000Z');
const isEmptyPeriod = (body: RunFacts): boolean =>
  Boolean(body.from && body.to && Date.parse(body.from) < cutoff && Date.parse(body.to) < cutoff);

const result = (
  columns: ResultColumn[],
  rows: ReportResult['rows'],
  totals: ReportResult['totals'] = null,
): ReportResult => ({ columns, rows, totals, ranAt: AT, credits: [] });

const days = ['Dec 27', 'Dec 28', 'Dec 29', 'Dec 30', 'Dec 31'];

const fleetWidgets = (body: RunFacts): RanWidget[] => {
  const empty = isEmptyPeriod(body);
  const compare = body.compare;
  const lineColumns: ResultColumn[] = [
    { key: 'day', label: 'Day', shape: 'text' },
    { key: 'distance', label: 'Distance', shape: 'km', align: 'right' },
  ];
  if (compare) {
    lineColumns.push({ key: 'previous', label: 'Previous period', shape: 'km', align: 'right' });
  }
  const rows: ReportResult['rows'] = empty
    ? []
    : days.map((day, at) => ({
        day,
        distance: Math.round((42.5 + at * 6.3) * 10) / 10,
        ...(compare ? { previous: Math.round((38.2 + at * 5.1) * 10) / 10 } : {}),
      }));
  const total = (key: string) =>
    Math.round(rows.reduce((sum, row) => sum + Number(row[key]), 0) * 10) / 10;
  const totals = empty
    ? null
    : {
        day: 'Total',
        distance: total('distance'),
        ...(compare ? { previous: total('previous') } : {}),
      };
  const scoped = body.scoped;
  return [
    {
      id: 'distance-line',
      title: 'Distance by day',
      view: { kind: 'line' },
      answer: result(lineColumns, rows, totals),
    },
    {
      id: 'active-units',
      title: 'Active units',
      view: { kind: 'number' },
      answer: result(
        [{ key: 'units', label: 'Active units', shape: 'int', align: 'right' }],
        empty ? [] : [{ units: scoped ? 1 : 3 }],
      ),
    },
    { id: 'gate-note', title: 'Gate note', view: { kind: 'text', text: NOTE } },
    {
      id: 'failed-card',
      title: 'Private zone dwell',
      view: { kind: 'table' },
      error: 'This card is outside your units.',
    },
    {
      id: 'trips-cut',
      title: 'Trips (shortened)',
      view: { kind: 'table' },
      ...(empty ? {} : { rowsTotal: 12 }),
      answer: result(
        [
          { key: 'unit', label: 'Unit', shape: 'text' },
          { key: 'trips', label: 'Trips', shape: 'int', align: 'right' },
        ],
        empty
          ? []
          : [
              { unit: 'Evidence vehicle 1', trips: 4 },
              { unit: 'Evidence vehicle 2', trips: 3 },
            ],
      ),
    },
  ];
};

const weeklyWidgets = (body: RunFacts): RanWidget[] => [
  {
    id: 'weekly-total',
    title: 'Weekly total',
    view: { kind: 'number' },
    answer: result(
      [{ key: 'units', label: 'Units', shape: 'int', align: 'right' }],
      isEmptyPeriod(body) ? [] : [{ units: 3 }],
    ),
  },
];

const gone = { status: 404, answer: { error: 'This dashboard is no longer available.' } };
const refused = { status: 403, answer: { error: 'Your role does not allow this dashboard.' } };

const answerRun = (id: string, init?: RequestInit): FixtureResponse | null => {
  if (id === 'deleted-board') return gone;
  if (id === 'refused-board') return refused;
  const body = parseBody(init);
  if (id === fleet.id || id === weekly.id) {
    const board = id === fleet.id ? fleet : weekly;
    const widgets = id === fleet.id ? fleetWidgets(body) : weeklyWidgets(body);
    return { status: 200, answer: { name: board.name, widgets } satisfies RanScreen };
  }
  return null;
};

export const dashboardsReply: FixtureReply = (url, init) => {
  const method = init?.method?.toUpperCase() ?? 'GET';
  if (method === 'GET' && url.pathname === '/v1/dashboards') {
    return { status: 200, answer: { dashboards: [fleet, weekly] } satisfies Dashboards };
  }
  const prefix = '/v1/dashboards/';
  if (!url.pathname.startsWith(prefix)) return null;
  const rest = url.pathname.slice(prefix.length);
  const slash = rest.indexOf('/');
  const id = slash < 0 ? rest : rest.slice(0, slash);
  const tail = slash < 0 ? '' : rest.slice(slash + 1);
  if (method === 'GET' && tail === '') {
    if (id === 'deleted-board') return gone;
    if (id === 'refused-board') return refused;
    if (id === fleet.id) return { status: 200, answer: fleet };
    if (id === weekly.id) return { status: 200, answer: weekly };
    return null;
  }
  if (method === 'POST' && tail === 'run') return answerRun(id, init);
  return null;
};
