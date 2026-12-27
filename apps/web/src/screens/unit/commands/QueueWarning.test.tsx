import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { UnitCommand, UnitCommands } from '@/api';
import { dayAt } from '@/format';
import { QueueWarning, removalsNamed } from './QueueWarning';

const when = '2026-12-05T11:11:00Z';
const row = (
  id: string,
  name: UnitCommand['name'],
  template: string,
  index?: number,
): UnitCommand => ({
  id,
  vehicleId: 'u1',
  name,
  properties: index ? { index, on: true } : {},
  state: 'queued',
  attempts: 0,
  askedBy: 'Sam',
  template: { id: template, name: template },
  group: null,
  removedBy: null,
  reply: null,
  error: null,
  createdAt: when,
  expiresAt: null,
  sentAt: null,
  answeredAt: null,
  rttMs: null,
});
const queueOf = (waiting: UnitCommand[]): UnitCommands => ({
  commands: waiting,
  waiting,
  waitingLimit: 2,
  total: waiting.length,
  page: 1,
  pageSize: 1,
});
const ask = (
  name: UnitCommand['name'],
  properties = {},
  waiting: UnitCommand[] | null = [],
  error: string | null = null,
) =>
  renderToStaticMarkup(
    <QueueWarning
      queue={waiting === null ? null : queueOf(waiting)}
      error={error}
      next={{ name, properties }}
    />,
  );

it('names the oldest waiting command, who sent it and when, once the queue is full', () => {
  expect(ask('position.request', {}, [row('1', 'reboot', 'Restart')])).toBe('');
  const html = ask('position.request', {}, [
    row('1', 'reboot', 'Restart'),
    row('2', 'config.get', 'Read'),
  ]);
  expect(html).toContain('The queue is full.');
  expect(html).toContain(`“Restart” from ${dayAt(when)}, sent by Sam, will be removed.`);
  expect(html).not.toContain('Read');
});

it('says that a switch of the same output is replaced, and then nobody is dropped', () => {
  const html = ask('output.set', { index: 2, on: false }, [
    row('1', 'reboot', 'Restart'),
    row('2', 'output.set', 'Night mode', 2),
  ]);
  expect(html).toMatch(/“Night mode: Output 2 on”.*will be replaced/);
  expect(html).not.toContain('The queue is full.');
});

it('names the dropped command with its output when two of one template wait in a full queue', () => {
  const html = ask('position.request', {}, [
    row('1', 'output.set', 'Night mode', 2),
    row('2', 'output.set', 'Night mode', 3),
  ]);
  expect(html).toContain('The queue is full.');
  expect(html).toMatch(/“Night mode: Output 2 on”.*will be removed\./);
  expect(html).not.toContain('Night mode: Output 3 on');
});

it('passes the identifiers behind the visible replacement and removal warnings', () => {
  const queue = queueOf([row('1', 'reboot', 'Restart'), row('2', 'config.get', 'Read')]);
  const next = { name: 'position.request', properties: {} } as const;
  expect(removalsNamed(queue, next)).toEqual(['1']);
  expect(
    removalsNamed(queueOf([row('1', 'output.set', 'Night mode', 2)]), {
      name: 'output.set',
      properties: { index: 2, on: false },
    }),
  ).toEqual(['1']);
});

it('without a queue shows its error and no warning, and nothing without an error', () => {
  const failed = ask('position.request', {}, null, 'No queue');
  expect(failed).toContain('No queue');
  expect(failed).not.toContain('The queue is full.');
  expect(ask('position.request', {}, null, null)).toBe('');
});
