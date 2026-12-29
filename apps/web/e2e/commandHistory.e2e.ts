// The unit's Commands tab and the audit's Commands filter: what is waiting, what a full queue drops
// and what became of each command.
import { expect, type Page, type Route, test } from '@playwright/test';
import type { UnitCommand } from '@routly/contract';
import { go, runAnswer, stand } from './commandStand.ts';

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

test('the tab is one button and one table that says what became of each command', async ({
  page,
}) => {
  const { unit, send, runs } = await stand(page);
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
  // Nothing is sent but a saved command.
  for (const gone of ['Raw command', 'Change settings', 'Outputs'])
    await expect(page.getByText(gone, { exact: true })).toHaveCount(0);
  const line = (text: string) => page.getByRole('row').filter({ hasText: text });
  await expect(line('North depot')).toContainText('Sending');
  await expect(line('Read settings: 0x0029')).toContainText('DeliveredAlex Moreno');
  await expect(line('No answer after 3 tries')).toContainText('Failed');
  await expect(line('queue full')).toContainText('Removed');
  await expect(page.getByRole('button', { name: /^Remove/ })).toHaveCount(1);
  await page.getByRole('button', { name: /^Remove — Night mode/ }).click();
  await expect(line('Night mode')).toContainText('Removedby Owner');
  await expect(page.getByRole('button', { name: /^Remove/ })).toHaveCount(0);

  await page.getByRole('button', { name: 'Send command' }).click();
  await expect(send('First')).toBeVisible();
  await expect(send('Second')).toBeVisible();
  await page.getByRole('link', { name: 'Manage commands' }).click();
  await expect(page).toHaveURL(/\/settings\/templates\/commands$/);
  expect(runs).toEqual([]);
});

test('a full queue names the command that goes before one more is sent', async ({ page }) => {
  const { unit, runs, ask } = await stand(page);
  await history(
    page,
    unit.id,
    Array.from({ length: 10 }, (_, i) =>
      row(`w${i}`, `Waiting ${i}`, { createdAt: `2026-01-15T10:0${9 - i}:00.000Z` }),
    ),
  );
  await page.goto(`/units/${unit.id}?tab=commands`);
  await expect(page.getByText('10 of 10 waiting')).toBeVisible();
  await expect(page.getByText(/^Queue full\./)).toBeVisible();
  await page.getByRole('button', { name: 'Send command' }).click();
  const check = await ask('First');
  await expect(
    check.getByText(/“Waiting 9” from .* sent by Alex Moreno, will be removed\./),
  ).toBeVisible();
  expect(runs).toEqual([]);
  await check.getByRole('button', { name: go }).click();
  await expect.poll(() => runs.length).toBe(1);
  await runs.pop()!.fulfill({ json: runAnswer(unit, { id: 'a', name: 'First' }) });
  await expect(check).toHaveCount(0);
});

test('the audit filter for commands shows their unit, template and status', async ({ page }) => {
  const { unit } = await stand(page);
  let asked: string | null = null;
  await page.route('**/v1/audit?*', (route) => {
    asked = new URL(route.request().url()).searchParams.get('action') ?? '';
    return route.fulfill({
      json: {
        entries: [
          {
            id: 'e1',
            at: '2026-01-15T10:00:00.000Z',
            actor: 'Alex Moreno',
            actorKind: 'person',
            action: 'unit.command',
            target: unit.id,
            detail: JSON.stringify({
              name: 'reboot',
              sent: {
                template: { id: 't', name: 'Restart' },
                targets: [
                  {
                    unitId: unit.id,
                    unitName: unit.name,
                    state: 'answered',
                    error: null,
                    refusal: null,
                  },
                ],
              },
            }),
          },
        ],
        total: 1,
        page: 1,
        pageSize: 50,
      },
    });
  });
  // A link kept from when the page had an Important switch opens the whole list.
  await page.goto('/log/audit?only=important');
  await expect.poll(() => asked).toBe('');
  await expect(page.getByRole('button', { name: 'Agents', exact: true })).toBeVisible();
  await expect(page.getByText('Important', { exact: true })).toHaveCount(0);
  const search = page.getByPlaceholder('Search the audit');
  await search.fill('command');
  await page.getByText('Commands', { exact: true }).last().click();
  await expect.poll(() => asked).toContain('unit.command');
  expect(asked).toContain('commands.template');
  const line = page.getByRole('row').filter({ hasText: 'Restart' });
  await expect(line).toContainText('Delivered');
  // The row's links are reached from the keyboard, one after the other.
  const place = line.getByRole('link', { name: unit.name });
  await place.focus();
  await page.keyboard.press('Tab');
  await expect(line.getByRole('link', { name: 'Restart' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(place).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/units/${unit.id}\\?tab=commands$`));
});

test("a command cannot be sent before its unit's queue has been read", async ({ page }) => {
  const { unit, runs, ask } = await stand(page);
  await history(
    page,
    unit.id,
    Array.from({ length: 10 }, (_, i) =>
      row(`w${i}`, `Waiting ${i}`, { createdAt: `2026-01-15T10:0${9 - i}:00.000Z` }),
    ),
  );
  let stage: 'held' | 'failed' | 'full' = 'held';
  let held: Route | null = null;
  await page.route(`**/v1/vehicles/${unit.id}/commands?page=1&pageSize=1`, (route) => {
    if (stage === 'held') {
      held = route;
      return;
    }
    if (stage === 'failed') return route.fulfill({ status: 500, json: { error: 'No queue' } });
    return route.fallback();
  });
  await page.goto(`/units/${unit.id}?tab=commands`);
  await expect(page.getByText('10 of 10 waiting')).toBeVisible();
  await page.getByRole('button', { name: 'Send command' }).click();
  const check = await ask('First');
  const goButton = check.getByRole('button', { name: go });
  await expect.poll(() => held !== null).toBe(true);
  await expect(goButton).toBeDisabled();

  stage = 'failed';
  await held!.fulfill({ status: 500, json: { error: 'No queue' } });
  await expect(check.getByText('No queue')).toBeVisible();
  await expect(goButton).toBeDisabled();

  stage = 'full';
  await expect(
    check.getByText(/“Waiting 9” from .* sent by Alex Moreno, will be removed\./),
  ).toBeVisible({ timeout: 15_000 });
  await expect(goButton).toBeEnabled();
  expect(runs).toEqual([]);
});

test('Enter in the question of an output switch waits for the queue too', async ({ page }) => {
  const { unit, runs, send } = await stand(page);
  await history(page, unit.id, []);
  // The stand's units take no output command, so this one answers as a Teltonika.
  await page.route(/\/v1\/vehicles(\/[^/?]+)?(\?.*)?$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const as = (one: { id: string }) =>
      one.id === unit.id ? { ...one, protocol: 'teltonika' } : one;
    const json = body.vehicles ? { ...body, vehicles: body.vehicles.map(as) } : as(body);
    await route.fulfill({ response, json });
  });
  await page.route('**/v1/commands/templates?*', async (route) => {
    const saved = {
      id: 'o',
      name: 'Night mode',
      profiles: [unit.model],
      command: 'output.set',
      properties: { index: 2, on: true },
      protocol: 'teltonika',
      revision: 1,
      ownerId: null,
      ownerName: null,
      createdBy: null,
      createdByName: null,
      createdAt: '2026-01-15T10:00:00.000Z',
      updatedAt: '2026-01-15T10:00:00.000Z',
    };
    await route.fulfill({ json: { templates: [saved], total: 1, page: 1, pageSize: 50 } });
  });
  let held: Route | null = null;
  await page.route(`**/v1/vehicles/${unit.id}/commands?page=1&pageSize=1`, (route) => {
    held = route;
  });
  await page.goto(`/units/${unit.id}?tab=commands`);
  await page.getByRole('button', { name: 'Send command' }).click();
  await send('Night mode').click();
  const check = page.getByRole('dialog');
  const name = check.getByRole('textbox');
  await name.fill(unit.name);
  await expect.poll(() => held !== null).toBe(true);
  await name.press('Enter');
  await expect(check.getByRole('button', { name: go })).toBeDisabled();
  expect(runs).toEqual([]);

  await held!.fallback();
  await expect(check.getByRole('button', { name: go })).toBeEnabled();
  await name.press('Enter');
  await expect.poll(() => runs.length).toBe(1);
  await runs.pop()!.abort();
});

test('on a phone the tab row shows the Commands tab and gives the others by scroll and keyboard', async ({
  page,
}) => {
  const { unit } = await stand(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/units/${unit.id}?tab=commands`);
  const tab = (name: RegExp) => page.locator('button[aria-pressed]').filter({ hasText: name });
  const [general, commands, settings] = [tab(/^General/), tab(/^Commands/), tab(/^Settings/)];
  await expect(commands).toHaveText('Commands2');
  await expect(commands).toHaveAttribute('aria-pressed', 'true');
  await expect(commands).toBeInViewport({ ratio: 1 });
  await expect(general).not.toBeInViewport({ ratio: 1 });

  await commands.hover();
  await page.mouse.wheel(-1000, 0);
  await expect(general).toBeInViewport({ ratio: 1 });
  await page.mouse.wheel(2000, 0);
  await expect(settings).toBeInViewport({ ratio: 1 });

  await commands.focus();
  await page.keyboard.press('Tab');
  await expect(settings).toBeFocused();
  await expect(settings).toBeInViewport({ ratio: 1 });
  for (let i = 0; i < 10 && !(await general.evaluate((e) => e === document.activeElement)); i += 1)
    await page.keyboard.press('Shift+Tab');
  await expect(general).toBeFocused();
  await expect(general).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Enter');
  await expect(general).toHaveAttribute('aria-pressed', 'true');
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
  const group = page.getByRole('group', { name: 'Commands', exact: true });
  await first.focus();
  await page.keyboard.press('Enter');
  await expect(group).toBeFocused();
  await expect(page.getByRole('row').filter({ hasText: 'First' })).toContainText('Removed');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Send command' })).toBeFocused();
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
  const group = page.getByRole('group', { name: 'Commands', exact: true });
  await remove.focus();
  await page.keyboard.press('Enter');
  await expect(group).toBeFocused();
  await expect(page.getByRole('row').filter({ hasText: 'First' })).toContainText('Queued');
  await expect(remove).toBeEnabled();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Send command' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(remove).toBeFocused();
});
