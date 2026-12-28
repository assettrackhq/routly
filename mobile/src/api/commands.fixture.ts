// Command history fixtures: one command of every contract state on the populated unit and an
// install-side empty answer on the next unit. Properties include a name this app does not know.
import { LIMITS } from '../config/limits';
import type { FixtureRead } from './fixtures';
import type { UnitCommand, UnitCommands } from './schema';

const command = (
  fields: Pick<UnitCommand, 'id' | 'name' | 'state' | 'createdAt'> & Partial<UnitCommand>,
): UnitCommand => ({
  vehicleId: 'fixture-1',
  properties: {},
  attempts: 0,
  askedBy: null,
  template: null,
  group: null,
  removedBy: null,
  reply: null,
  error: null,
  expiresAt: null,
  sentAt: null,
  answeredAt: null,
  rttMs: null,
  ...fields,
});

export const COMMAND_FIXTURES: Record<UnitCommand['state'], UnitCommand> = {
  queued: command({
    id: 'command-queued',
    name: 'position.request',
    state: 'queued',
    askedBy: null,
    createdAt: '2026-12-25T05:55:00.000Z',
    expiresAt: '2026-12-25T06:05:00.000Z',
    group: { id: 'fixture-ug-vans', name: 'Vans' },
  }),
  sent: command({
    id: 'command-sent',
    name: 'device.message',
    state: 'sent',
    properties: { text: 'Return to depot', driverId: 'fixture-driver-1' },
    attempts: 1,
    askedBy: 'Dispatcher One',
    createdAt: '2026-12-25T05:55:30.000Z',
    sentAt: '2026-12-25T05:56:00.000Z',
    expiresAt: '2026-12-25T06:06:00.000Z',
  }),
  answered: command({
    id: 'command-answered',
    name: 'output.set',
    state: 'answered',
    properties: { index: 1, on: true },
    attempts: 1,
    askedBy: 'Owner One',
    createdAt: '2026-12-25T05:50:00.000Z',
    sentAt: '2026-12-25T05:50:05.000Z',
    answeredAt: '2026-12-25T05:50:06.450Z',
    rttMs: 1450,
    reply: 'ok',
    template: { id: 'fixture-template-1', name: 'Immobiliser off' },
  }),
  failed: command({
    id: 'command-failed',
    name: 'config.get',
    state: 'failed',
    properties: { keys: ['apn', 'server'] },
    attempts: 3,
    askedBy: 'Owner One',
    createdAt: '2026-12-25T05:40:00.000Z',
    sentAt: '2026-12-25T05:40:01.000Z',
    answeredAt: '2026-12-25T05:40:03.100Z',
    rttMs: 2100,
    error: 'device refused the request',
    expiresAt: '2026-12-25T05:50:00.000Z',
  }),
  expired: command({
    id: 'command-expired',
    name: 'reboot',
    state: 'expired',
    askedBy: 'Operator One',
    createdAt: '2026-12-25T05:30:00.000Z',
    error: 'expired before the device answered',
    expiresAt: '2026-12-25T05:35:00.000Z',
  }),
  cancelled: command({
    id: 'command-cancelled',
    name: 'custom',
    state: 'cancelled',
    properties: { text: 'AT+CSQ', vendorMode: 'raw', channels: [1, 2] },
    askedBy: 'Operator One',
    removedBy: 'Operator One',
    createdAt: '2026-12-25T05:20:00.000Z',
  }),
};

export const COMMANDS: UnitCommands = {
  commands: Object.values(COMMAND_FIXTURES),
  waiting: [COMMAND_FIXTURES.queued],
  waitingLimit: 10,
  total: Object.keys(COMMAND_FIXTURES).length,
  page: 1,
  pageSize: LIMITS.pageSize,
};

export const EMPTY_COMMANDS: UnitCommands = {
  commands: [],
  waiting: [],
  waitingLimit: 10,
  total: 0,
  page: 1,
  pageSize: LIMITS.pageSize,
};

const PAGE = [
  ['page', '1'],
  ['pageSize', String(LIMITS.pageSize)],
] as const;

export const commandReads: readonly FixtureRead[] = [
  {
    path: '/v1/vehicles/{vehicleId}/commands',
    params: { vehicleId: 'fixture-1' },
    query: PAGE,
    answer: COMMANDS,
  },
  {
    path: '/v1/vehicles/{vehicleId}/commands',
    params: { vehicleId: 'fixture-2' },
    query: PAGE,
    answer: EMPTY_COMMANDS,
  },
];
