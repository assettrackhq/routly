import { displacedBy, type UnitCommand, type UnitCommands } from '@routly/contract';
import { expect, it } from 'vitest';
import { handleCommands } from './commands.js';

const ask = (method: string, body = {}) =>
  handleCommands('vehicles', method, 'demo', 'commands', new URLSearchParams(), body, []);
const list = () => ask('GET') as UnitCommands;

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
