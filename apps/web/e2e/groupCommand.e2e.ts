// A group header's lightning button in Monitoring: the check before sending, the menu it opens,
// and the toast that closes the window as soon as the send is accepted.
import { expect, type Page, test } from '@playwright/test';
import { stand } from './groupCommandStand.ts';

test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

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

test('the group lightning checks every unit, sends to the group and names the failed unit', async ({
  page,
}, testInfo) => {
  test.slow();
  const { vehicles, group, template, reason, checked, sent, reads } = await stand(page);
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
      expect(checked()).toEqual({
        kind: 'group',
        selection: 'preview',
        groupId: group.id,
        revision: template.revision,
      });
      await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
      await expect(dialog.getByRole('table').locator('tbody tr')).toHaveText([
        'Will receive (2)',
        /Truck Middle.*Remove/,
        /Van North.*Remove/,
        'Won’t receive (1)',
        'Van South',
      ]);
      await expect(dialog).not.toContainText('The queue is full.');
      await expect(dialog).not.toContainText(reason);
      await expect(dialog.getByRole('columnheader', { name: 'Reason' })).toHaveCount(0);
      const refused = dialog.getByRole('row').filter({ hasText: 'Van South' });
      await expect(refused).toHaveAccessibleName('Van South');
      await expect(refused.locator('[title], [aria-description], [aria-describedby]')).toHaveCount(
        0,
      );
      await expect(dialog.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
      await dialog
        .getByRole('checkbox', { name: 'Cancel 1 queued command for Truck Middle and send.' })
        .check();
      await expect(dialog.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
      await expectLinesApart(page);
      await shot('check', theme, width);

      await dialog.getByRole('button', { name: 'Send', exact: true }).click();
      expect(sent()).toMatchObject({
        kind: 'group',
        groupId: group.id,
        revision: template.revision,
        selection: 'preview',
        checkedUnitIds: vehicles.map((unit) => unit.id),
        checkedReceiverIds: [vehicles[0]!.id, vehicles[1]!.id],
        expectedRemovals: {
          [vehicles[0]!.id]: [],
          [vehicles[1]!.id]: ['old'],
          [vehicles[2]!.id]: [],
        },
        id: expect.any(String),
      });
      await expect(page.getByRole('dialog', { name: template.name, exact: true })).toHaveCount(0);
      await expect(
        page.getByText('Queued for 1 unit. Failed for Truck Middle.', { exact: true }),
      ).toBeVisible();
      await expect(page.getByRole('button', { name: /Remove \d+ queued/ })).toHaveCount(0);
      expect(reads()).toBe(0);
      await expect(lightning).toBeFocused();
      await expectLinesApart(page);
      await shot('sent', theme, width);
    }
  }
});

test('units leave the send and come back by keyboard, and the group stays as it is', async ({
  page,
}) => {
  const { vehicles, group, template, sent, refreshName } = await stand(page);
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
  const omitted = dialog.getByRole('row').filter({ hasText: 'Truck Middle' });
  await expect(omitted).toHaveText('Truck MiddleAdd back');
  await expect(omitted).toHaveAccessibleName('Truck Middle Add back Truck Middle');
  await expect(omitted.locator('[title], [aria-description], [aria-describedby]')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(named('Add back Van North')).toBeFocused();
  await expect(dialog.getByText('Won’t receive (3)', { exact: true })).toBeVisible();
  await expect(named('Send')).toBeDisabled();
  await page.keyboard.press('Enter');
  await expect(named('Add back Truck Middle')).toBeFocused();

  // A new check while the window is open keeps the unit out, and the focus where it is.
  refreshName();
  await expect(dialog.getByText('Van South refreshed', { exact: true })).toBeVisible({
    timeout: 12_000,
  });
  await expect(named('Add back Truck Middle')).toBeFocused();
  await expect(dialog.getByText('Will receive (1)', { exact: true })).toBeVisible();

  await page.keyboard.press('Escape');
  await ask();
  await expect(dialog.getByText('Will receive (2)', { exact: true })).toBeVisible();
  await named('Remove Truck Middle').click();
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  await named('Send').click();
  await expect.poll(sent).toMatchObject({
    checkedReceiverIds: [vehicles[0]!.id, vehicles[1]!.id],
    excludedUnitIds: [vehicles[1]!.id],
  });
});

test('a successful send closes at once and never reads the run back or cancels its commands', async ({
  page,
}) => {
  const { group, template, reads, cancelled } = await stand(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await page
    .getByRole('button', { name: `Send a command to the whole group ${group.name}` })
    .click();
  await page.getByRole('button', { name: `${template.name} 2 of 3`, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: template.name, exact: true });
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByText('Queued for 1 unit. Failed for Truck Middle.', { exact: true }),
  ).toBeVisible();
  const stopped = reads();
  await page.waitForTimeout(1_000);
  expect(reads()).toBe(stopped);
  expect(cancelled).toEqual([]);
});

test('timestamps clear the gutter and keyboard focus reveals the thumb', async ({ page }) => {
  await stand(page);
  await page.goto('/');
  const unit = page.getByRole('button', { name: 'Van North', exact: true });
  await expect(unit).toBeVisible();
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.mouse.move(0, 0);
    await unit.focus();
    const result = await unit.evaluate((button) => {
      let list = button.parentElement!;
      while (getComputedStyle(list).overflowY !== 'auto') list = list.parentElement!;
      const timestamp = button.nextElementSibling!;
      const range = document.createRange();
      range.selectNodeContents(timestamp);
      const before = range.getBoundingClientRect().right;
      list.style.maxHeight = '130px';
      const right = range.getBoundingClientRect().right;
      const gap = list.getBoundingClientRect().left + list.clientWidth - right;
      const overflow = list.scrollHeight > list.clientHeight;
      const color = getComputedStyle(list).scrollbarColor;
      list.style.removeProperty('max-height');
      return { gap, overflow, color, shift: right - before };
    });
    expect(result.overflow).toBe(true);
    expect(result.shift).toBe(0);
    expect(result.gap).toBeGreaterThan(0);
    expect(result.color).not.toBe('rgba(0, 0, 0, 0) rgba(0, 0, 0, 0)');
  }
});

test('one exact name sends each synthetic tracker its own text and shows no representative payload', async ({
  page,
}, testInfo) => {
  const stamp = Date.now().toString(36);
  const name = `Synthetic status ${stamp}`;
  const depot = `Synthetic depot ${stamp}`;
  // Other tests on this stand use the first demo vehicles as cameras.
  const tracker = (model: string) => `ZZ tracker ${model} ${stamp}`;
  const ids: string[] = [];
  for (const [i, model] of ['Alpha', 'Beta', 'Both', 'Other', 'Omit'].entries()) {
    const response = await page.request.post('/v1/vehicles', {
      data: {
        name: tracker(model),
        ident: String(861712000000000 + (Date.now() % 1000000) * 10 + i),
        protocol: 'teltonika',
        model,
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    ids.push((await response.json()).id);
  }
  const group = await page.request.post('/v1/unit-groups', { data: { name: depot, unitIds: ids } });
  expect(group.ok(), await group.text()).toBe(true);
  for (const [label, text, profiles] of [
    [name, 'synthetic alpha', ['Alpha', 'Both', 'Omit']],
    [name, 'synthetic beta', ['Beta', 'Both']],
    [name.toLowerCase(), 'wrong case', ['Other']],
  ] as const) {
    const made = await page.request.post('/v1/commands/templates', {
      data: {
        name: label,
        question: { command: 'custom', protocol: 'teltonika', profiles, properties: { text } },
      },
    });
    expect(made.ok(), await made.text()).toBe(true);
  }
  await page.goto('/');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const trigger = button(`Send a command to the whole group ${depot}`);
  await trigger.click();
  const choice = button(`${name} 3 of 5`);
  await expect(choice).toHaveCount(1);
  await expect(button(`${name.toLowerCase()} wrong case 1 of 5`)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('exact-menu.png'), animations: 'disabled' });
  await choice.click();
  const dialog = page.getByRole('dialog', { name, exact: true });
  await expect(dialog).not.toContainText(/synthetic alpha|synthetic beta/);
  await expect(dialog.locator('tbody tr')).toHaveText([
    'Will receive (3)',
    `${tracker('Alpha')}Remove`,
    `${tracker('Beta')}Remove`,
    `${tracker('Omit')}Remove`,
    'Won’t receive (2)',
    tracker('Both'),
    tracker('Other'),
  ]);
  await button(`Remove ${tracker('Omit')}`).click();
  await expect(button(`Add back ${tracker('Omit')}`)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('exact-preview.png'), animations: 'disabled' });
  const run = page.waitForResponse(
    (r) => r.url().endsWith('/run') && r.request().method() === 'POST',
  );
  await button('Send').click();
  const result = await run;
  expect(result.status(), await result.text()).toBe(201);
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(page.getByText('Queued for 2 units.', { exact: true })).toBeVisible();
  for (const [i, id] of ids.entries()) {
    const history = await page.request.get(`/v1/vehicles/${id}/commands`);
    const { commands } = await history.json();
    if (i < 2)
      expect(commands).toMatchObject([
        { properties: { text: i === 0 ? 'synthetic alpha' : 'synthetic beta' } },
      ]);
    else expect(commands).toEqual([]);
  }
  await page.goto('/log/audit');
  const row = page.getByRole('row').filter({ hasText: depot }).filter({ hasText: name }).first();
  await row.getByRole('cell').last().click();
  for (const [model, text] of [
    ['Alpha', 'synthetic alpha'],
    ['Beta', 'synthetic beta'],
  ] as const)
    await expect(
      page
        .getByRole('row')
        .filter({ hasText: tracker(model) })
        .filter({ hasText: name })
        .first(),
    ).toContainText(text);
  await page.screenshot({ path: testInfo.outputPath('exact-audit.png'), animations: 'disabled' });
});
