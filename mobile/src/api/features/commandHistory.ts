// Command history states for the features fixture, plus the day strip the raw-message export
// screen reads. Other paths and methods return null so the navigation fixture still answers.
import { COMMAND_FIXTURES, COMMANDS, EMPTY_COMMANDS } from '../commands.fixture';
import type { FixtureReply, FixtureResponse } from '../fixtures';
import type { DayCounts, SensorSeries, UnitCommand, UnitCommands } from '../schema';
import { TELEMETRY_DAYS, TELEMETRY_SERIES, TELEMETRY_WINDOW } from '../telemetry.fixture';

const STATES: readonly UnitCommand['state'][] = [
  'queued',
  'sent',
  'answered',
  'failed',
  'expired',
  'cancelled',
];

const SINGLE_UNITS: Readonly<Record<string, UnitCommand['state']>> = {
  'fixture-command-queued': 'queued',
  'fixture-command-sent': 'sent',
  'fixture-command-answered': 'answered',
  'fixture-command-failed': 'failed',
  'fixture-command-expired': 'expired',
  'fixture-command-cancelled': 'cancelled',
};

const PAGED_TOTAL = 30;
const pagedCommands: UnitCommand[] = [];
for (let at = 0; at < PAGED_TOTAL; at += 1) {
  const state = STATES[at % STATES.length] ?? 'queued';
  pagedCommands.push({
    ...COMMAND_FIXTURES[state],
    id: `fixture-paged-${at}`,
    vehicleId: 'fixture-paged',
  });
}

const parsePage = (url: URL): { page: number; pageSize: number } => {
  const page = Number(url.searchParams.get('page') ?? '1');
  const pageSize = Number(url.searchParams.get('pageSize') ?? String(COMMANDS.pageSize));
  return {
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    pageSize: Number.isInteger(pageSize) && pageSize >= 1 ? pageSize : COMMANDS.pageSize,
  };
};

const pageOf = (all: UnitCommand[], page: number, pageSize: number): UnitCommands => {
  const start = (page - 1) * pageSize;
  return {
    commands: all.slice(start, start + pageSize),
    waiting: all.filter((command) => command.state === 'queued'),
    waitingLimit: 10,
    total: all.length,
    page,
    pageSize,
  };
};

const commandsReply = (unit: string, url: URL): FixtureResponse | null => {
  if (unit === 'fixture-3') {
    return { status: 404, answer: { error: 'This unit is no longer on the install.' } };
  }
  if (unit === 'fixture-offline') throw new Error('The install is offline.');
  if (unit === 'fixture-2') return { status: 200, answer: EMPTY_COMMANDS };
  const { page, pageSize } = parsePage(url);
  if (unit === 'fixture-1') {
    return { status: 200, answer: pageOf(COMMANDS.commands, page, pageSize) };
  }
  if (unit === 'fixture-paged') {
    if (page > 1) return { status: 500, answer: { error: 'Fixture page read failed.' } };
    return { status: 200, answer: pageOf(pagedCommands, page, pageSize) };
  }
  const state = SINGLE_UNITS[unit];
  if (state === undefined) return null;
  const command = { ...COMMAND_FIXTURES[state], vehicleId: unit };
  return { status: 200, answer: pageOf([command], page, pageSize) };
};

export const commandHistoryReply: FixtureReply = (url, init) => {
  const method = init?.method?.toUpperCase() ?? 'GET';
  if (method !== 'GET') return null;
  if (url.pathname === '/v1/vehicles/fixture-1/days') {
    return { status: 200, answer: TELEMETRY_DAYS satisfies DayCounts };
  }
  if (
    url.pathname === '/v1/vehicles/fixture-1/sensors/series' &&
    url.searchParams.get('from') === TELEMETRY_WINDOW.from &&
    url.searchParams.get('to') === TELEMETRY_WINDOW.to &&
    url.searchParams.get('every') === '1'
  ) {
    return { status: 200, answer: TELEMETRY_SERIES satisfies SensorSeries };
  }
  const prefix = '/v1/vehicles/';
  if (!url.pathname.startsWith(prefix)) return null;
  const rest = url.pathname.slice(prefix.length);
  const slash = rest.indexOf('/');
  if (slash < 0) return null;
  if (rest.slice(slash + 1) !== 'commands') return null;
  const unit = rest.slice(0, slash);
  return commandsReply(unit, url);
};
