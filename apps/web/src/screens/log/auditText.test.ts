import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { AuditEntry } from '@/api';
import { auditColumns } from './auditColumns';
import { COMMANDS, commandOf, commandsOnly, openUnits, tally } from './auditCommands';
import { exportAudit } from './auditExport';
import { type Names, placeHref, placeLabel, templateHref } from './auditPlaces';
import {
  actionLabel,
  actionTone,
  detailOf,
  entryLabel,
  KNOWN_ACTIONS,
  parseDetail,
  targetHref,
  targetLabel,
} from './auditText';

const get = vi.fn();
const save = vi.fn();
vi.mock('@/api', () => ({
  api: { get: (path: string) => get(path) },
  say: () => undefined,
  sayWhile: (_: string, run: (step: () => void) => unknown) => run(() => undefined),
}));
vi.mock('@/lib/csv', () => ({ toCsv: (lines: unknown[]) => lines, save: (l: unknown) => save(l) }));

const row = (action: string, target: string, detail: object = {}): AuditEntry => ({
  id: action,
  at: '2026-03-04 08:14:00',
  actor: 'Ann',
  actorKind: 'person',
  action,
  target,
  detail: JSON.stringify(detail),
});

const names: Names = {
  units: new Map([['u1', 'Truck 7']]),
  groups: new Map([['g1', 'North depot']]),
  people: new Map(),
};
const units = new Map([['u1', 'u1']]);

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return sources(join(dir, e.name));
    return /(?<!\.test)\.ts$/.test(e.name) ? [readFileSync(join(dir, e.name), 'utf8')] : [];
  });

it('has words for every action the server writes to the audit', () => {
  const written = sources(join(__dirname, '../../../../server/src'))
    .join('\n')
    .matchAll(/(?:audited\(\s*\w+,\s*|action:\s*)'([a-z-]+(?:\.[a-z]+)+)'/g);
  // Permission names share the `action:` key with audit rows; these are never written.
  const permission = /\.(read|run|write|hold|record|control)$/;
  const known = new Set(KNOWN_ACTIONS.map((a) => a.value));
  const missing = [...written]
    .map((found) => found[1] ?? '')
    .filter((action) => !permission.test(action) && !known.has(action));
  expect([...new Set(missing)]).toEqual([]);
});

it('lists a person assistant fleet read as an auditable action', () => {
  expect(KNOWN_ACTIONS).toContainEqual({
    value: 'assistant.read',
    label: 'Assistant fleet read',
  });
});

it('names a command row by its unit, not by the command', () => {
  expect(targetLabel(row('time.alert.dispatch', 'occ', {}), names)).toBe('Clock alerts occ');
});

it('links each row to the page its target lives on', () => {
  const href = (action: string, target: string, detail?: object) =>
    targetHref(row(action, target, detail), units, names);
  expect(href('media.event', 'e1')).toBe('/events/e1');
  expect(href('report.save', 'd1', { dashboard: 'added' })).toBe('/dashboards/d1');
  expect(href('report.save', 'r1', { name: 'Idle' })).toBe('/reports/r1');
  expect(href('report.save', 'r1', { report: 'deleted' })).toBeNull();
  expect(href('agent.list_unit_events', 'u1')).toBe('/units/u1');
  expect(href('driver-groups.restore', 'dg1')).toBe('/objects/drivers/groups?group=dg1');
});

it('keeps paging an export when the server caps the page below what was asked', async () => {
  const entry = row('keys.mint', 'k1');
  get.mockImplementation(async () => ({ entries: [entry, entry], total: 4, pageSize: 2 }));
  await exportAudit(new URLSearchParams(), names);
  expect(save.mock.calls[0]?.[0]).toHaveLength(5);
});

it('names driver-group audit actions and targets', () => {
  expect(actionLabel('driver-groups.create')).toBe('Driver group created');
  expect(actionLabel('driver-groups.update')).toBe('Driver group changed');
  expect(actionLabel('driver-groups.delete')).toBe('Driver group deleted');
  expect(actionLabel('driver-groups.restore')).toBe('Driver group restored');
  expect(targetLabel(row('driver-groups.update', 'abcdefg'), names)).toBe('Driver groups abcdefg');
  expect(targetLabel(row('driver-groups.update', 'abcdefghi'), names)).toBe(
    'Driver groups abcdef…',
  );
});

it('names direct and group display-text audits and links their targets', () => {
  expect(actionLabel('drivers.message')).toBe('Driver display text requested');
  expect(actionLabel('driver-groups.message')).toBe('Driver group display text requested');
  expect(targetLabel(row('drivers.message', 'driver1'), names)).toBe('Driver driver1');
  expect(targetLabel(row('driver-groups.message', 'group1'), names)).toBe('Driver groups group1');
  expect(targetHref(row('drivers.message', 'driver1'), units, names)).toBe('/objects/drivers');
  expect(targetHref(row('driver-groups.message', 'group1'), units, names)).toBe(
    '/objects/drivers/groups?group=group1',
  );
});

it('has words for clock configurations, snapshots, retries and outcomes', () => {
  expect(actionLabel('time.alert.create')).toBe('Clock alert created');
  expect(actionLabel('time.alert.replace')).toBe('Clock alert changed');
  expect(actionLabel('time.alert.retry')).toBe('Clock delivery retried');
  expect(actionLabel('time.alert.dispatch')).toBe('Clock delivery recorded');
});

it('has words for saved-report schedule executions', () => {
  expect(actionLabel('report.schedule.retry')).toBe('Report delivery retried');
  expect(actionLabel('report.schedule.run')).toBe('Report delivery recorded');
  expect(actionLabel('report.schedule.zone')).toBe('Report schedule wall clock rebased');
});

it('has words for a passkey added and removed', () => {
  expect(actionLabel('users.passkey.add')).toBe('Passkey added');
  expect(actionLabel('users.passkey.remove')).toBe('Passkey removed');
});

it('has words for sign-in, sign-out, preference changes and email change requests', () => {
  expect(actionLabel('auth.sign-in')).toBe('Signed in');
  expect(actionLabel('auth.sign-out')).toBe('Signed out');
  expect(actionLabel('users.appearance')).toBe('Appearance changed');
  expect(actionLabel('users.measurement')).toBe('Measurement changed');
  expect(actionLabel('users.notifying')).toBe('Notifications changed');
  expect(actionLabel('users.email.request')).toBe('Sign-in email change requested');
});

const target = (unitId: string, state: string | null, over: object = {}) => ({
  unitId,
  unitName: `Van ${unitId}`,
  state,
  error: null,
  refusal: null,
  ...over,
});
const restart = { id: 't1', name: 'Restart' };
const groupRun = row('commands.template.run', 'run1', {
  templateId: 't1',
  templateName: 'Restart',
  command: 'reboot',
  target: { groupId: 'g1' },
  sent: {
    template: restart,
    targets: [
      target('u1', 'answered'),
      target('u2', 'failed', { error: 'No answer after 3 tries' }),
      target('u3', null, { refusal: 'Van u3 is model X, not Y. No command was sent.' }),
    ],
  },
});

it('offers every command as one filter, called Commands, before the single actions', () => {
  expect(KNOWN_ACTIONS[0]).toEqual({ value: COMMANDS, label: 'Commands' });
  const labels = KNOWN_ACTIONS.map((one) => one.label);
  for (const label of [
    'Command sent',
    'Command sent from a template',
    'Command removed from the queue',
    'Command removed, queue full',
    'Command template created, changed or deleted',
  ])
    expect(labels).toContain(label);
  expect(commandsOnly(COMMANDS)).toBe(true);
  expect(commandsOnly('unit.command.cancel')).toBe(true);
  expect(commandsOnly('unit.command,media.delete')).toBe(false);
  expect(commandsOnly(null)).toBe(false);
});

it('tells what was done to a command or a template in words', () => {
  expect(entryLabel(row('unit.command', 'u1'))).toBe('Command sent');
  expect(entryLabel(row('unit.command.cancel', 'u1'))).toBe('Command removed from the queue');
  expect(entryLabel(row('unit.command.dropped', 'u1'))).toBe('Command removed, queue full');
  expect(entryLabel(groupRun)).toBe('Command sent to a group');
  const write = (template: string) =>
    entryLabel(row('commands.template.write', 't1', { template }));
  expect(['created', 'updated', 'deleted'].map(write)).toEqual([
    'Command template created',
    'Command template changed',
    'Command template deleted',
  ]);
});

it('links a command to its unit, its group and its template, and nothing that is gone', () => {
  const run = (to: object, template: object | null = restart) =>
    row('commands.template.run', 'run', { target: to, sent: { template, targets: [] } });
  expect(placeLabel(run({ unitId: 'u1' }), names)).toBe('Truck 7');
  expect(placeHref(run({ unitId: 'u1' }), names)).toBe('/units/u1?tab=commands');
  expect(placeHref(row('unit.command.dropped', 'u1'), names)).toBe('/units/u1?tab=commands');
  expect(placeHref(run({ unitId: 'gone' }), names)).toBeNull();
  expect(placeLabel(groupRun, names)).toBe('North depot');
  expect(placeHref(groupRun, names)).toBe('/objects/units?group=g1');
  expect(placeHref(run({ groupId: 'gone' }), names)).toBeNull();
  expect(templateHref(groupRun)).toBe('/settings/templates/commands/t1');
  expect(templateHref(run({ unitId: 'u1' }, { id: null, name: 'Old' }))).toBeNull();
  const written = row('commands.template.write', 't1', {
    template: 'updated',
    name: 'Restart',
    sent: { template: restart, targets: [] },
  });
  expect(placeLabel(written, names)).toBeNull();
  expect(targetLabel(written, names)).toBe('Restart');
  expect(targetHref(written, units, names)).toBe('/settings/templates/commands/t1');
});

it('opens a group send onto its units, each with its status or why it was left out', () => {
  expect(openUnits([groupRun], new Set())).toEqual([groupRun]);
  const [, first, second, third] = openUnits([groupRun], new Set([groupRun.id]));
  expect(placeLabel(first!, names)).toBe('Truck 7');
  expect(detailOf(second!)).toContainEqual(['Reason', 'No answer after 3 tries']);
  expect(placeLabel(second!, names)).toBe('Van u2');
  expect(entryLabel(third!)).toBe('Unit left out');
  expect(detailOf(third!)).toContainEqual(['Status', 'Refused']);
});

it('puts a command into words, never JSON or a text to a driver', () => {
  expect(detailOf(groupRun)).toEqual([
    ['Template', 'Restart'],
    ['Command', 'Reboot'],
    ['Status', 'Failed 1, Delivered 1, Refused 1'],
  ]);
  const text = row('unit.command', 'u1', {
    name: 'device.message',
    properties: { text: 'Private words' },
  });
  expect(detailOf(text)).toEqual([['Command', 'Driver display text']]);
  expect(detailOf(row('unit.command.cancel', 'u1', { name: 'output.set' }))).toEqual([
    ['Command', 'Switch output'],
  ]);
  // As runs were written while a template had one model, and answered before their status was read.
  const old = row('commands.template.run', 'run', {
    templateName: 'Restart',
    command: 'config.get',
    properties: { keys: ['2001'] },
    profile: 'FMB920',
    target: { unitId: 'u1' },
    targets: [{ unitId: 'u1', state: 'queued' }],
  });
  expect(detailOf(old).map(([, value]) => value)).toEqual([
    'Restart',
    'Read settings: 2001',
    'FMB920',
  ]);
});

it('counts a text to drivers by the status of each delivery', () => {
  const sent = row('driver-groups.message', 'dg1', {
    selected: [{ driverId: 'd1', vehicleId: 'u1' }],
    results: [
      {
        driverId: 'd1',
        outcome: 'accepted',
        error: null,
        delivery: {
          commandId: 'c1',
          state: 'answered',
          evidence: 'terminal_response',
          driverAction: 'not_reported',
        },
      },
    ],
  });
  expect(detailOf(sent)).toEqual([['Status', 'Delivered']]);
  expect(placeHref(sent, names)).toBe('/objects/drivers/groups?group=dg1');
  expect(tally([])).toEqual([]);
});

it('exports the words of the page', async () => {
  save.mockClear();
  get.mockImplementation(async () => ({ entries: [groupRun], total: 1, pageSize: 200 }));
  await exportAudit(new URLSearchParams(), names);
  expect(save.mock.calls[0]?.[0][1].slice(3)).toEqual([
    'Command sent to a group',
    'North depot',
    'Template: Restart; Command: Reboot; Status: Failed 1, Delivered 1, Refused 1; Van u1: Delivered; Van u2: Failed, No answer after 3 tries; Van u3: Refused, Van u3 is model X, not Y. No command was sent.',
  ]);
});

it('names each failed and refused unit with its reason in the export of a group send', async () => {
  save.mockClear();
  const send = row('commands.template.run', 'run2', {
    templateId: 't1',
    templateName: 'Restart',
    command: 'reboot',
    target: { groupId: 'g1' },
    sent: {
      template: restart,
      targets: [
        target('u2', 'failed', { unitName: 'Van 12', error: 'No answer after 3 tries' }),
        target('u4', null, { unitName: 'Van 43', refusal: 'Van 43 is model JC450' }),
      ],
    },
  });
  get.mockImplementation(async () => ({ entries: [send], total: 1, pageSize: 200 }));
  await exportAudit(new URLSearchParams(), names);
  const details = save.mock.calls[0]?.[0][1][5] as string;
  expect(details).toContain('Van 12: Failed, No answer after 3 tries');
  expect(details).toContain('Van 43: Refused, Van 43 is model JC450');
});

const deliveryGroup = row('driver-groups.message', 'dg1', {
  selected: [
    { driverId: 'd1', vehicleId: 'u1' },
    { driverId: 'd2', vehicleId: 'u2' },
  ],
  text: 'Private words',
  results: [
    {
      driverId: 'd1',
      outcome: 'accepted',
      error: null,
      delivery: {
        commandId: 'c1',
        state: 'answered',
        evidence: 'terminal_response',
        driverAction: 'not_reported',
      },
    },
    {
      driverId: 'd2',
      outcome: 'send_failed',
      error: 'No driver card',
      delivery: {
        commandId: 'c2',
        state: 'failed',
        evidence: 'terminal_response',
        driverAction: 'not_reported',
      },
    },
  ],
});

it('exports each driver delivery and its error, never the message text', async () => {
  save.mockClear();
  get.mockImplementation(async () => ({ entries: [deliveryGroup], total: 1, pageSize: 200 }));
  await exportAudit(new URLSearchParams(), names);
  const line = save.mock.calls[0]?.[0][1].join(' | ') as string;
  expect(line).toContain('d2: Failed, No driver card');
  expect(line).not.toContain('Private words');
});

it('shows which driver delivery failed on a command-only audit page', () => {
  const action = auditColumns({
    names,
    unitIds: units,
    open: new Set(),
    onActor: () => undefined,
    commands: true,
  }).find((column) => column.key === 'action');
  const html = renderToStaticMarkup(createElement('div', null, action?.cell(deliveryGroup)));
  expect(html).toContain('No driver card');
});

it('names the only unit of a group send in the export, but not a single unit send', async () => {
  save.mockClear();
  const group = row('commands.template.run', 'run3', {
    templateId: 't1',
    templateName: 'Restart',
    command: 'reboot',
    target: { groupId: 'g1' },
    sent: { template: restart, targets: [target('u1', 'answered')] },
  });
  get.mockImplementation(async () => ({ entries: [group], total: 1, pageSize: 200 }));
  await exportAudit(new URLSearchParams(), names);
  expect(save.mock.calls[0]?.[0][1][5]).toContain('Van u1: Delivered');
  const single = row('commands.template.run', 'run4', {
    templateId: 't1',
    templateName: 'Restart',
    command: 'reboot',
    target: { unitId: 'u1' },
    sent: { template: restart, targets: [target('u1', 'answered')] },
  });
  get.mockImplementation(async () => ({ entries: [single], total: 1, pageSize: 200 }));
  await exportAudit(new URLSearchParams(), names);
  expect(save.mock.calls[1]?.[0][1][5]).not.toContain('Van u1:');
});

const leftOutGroup = row('driver-groups.message', 'dg1', {
  selected: [{ driverId: 'd1', vehicleId: 'u1' }],
  text: 'Private words',
  results: [
    {
      driverId: 'd1',
      outcome: 'accepted',
      error: null,
      delivery: {
        commandId: 'c1',
        state: 'answered',
        evidence: 'terminal_response',
        driverAction: 'not_reported',
      },
    },
    { driverId: 'd2', outcome: 'no_assignment', error: null, delivery: null },
    { driverId: 'd3', outcome: 'unsupported', error: null, delivery: null },
    { driverId: 'd4', outcome: 'send_failed', error: null, delivery: null },
  ],
});

it('shows each driver left out of a group text and why, on the page and in the export', async () => {
  const action = auditColumns({
    names,
    unitIds: units,
    open: new Set(),
    onActor: () => undefined,
    commands: true,
  }).find((column) => column.key === 'action');
  const html = renderToStaticMarkup(createElement('div', null, action?.cell(leftOutGroup)));
  for (const text of [
    '<code>d2</code>',
    'No assigned unit',
    '<code>d3</code>',
    'Unit does not support it',
    '<code>d4</code>',
    'Failed',
  ])
    expect(html).toContain(text);
  expect(html).not.toContain('Private words');
  save.mockClear();
  get.mockImplementation(async () => ({ entries: [leftOutGroup], total: 1, pageSize: 200 }));
  await exportAudit(new URLSearchParams(), names);
  const line = save.mock.calls[0]?.[0][1].join(' | ') as string;
  expect(line).toContain('d2: No assigned unit');
  expect(line).toContain('d3: Unit does not support it');
  expect(line).toContain('d4: Failed');
  expect(line).not.toContain('Private words');
});

const countedDrivers = row('driver-groups.message', 'dg1', {
  selected: [
    { driverId: 'd1', vehicleId: 'u1' },
    { driverId: 'd2', vehicleId: 'u2' },
    { driverId: 'd3', vehicleId: 'u3' },
  ],
  results: [
    {
      driverId: 'd1',
      outcome: 'accepted',
      error: null,
      delivery: {
        commandId: 'c1',
        state: 'answered',
        evidence: 'terminal_response',
        driverAction: 'not_reported',
      },
    },
    { driverId: 'd2', outcome: 'send_failed', error: null, delivery: null },
    { driverId: 'd3', outcome: 'no_assignment', error: null, delivery: null },
  ],
});

it('counts a failed and a refused driver beside a delivered one on the page and in the export', async () => {
  const status = auditColumns({
    names,
    unitIds: units,
    open: new Set(),
    onActor: () => undefined,
    commands: true,
  }).find((column) => column.key === 'status');
  const html = renderToStaticMarkup(createElement('div', null, status?.cell(countedDrivers)));
  expect(html).toMatch(/Failed<\/span>1/);
  expect(html).toMatch(/Delivered<\/span>1/);
  expect(html).toMatch(/Refused<\/span>1/);
  save.mockClear();
  get.mockImplementation(async () => ({ entries: [countedDrivers], total: 1, pageSize: 200 }));
  await exportAudit(new URLSearchParams(), names);
  const details = save.mock.calls[0]?.[0][1][5] as string;
  expect(details).toContain('Status: Failed 1, Delivered 1, Refused 1');
});

it('marks a send_failed driver with the danger badge in the opened row', () => {
  const action = auditColumns({
    names,
    unitIds: units,
    open: new Set(),
    onActor: () => undefined,
    commands: true,
  }).find((column) => column.key === 'action');
  const html = renderToStaticMarkup(createElement('div', null, action?.cell(countedDrivers)));
  expect(html).toMatch(/<code>d2<\/code>[\s\S]*?bg-danger\/12[^>]*>Failed<\/span>/);
});

it('shows no error on the page for a dropped command, which says why it was dropped', () => {
  const dropped = row('unit.command.dropped', 'u1', {
    command: 'reboot',
    sent: {
      template: null,
      targets: [target('u1', 'failed', { error: 'No answer after 3 tries' })],
    },
  });
  expect(detailOf(dropped)).not.toContainEqual(['Reason', 'No answer after 3 tries']);
  const status = auditColumns({
    names,
    unitIds: units,
    open: new Set(),
    onActor: () => undefined,
    commands: true,
  }).find((column) => column.key === 'status');
  const html = renderToStaticMarkup(createElement('div', null, status?.cell(dropped)));
  expect(html).not.toContain('No answer after 3 tries');
});

it('names a connection by the app rather than its client URL or grant id', () => {
  const app = { app: 'Example Chat', clientId: 'https://chat.example.com/client.json' };
  expect(targetLabel(row('oauth.deny', app.clientId, app), names)).toBe('Example Chat');
  expect(targetLabel(row('oauth.allow', 'grant1', { ...app, access: 'read' }), names)).toBe(
    'Example Chat',
  );
  expect(actionTone('oauth.allow')).toBe('warning');
});

it('shows a disconnected app, its owner and the important change it represents', () => {
  const app = { app: 'Example Chat', person: 'Olga Owner', access: 'write' };
  expect(actionLabel('oauth.revoke')).toBe('Chat app disconnected');
  expect(actionTone('oauth.revoke')).toBe('warning');
  expect(targetLabel(row('oauth.revoke', 'grant1', app), names)).toBe('Example Chat');
  expect(parseDetail(row('oauth.revoke', 'grant1', app).detail)).toContainEqual([
    'Person',
    'Olga Owner',
  ]);
});

it('keeps the matched name but links only a live target template', () => {
  for (const matchedLive of [true, false, undefined]) {
    const run = row('commands.template.run', 'named', {
      templateName: 'Restart',
      target: { groupId: 'g1' },
      sent: {
        template: restart,
        targets: [
          target('u2', 'queued', {
            matchedLive,
            matched: {
              id: 't2',
              revision: 1,
              command: 'reboot',
              profiles: ['JC450'],
              protocol: 'jt808',
              properties: {},
            },
          }),
        ],
      },
    });
    const expanded = openUnits([run], new Set([run.id]))[1]!;
    expect(commandOf(expanded)?.template?.name).toBe('Restart');
    expect(templateHref(expanded)).toBe(matchedLive ? '/settings/templates/commands/t2' : null);
  }
});
