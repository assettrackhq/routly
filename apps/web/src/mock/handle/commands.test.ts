import { displacedBy, type UnitCommand, type UnitCommands } from '@routly/contract';
import { expect, it } from 'vitest';
import { units } from '../fixtures';
import { handleCommands } from './commands.js';

const ask = (method: string, body = {}, unit = 'demo') =>
  handleCommands('vehicles', method, unit, 'commands', new URLSearchParams(), body, []);
const list = (unit?: string) => ask('GET', {}, unit) as UnitCommands;

it('removes the oldest waiting command of a full queue, as the server does', () => {
  const first = ask('POST', { name: 'position.request' }) as UnitCommand;
  while (list().waiting.length < list().waitingLimit) ask('POST', { name: 'reboot' });
  const { waiting, waitingLimit } = list();
  expect(displacedBy(waiting, { name: 'reboot' }, waitingLimit).dropped).toEqual([first]);

  ask('POST', { name: 'reboot' });
  expect(list().waiting).toHaveLength(waitingLimit);
  expect(list().commands.find((one) => one.id === first.id)).toMatchObject({
    state: 'cancelled',
    error: 'queue full',
  });
});

it('starts one unit with a full queue, whose oldest goes when one more is sent', () => {
  const { id } = units[2]!;
  const { commands, waiting, waitingLimit } = list(id);
  expect(waiting).toHaveLength(waitingLimit);
  expect(commands).toHaveLength(waitingLimit);

  ask('POST', { name: 'reboot' }, id);
  expect(list(id).waiting).toHaveLength(waitingLimit);
  expect(list(id).waiting).not.toContain(waiting[0]);
  expect(list(id).commands.at(-1)).toMatchObject({ id: waiting[0]!.id, error: 'queue full' });
});
