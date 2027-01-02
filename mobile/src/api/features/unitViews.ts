import type { FixtureReply, FixtureResponse } from '../fixtures';
import type {
  RanScreen,
  RanWidget,
  ReportResult,
  ResultColumn,
  Sensors,
  Unit,
  UnitCard,
  UnitView,
  UnitViews,
} from '../schema';
import { fixtureUnit } from '../unit.fixture';
import { isRecord, readBody } from './body';

const AT = '2026-12-25T06:00:00.000Z';
const size = { w: 4, h: 3 };

const reportCard = (key: string, title: string): UnitCard => ({
  key,
  ...size,
  config: {
    show: 'line',
    data: 'report',
    fields: ['distance'],
    only: {},
    title,
    widget: {
      id: key,
      title,
      layout: { x: 0, y: 0, w: 4, h: 3 },
      view: { kind: 'line' },
      query: { source: 'trips', columns: ['distance'], window: { from: '', to: '' } },
    },
  },
});

const noteCard = (key: string, title: string, text: string): UnitCard => ({
  key,
  ...size,
  config: { show: 'note', data: 'note', fields: [], only: {}, title, text },
});

const mapCard: UnitCard = {
  key: 'location',
  ...size,
  config: { show: 'map', data: 'info', fields: ['position'], only: {}, title: 'Location' },
};

const liveCard: UnitCard = {
  key: 'live',
  ...size,
  config: { show: 'live', data: 'video', fields: [], only: {}, title: 'Live cameras' },
};

const infoCard: UnitCard = {
  key: 'information',
  ...size,
  config: { show: 'list', data: 'info', fields: ['status'], only: {} },
};

const unsupportedCard: UnitCard = {
  key: 'stream',
  ...size,
  config: {
    show: 'video',
    data: 'stream',
    fields: [],
    only: {},
    title: 'Control-room stream',
  },
};

const standard: UnitView = {
  id: 'standard',
  name: 'Standard',
  version: 4,
  cards: [
    reportCard('seven-day-trips', 'Seven-day trips'),
    noteCard('gate-note', 'Gate note', 'Park at the north gate.'),
    mapCard,
    liveCard,
    infoCard,
  ],
};

const views: UnitView[] = [
  {
    id: 'group-vans',
    name: 'Vans',
    shownOn: { groupId: 'fixture-ug-vans' },
    version: 2,
    cards: [
      reportCard('old-report', 'Old saved report'),
      noteCard('still-runs', 'Other card', 'The other card still runs.'),
    ],
  },
  {
    id: 'unit-one',
    name: 'Gate check',
    shownOn: { unitId: 'fixture-1' },
    version: 1,
    cards: [unsupportedCard],
  },
  standard,
  {
    id: 'empty-page',
    name: 'Empty page',
    shownOn: { unitId: 'fixture-2' },
    version: 1,
    cards: [],
  },
  {
    id: 'group-gone',
    name: 'Retired group page',
    shownOn: { groupId: 'fixture-ug-retired' },
    version: 1,
    cards: [noteCard('retired-note', 'Retired note', 'Not offered to any unit.')],
  },
];

const deleted: UnitViews['deleted'] = [
  {
    id: 'gone',
    name: 'Night yard',
    cards: [noteCard('gone-note', 'Night note', 'This page was deleted.')],
    version: 3,
    deletedAt: '2026-12-20T09:30:00.000Z',
    purgeAfter: '2027-01-19T09:30:00.000Z',
  },
];

const columns: ResultColumn[] = [
  { key: 'day', label: 'Day', shape: 'text' },
  { key: 'distance', label: 'Distance', shape: 'km', align: 'right' },
];
const days = ['Dec 19', 'Dec 20', 'Dec 21', 'Dec 22'];
const rows = days.map((day, at) => ({ day, distance: 24.6 + at * 3.2 }));
const total = rows.reduce((sum, row) => sum + row.distance, 0);
const report: ReportResult = {
  columns,
  rows,
  totals: { day: 'Total', distance: Math.round(total * 10) / 10 },
  ranAt: AT,
  credits: [],
};

// The fixture trusts the screen's own card shape once key and config are present.
const isCard = (value: unknown): value is UnitCard =>
  isRecord(value) && typeof value.key === 'string' && isRecord(value.config);

const widgetFor = (card: UnitCard): RanWidget => {
  if (card.key === 'old-report') {
    return {
      id: card.key,
      title: 'Old saved report',
      view: { kind: 'table' },
      error: 'This saved report was deleted. Restore it in the console.',
    };
  }
  if (card.key === 'seven-day-trips') {
    return {
      id: card.key,
      title: 'Seven-day trips',
      view: { kind: 'line' },
      answer: report,
      rowsTotal: rows.length,
    };
  }
  if (card.config.data === 'note' || card.config.show === 'note') {
    return { id: card.key, view: { kind: 'text', text: card.config.text ?? '' } };
  }
  return {
    id: card.key,
    view: { kind: 'table' },
    error: 'The install returned no answer for this card.',
  };
};

const runScreen = (init?: RequestInit): FixtureResponse => {
  const definition = readBody(init)?.definition;
  const cards: unknown[] =
    isRecord(definition) && Array.isArray(definition.cards) ? definition.cards : [];
  const widgets = cards.filter(isCard).map(widgetFor);
  return { status: 200, answer: { widgets } satisfies RanScreen };
};

export const unitViewsReply: FixtureReply = (url, init) => {
  const method = init?.method?.toUpperCase() ?? 'GET';
  if (method === 'GET' && url.pathname === '/v1/unit-views') {
    return { status: 200, answer: { views, deleted } satisfies UnitViews };
  }
  if (method === 'POST' && url.pathname === '/v1/dashboards/run') return runScreen(init);
  if (method !== 'GET' || !url.pathname.startsWith('/v1/vehicles/')) return null;
  const rest = url.pathname.slice('/v1/vehicles/'.length);
  const slash = rest.indexOf('/');
  const id = slash < 0 ? rest : rest.slice(0, slash);
  if (!/^fixture-[123]$/.test(id)) return null;
  if (slash < 0) {
    return { status: 200, answer: fixtureUnit(Number(id.slice(-1))) satisfies Unit };
  }
  if (rest.slice(slash + 1) === 'sensors') {
    return { status: 200, answer: { sensors: [] } satisfies Sensors };
  }
  return null;
};
