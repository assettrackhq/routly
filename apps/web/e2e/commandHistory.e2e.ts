// The history on the unit's Commands tab: what is waiting and what became of each command.
import { expect, type Page, test } from '@playwright/test';
import type { UnitCommand } from '@routly/contract';
import { stand } from './commandStand.ts';

/** The unit's history, answered from `rows`: what waits is its queued ones, the oldest first. */
async function history(page: Page, unitId: string, rows: UnitCommand[]) {
  await page.route(`**/v1/vehicles/${unitId}/commands?*`, (route) =>
    route.fulfill({
      json: {
        commands: rows,
        total: rows.length,
        page: 1,
        pageSize: 50,
        waiting: rows.filter((c) => c.state === 'queued').reverse(),
        waitingLimit: 10,
      },
    }),
  );
}
const row = (
  id: string,
  template: string | null,
  over: Partial<UnitCommand> = {},
): UnitCommand => ({
  id,
  vehicleId: 'unit',
  name: 'reboot',
  properties: {},
  state: 'queued',
  attempts: 0,
  reply: null,
  error: null,
  rttMs: null,
  askedBy: 'Alex Moreno',
  createdAt: '2026-01-15T10:00:00.000Z',
  sentAt: null,
  answeredAt: null,
  expiresAt: null,
  template: template ? { id: template, name: template } : null,
  group: null,
  removedBy: null,
  ...over,
});

test('one table says what became of each command and removes a waiting one', async ({ page }) => {
  const { unit } = await stand(page);
  const rows = [
    row('q', 'Night mode'),
    row('p', 'Restart', { state: 'sent', group: { id: 'g', name: 'North depot' } }),
    row('a', null, {
      state: 'answered',
      name: 'config.get',
      properties: { keys: ['0x0029'] },
      reply: 'Kept',
    }),
    row('f', 'Restart', { state: 'failed', error: 'No answer after 3 tries' }),
    row('c', 'Restart', { state: 'cancelled', error: 'queue full' }),
  ];
  await history(page, unit.id, rows);
  await page.route(`**/v1/vehicles/${unit.id}/commands/q/cancel`, (route) => {
    rows[0] = { ...rows[0]!, state: 'cancelled', removedBy: 'Owner' };
    return route.fulfill({ json: rows[0] });
  });
  await page.goto(`/units/${unit.id}?tab=commands`);
  await expect(page.getByRole('table')).toHaveCount(1);
  await expect(page.getByText('1 of 10 waiting')).toBeVisible();
  const line = (text: string) => page.getByRole('row').filter({ hasText: text });
  await expect(line('North depot')).toContainText('Sending');
  await expect(line('Read settings: 0x0029')).toContainText('DeliveredAlex Moreno');
  await expect(line('No answer after 3 tries')).toContainText('Failed');
  await expect(line('queue full')).toContainText('Removed');
  await expect(page.getByRole('button', { name: /^Remove/ })).toHaveCount(1);
  await page.getByRole('button', { name: /^Remove — Night mode/ }).click();
  await expect(line('Night mode')).toContainText('Removedby Owner');
  await expect(page.getByRole('button', { name: /^Remove/ })).toHaveCount(0);
});

test('removing a waiting command from the keyboard focuses the history, then Tab reaches the next', async ({
  page,
}) => {
  const { unit } = await stand(page);
  const rows = [row('one', 'First'), row('two', 'Second')];
  await history(page, unit.id, rows);
  await page.route(`**/v1/vehicles/${unit.id}/commands/one/cancel`, (route) => {
    rows[0] = { ...rows[0]!, state: 'cancelled', removedBy: 'Owner' };
    return route.fulfill({ json: rows[0] });
  });
  await page.goto(`/units/${unit.id}?tab=commands`);
  const first = page.getByRole('button', { name: /^Remove — First/ });
  const second = page.getByRole('button', { name: /^Remove — Second/ });
  const group = page.getByRole('group', { name: 'History' });
  await first.focus();
  await page.keyboard.press('Enter');
  await expect(group).toBeFocused();
  await expect(page.getByRole('row').filter({ hasText: 'First' })).toContainText('Removed');
  await page.keyboard.press('Tab');
  await expect(second).toBeFocused();
});

test('a failed removal keeps focus on the history and the command waits', async ({ page }) => {
  const { unit } = await stand(page);
  const rows = [row('one', 'First')];
  await history(page, unit.id, rows);
  await page.route(`**/v1/vehicles/${unit.id}/commands/one/cancel`, (route) =>
    route.fulfill({ status: 500, json: { error: 'No' } }),
  );
  await page.goto(`/units/${unit.id}?tab=commands`);
  const remove = page.getByRole('button', { name: /^Remove — First/ });
  const group = page.getByRole('group', { name: 'History' });
  await remove.focus();
  await page.keyboard.press('Enter');
  await expect(group).toBeFocused();
  await expect(page.getByRole('row').filter({ hasText: 'First' })).toContainText('Queued');
  await expect(remove).toBeEnabled();
  await page.keyboard.press('Tab');
  await expect(remove).toBeFocused();
});
