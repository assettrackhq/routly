import type { CommandTemplate } from '@routly/contract';
import { afterEach, expect, it, vi } from 'vitest';
import { runSaved } from './run';

const saved = { id: 't1', command: 'reboot', revision: 4 } as CommandTemplate;
const targetBase = {
  unitId: 'u1',
  unitName: 'Van',
  protocol: 'jt808',
  compatible: true,
  commandId: null,
  state: null,
  reply: null,
  error: null,
  refusal: null,
};
const answer = (target: Record<string, unknown>) => {
  const fetch = vi.fn(async (_path: string, _init?: RequestInit) =>
    Response.json({
      id: 'r1',
      templateId: saved.id,
      templateName: 'Reboot',
      templateRevision: saved.revision,
      groupId: null,
      unitIds: ['u1'],
      actorId: null,
      actorName: null,
      command: 'reboot',
      protocol: 'jt808',
      profiles: ['Van'],
      createdAt: '2026-01-01T00:00:00.000Z',
      targets: [{ ...targetBase, ...target }],
    }),
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
};
afterEach(() => vi.unstubAllGlobals());

it('runs a saved command with the waiting command IDs its question named', async () => {
  const fetch = answer({ compatible: true, state: 'queued' });
  await expect(runSaved('u1', saved, ['old-1', 'old-2'])).resolves.toBe('queued');
  const [path, init] = fetch.mock.calls[0]!;
  expect(path).toBe('/v1/commands/templates/t1/run');
  expect(JSON.parse(String(init?.body))).toEqual({
    kind: 'unit',
    unitId: 'u1',
    revision: 4,
    expectedRemovals: ['old-1', 'old-2'],
  });
});

it('omits the confirmation identifiers for a legacy run', async () => {
  const fetch = answer({ compatible: true, state: 'queued' });
  await runSaved('u1', saved);
  const [, init] = fetch.mock.calls[0]!;
  expect(JSON.parse(String(init?.body))).toEqual({ kind: 'unit', unitId: 'u1', revision: 4 });
});

it('never calls a refused or failed command sent', async () => {
  answer({ compatible: false, state: null, refusal: 'Van is another model.' });
  await expect(runSaved('u1', saved)).rejects.toThrow('Van is another model.');
  answer({ compatible: true, state: 'failed', error: 'The gateway is away.' });
  await expect(runSaved('u1', saved)).rejects.toThrow('The gateway is away.');
});

it('does not call a cancelled or expired command sent', async () => {
  for (const state of ['cancelled', 'expired']) {
    answer({ compatible: true, state });
    await expect(runSaved('u1', saved)).rejects.toThrow(
      'The command did not go through. Try again.',
    );
  }
});

it('resolves once a command was sent or answered', async () => {
  for (const state of ['sent', 'answered']) {
    answer({ compatible: true, state });
    await expect(runSaved('u1', saved)).resolves.toBe(state);
  }
});
