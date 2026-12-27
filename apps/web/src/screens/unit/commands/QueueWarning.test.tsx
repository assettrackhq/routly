import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { UnitCommand } from '@/api';

const waiting = vi.hoisted(() => ({ rows: [] as unknown[], limit: 2 }));
vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useLoad: () => ({
    data: { waiting: waiting.rows, waitingLimit: waiting.limit },
    error: null,
    reload: () => {},
  }),
}));

import { QueueWarning } from './QueueWarning';

const row = (id: string, name: UnitCommand['name'], template: string, index?: number) => ({
  id,
  name,
  properties: index ? { index, on: true } : {},
  template: { id: template, name: template },
  askedBy: 'Sam',
  createdAt: '2026-12-05T11:11:00Z',
});
const ask = (name: UnitCommand['name'], properties = {}) =>
  renderToStaticMarkup(<QueueWarning unitId="u1" next={{ name, properties }} />);

it('names the oldest waiting command, who sent it and when, once the queue is full', () => {
  waiting.rows = [row('1', 'reboot', 'Restart')];
  expect(ask('position.request')).toBe('');
  waiting.rows = [row('1', 'reboot', 'Restart'), row('2', 'config.get', 'Read')];
  const html = ask('position.request');
  expect(html).toContain('The queue is full.');
  expect(html).toMatch(/“Restart” from 5 Dec, \d\d:\d\d, sent by Sam, will be removed\./);
  expect(html).not.toContain('Read');
});

it('says that a switch of the same output is replaced, and then nobody is dropped', () => {
  waiting.rows = [row('1', 'reboot', 'Restart'), row('2', 'output.set', 'Night mode', 2)];
  const html = ask('output.set', { index: 2, on: false });
  expect(html).toMatch(/“Night mode: Output 2 on”.*will be replaced/);
  expect(html).not.toContain('The queue is full.');
});

it('names the dropped command with its output when two of one template wait in a full queue', () => {
  waiting.rows = [row('1', 'output.set', 'Night mode', 2), row('2', 'output.set', 'Night mode', 3)];
  const html = ask('position.request');
  expect(html).toContain('The queue is full.');
  expect(html).toMatch(/“Night mode: Output 2 on”.*will be removed\./);
  expect(html).not.toContain('Night mode: Output 3 on');
});
