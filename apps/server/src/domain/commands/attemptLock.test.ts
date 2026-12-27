// PGlite has one connection, so the offline answer is completed before the next send. The lock spy
// proves that this return to waiting and a confirmed send use the same production serialization.
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

vi.mock('../core/index.js', async () => {
  const actual = await vi.importActual<typeof import('../core/index.js')>('../core/index.js');
  return { ...actual, lockKey: vi.fn(actual.lockKey) };
});

const { db } = await import('../../db/client.js');
const { unitCommand, vehicle } = await import('../../db/schema.js');
const { lockKey } = await import('../core/index.js');
const { finishAttempt } = await import('./deliver.js');
const { enqueueCommand, QueueConflictError } = await import('./index.js');

const unitId = 'requeued-switch';
const sentAt = new Date('2026-12-27T13:00:00Z');
const sent = (id: string) => ({
  id,
  vehicleId: unitId,
  name: 'output.set' as const,
  properties: { index: 1, on: true },
  state: 'sent' as const,
  sentAt,
});
const next = { name: 'output.set' as const, properties: { index: 1, on: false } };

await db.insert(vehicle).values({ id: unitId, ident: unitId, name: 'Requeued switch' });

it('keeps a legacy sent-switch replacement and rechecks a switch returned to waiting', async () => {
  await db.insert(unitCommand).values(sent('still-sent'));
  const legacy = await enqueueCommand(unitId, next, null);
  expect(legacy?.state).toBe('queued');
  expect(
    (await db.select().from(unitCommand).where(eq(unitCommand.id, 'still-sent')))[0],
  ).toMatchObject({ state: 'cancelled' });

  await db.insert(unitCommand).values(sent('comes-back'));
  const row = (await db.select().from(unitCommand).where(eq(unitCommand.id, 'comes-back')))[0]!;
  await finishAttempt(row, sentAt, { state: 'queued', sentAt: null });
  expect(lockKey).toHaveBeenCalledWith(`commands:${unitId}`);

  await expect(
    enqueueCommand(unitId, { ...next, expectedRemovals: [] }, null),
  ).rejects.toBeInstanceOf(QueueConflictError);
  const open = await db.select().from(unitCommand).where(eq(unitCommand.vehicleId, unitId));
  expect(open.filter((one) => one.state === 'queued').map((one) => one.id)).toEqual([
    legacy!.id,
    'comes-back',
  ]);
});
