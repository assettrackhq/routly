import { COMMAND_NAMES, COMMANDS_BY_PROTOCOL } from '@routly/contract';
import { expect, test } from 'vitest';
import type { UnitCommand } from '@/api';
import { m } from '@/paraglide/messages.js';
import {
  COMMAND_LABEL,
  carried,
  fullNameOf,
  kindOf,
  nameOf,
  removalOf,
  replyOf,
  STATE_META,
} from './meta';

test('a history row names what the command carried', () => {
  const row = (name: UnitCommand['name'], properties: Record<string, unknown>) =>
    ({ name, properties }) as UnitCommand;
  expect(carried(row('config.set', { values: { '2001': 'apn', '2002': '' } }))).toBe(
    '2001=apn, 2002=',
  );
  expect(carried(row('config.get', { keys: ['2001', '2002'] }))).toBe('2001, 2002');
  expect(carried(row('reboot', {}))).toBe('');
});

test('a history reply shows the answer or the error, and paints only a failure red', () => {
  const row = (reply: string | null, error: string | null) => ({ reply, error }) as UnitCommand;
  expect(replyOf(row('', 'timeout'))).toEqual({ text: 'timeout', failed: true });
  expect(replyOf(row('ok', 'timeout'))).toEqual({ text: 'ok', failed: false });
  expect(replyOf(row('', ''))).toBeNull();
  expect(replyOf(row(null, null))).toBeNull();
});

test('internally dispatched driver text is labelled but never composed by hand', () => {
  expect(COMMAND_LABEL['device.message']()).toBe(m.commands_term_driver_message());
  for (const commands of Object.values(COMMANDS_BY_PROTOCOL))
    expect(commands).not.toContain('device.message');
  expect(COMMAND_NAMES).toContain('device.message');
});

test('only an answer of the device is called delivered', () => {
  const delivered = Object.entries(STATE_META).filter(([, one]) => one.label === 'Delivered');
  expect(delivered.map(([state]) => state)).toEqual(['answered']);
  expect(STATE_META.cancelled).toMatchObject({ label: 'Removed' });
  expect(STATE_META.cancelled.tone).not.toBe('danger');
});

test('a removed command says who or what took it out, and its reason is no answer', () => {
  const row = {
    state: 'cancelled',
    removedBy: null,
    reply: null,
    error: 'queue full',
  } as UnitCommand;
  expect(removalOf(row)).toBe('queue full');
  expect(replyOf(row)).toBeNull();
  expect(removalOf({ ...row, removedBy: 'Alex', error: null })).toBe('by Alex');
  expect(removalOf({ ...row, state: 'failed' })).toBeNull();
});

test('a command is called by its template, a direct one by its kind', () => {
  const row = { name: 'output.set', properties: { index: 2, on: true }, template: null } as never;
  expect(nameOf(row)).toBe('Switch output');
  expect(nameOf({ ...(row as object), template: { id: 't', name: 'Night mode' } } as never)).toBe(
    'Night mode',
  );
  expect(kindOf(row)).toBe('Switch output: Output 2 on');
  expect(
    fullNameOf({ name: 'reboot', properties: {}, template: { id: 't', name: 'Restart' } } as never),
  ).toBe('Restart');
});
