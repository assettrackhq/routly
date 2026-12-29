// A group header's lightning button in Monitoring: the check before sending, the menu it opens,
// and the per-unit statuses after sending, with only the queued commands cleared.
import { expect, type Page, test } from '@playwright/test';
import { stand } from './groupCommandStand.ts';

// The map draws no tiles: they are not what is checked.
test.beforeEach(({ page }) =>
  page.route('**/style.json', (route) =>
    route.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
  ),
);

async function expectLinesApart(page: Page) {
  const lines = await page.locator('ul[aria-label="North depot"] > li').evaluateAll((rows) =>
    rows.slice(0, 2).map((row) => {
      const box = row.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom };
    }),
  );
  expect(lines).toHaveLength(2);
  expect(lines[0]!.bottom).toBeLessThanOrEqual(lines[1]!.top);
}

test('the group lightning checks every unit, sends to the group and keeps failed units first', async ({
  page,
}, testInfo) => {
  test.slow();
  const { vehicles, group, template, reason, checked, sent, cancelled } = await stand(page);
  await page.goto('/');
  const shot = async (state: string, theme: string, width: number) => {
    const path = testInfo.outputPath(`group-command-${state}-${theme}-${width}.png`);
    await page.screenshot({ path, fullPage: true, animations: 'disabled' });
    await testInfo.attach(`group-command-${state}-${theme}-${width}`, {
      path,
      contentType: 'image/png',
    });
  };

  for (const theme of ['light', 'dark'] as const) {
    for (const width of [1280, 375] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(
        (next) => localStorage.setItem('routly-appearance', JSON.stringify({ theme: next })),
        theme,
      );
      await page.reload();

      const tasksLink = page.getByRole('link', { name: '6 open tasks', exact: true });
      await expect(tasksLink).toBeVisible();
      await expect(tasksLink).toHaveAttribute('href', '/events?groups=g1');
      const lightning = page.getByRole('button', {
        name: `Send a command to the whole group ${group.name}`,
      });
      await expect(lightning).toBeVisible();
      await lightning.click();
      await expect(
        page.getByRole('button', { name: `${template.name} 2 of 3`, exact: true }),
      ).toBeVisible();
      await page.getByRole('button', { name: `${template.name} 2 of 3`, exact: true }).click();

      const dialog = page.getByRole('dialog', { name: template.name, exact: true });
      await expect(dialog).toBeVisible();
      expect(checked()).toEqual({ kind: 'group', groupId: group.id, revision: template.revision });
      await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
      await expect(dialog.getByRole('table').locator('tbody tr')).toHaveText([
        'Will receive (2)',
        /Truck Middle.*Remove/,
        /Van North.*Remove/,
        'Won’t receive (1)',
        /Van South.*Different model/,
      ]);
      await expect(dialog).not.toContainText('The queue is full.');
      await expect(dialog).not.toContainText(reason);
      await expect(dialog.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
      await expectLinesApart(page);
      await shot('check', theme, width);

      await dialog.getByRole('button', { name: 'Send', exact: true }).click();
      expect(sent()).toMatchObject({
        kind: 'group',
        groupId: group.id,
        revision: template.revision,
        checkedUnitIds: vehicles.map((unit) => unit.id),
        checkedReceiverIds: [vehicles[0]!.id, vehicles[1]!.id],
        expectedRemovals: {
          [vehicles[0]!.id]: [],
          [vehicles[1]!.id]: ['old'],
          [vehicles[2]!.id]: [],
        },
        id: expect.any(String),
      });
      const sentDialog = page.getByRole('dialog', {
        name: `${template.name}, ${group.name}`,
      });
      await expect(sentDialog).toBeVisible();
      await expect(page.getByRole('dialog', { name: template.name, exact: true })).toHaveCount(0);
      await expect(
        sentDialog.getByRole('button', { name: 'Close', exact: true }).last(),
      ).toBeFocused();
      const table = sentDialog.getByRole('table');
      await expect(table).toBeVisible();
      const rows = table.getByRole('row');
      await expect(rows).toHaveCount(4);
      await expect(rows.nth(1)).toHaveText(/Refused\s*Different model$/);
      await expect(rows.nth(2)).toHaveText(/Failed$/);
      await expect(rows.nth(3)).toContainText('Queued');
      const remove = sentDialog.getByRole('button', { name: 'Remove 1 queued', exact: true });
      await expect(remove).toBeVisible();
      await expectLinesApart(page);
      await shot('sent', theme, width);

      const before = cancelled.length;
      await remove.click();
      await expect(rows.nth(3)).toContainText('Removed');
      await expect(remove).toHaveCount(0);
      await expect(
        sentDialog.getByRole('button', { name: 'Close', exact: true }).last(),
      ).toBeFocused();
      expect(cancelled).toHaveLength(before + 1);
      expect(cancelled.at(-1)).toContain(`/vehicles/${vehicles[0]!.id}/commands/cmd-queued/cancel`);
    }
  }
});

test('units leave the send and come back by keyboard, and the group stays as it is', async ({
  page,
}) => {
  const { vehicles, group, template, sent, checks } = await stand(page);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/');
  const ask = async () => {
    await page
      .getByRole('button', { name: `Send a command to the whole group ${group.name}` })
      .click();
    await page.getByRole('button', { name: `${template.name} 2 of 3`, exact: true }).click();
  };
  await ask();
  const dialog = page.getByRole('dialog', { name: template.name, exact: true });
  const named = (name: string) => dialog.getByRole('button', { name, exact: true });
  await named('Remove Truck Middle').focus();
  await page.keyboard.press('Enter');
  await expect(named('Remove Van North')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(named('Add back Van North')).toBeFocused();
  await expect(dialog.getByText('Won’t receive (3)', { exact: true })).toBeVisible();
  await expect(named('Send')).toBeDisabled();
  await page.keyboard.press('Enter');
  await expect(named('Add back Truck Middle')).toBeFocused();

  // A new check while the window is open keeps the unit out, and the focus where it is.
  const before = checks();
  await expect.poll(() => checks(), { timeout: 12_000 }).toBeGreaterThan(before);
  await expect(named('Add back Truck Middle')).toBeFocused();
  await expect(dialog.getByText('Will receive (1)', { exact: true })).toBeVisible();

  await page.keyboard.press('Escape');
  await ask();
  await expect(dialog.getByText('Will receive (2)', { exact: true })).toBeVisible();
  await named('Remove Truck Middle').click();
  await named('Send').click();
  await expect.poll(sent).toMatchObject({
    checkedReceiverIds: [vehicles[0]!.id, vehicles[1]!.id],
    excludedUnitIds: [vehicles[1]!.id],
  });
});

test('a sent window refreshes its statuses from the read endpoint and stops when none is open', async ({
  page,
}) => {
  test.slow();
  const { vehicles, group, template, answer, reads } = await stand(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await page
    .getByRole('button', { name: `Send a command to the whole group ${group.name}` })
    .click();
  await page.getByRole('button', { name: `${template.name} 2 of 3`, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: template.name, exact: true });
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  const sent = page.getByRole('dialog', { name: `${template.name}, ${group.name}` });
  const row = sent.getByRole('table').getByRole('row').filter({ hasText: vehicles[0]!.name });
  await expect(row).toContainText('Queued');
  await expect(sent.getByRole('button', { name: 'Remove 1 queued', exact: true })).toBeVisible();
  await expect.poll(() => reads()).toBeGreaterThanOrEqual(1);

  answer(vehicles[0]!.id, { state: 'answered', reply: 'ok' });
  await expect(row).toContainText('Delivered', { timeout: 8_000 });
  await expect(sent.getByRole('button', { name: 'Remove 1 queued', exact: true })).toHaveCount(0);
  const stopped = reads();
  await page.waitForTimeout(6_000);
  expect(reads()).toBe(stopped);
});
