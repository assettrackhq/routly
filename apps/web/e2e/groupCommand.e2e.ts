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

      const dialog = page.getByRole('dialog', {
        name: `Send “${template.name}” to the whole group ${group.name}?`,
      });
      await expect(dialog).toBeVisible();
      expect(checked()).toEqual({ kind: 'group', groupId: group.id, revision: template.revision });
      await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
      await expect(dialog.getByText('Receives it now', { exact: true })).toBeVisible();
      await expect(dialog.getByText(vehicles[0]!.name, { exact: true })).toBeVisible();
      await expect(dialog.getByText('Queued', { exact: true })).toBeVisible();
      await expect(dialog).not.toContainText('Waits for its turn, or until it connects.');
      await expect(dialog.getByText(vehicles[1]!.name, { exact: true })).toBeVisible();
      await expect(dialog.getByText('The queue is full.', { exact: true })).toBeVisible();
      await expect(dialog.getByText(/“Read settings: 0x0029”.*will be removed\./)).toBeVisible();
      await expect(dialog.getByText('Will not receive it', { exact: true })).toBeVisible();
      await expect(dialog.getByText(vehicles[2]!.name, { exact: true })).toBeVisible();
      await expect(dialog.getByText(reason, { exact: true })).toBeVisible();
      await expect(dialog).not.toContainText('No command was sent.');
      await expect(dialog.getByRole('button', { name: 'Send to 2', exact: true })).toBeEnabled();
      await expectLinesApart(page);
      await shot('check', theme, width);

      await dialog.getByRole('button', { name: 'Send to 2', exact: true }).click();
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
      await expect(
        page.getByRole('dialog', {
          name: `Send “${template.name}” to the whole group ${group.name}?`,
        }),
      ).toHaveCount(0);
      await expect(
        sentDialog.getByRole('button', { name: 'Close', exact: true }).last(),
      ).toBeFocused();
      const table = sentDialog.getByRole('table');
      await expect(table).toBeVisible();
      const rows = table.getByRole('row');
      await expect(rows).toHaveCount(4);
      await expect(rows.nth(1)).toContainText('Refused');
      await expect(rows.nth(2)).toContainText('Failed');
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
  const dialog = page.getByRole('dialog', {
    name: `Send “${template.name}” to the whole group ${group.name}?`,
  });
  await dialog.getByRole('button', { name: 'Send to 2', exact: true }).click();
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
