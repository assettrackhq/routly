import { expect, test } from '@playwright/test';
import type {
  CommandTemplate,
  CommandTemplateRun,
  Unit,
  UnitCommand,
  UnitGroup,
} from '@routly/contract';

test('Monitoring checks, sends and selectively removes a group’s saved commands', async ({
  page,
}, testInfo) => {
  test.setTimeout(240_000);
  const units: Unit[] = [];
  let group: UnitGroup | undefined;
  let saved: CommandTemplate | undefined;
  const stamp = Date.now().toString(36);
  const name = `Group position ${stamp}`;
  const capture = async (label: string, width: 1280 | 375, theme: 'light' | 'dark') => {
    await page.emulateMedia({ colorScheme: theme });
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    await page.setViewportSize({ width, height: 900 });
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const path = testInfo.outputPath(`group-${label}-${width}-${theme}.png`);
    await page.screenshot({ path, fullPage: true });
    await testInfo.attach(`group-${label}-${width}-${theme}`, { path, contentType: 'image/png' });
  };
  try {
    for (let index = 0; index < 3; index++) {
      const made = await page.request.post('/v1/vehicles', {
        data: {
          name: `${String.fromCharCode(65 + index)} group target ${stamp}`,
          ident: String(861702000000000 + (Date.now() % 1000000) * 10 + index),
          protocol: 'jt808',
          model: index === 2 ? 'Other tracker' : 'JT tracker',
        },
      });
      expect(made.ok(), await made.text()).toBe(true);
      units.push((await made.json()) as Unit);
    }
    const madeGroup = await page.request.post('/v1/unit-groups', {
      data: { name: `Monitoring command group ${stamp}`, unitIds: units.map((unit) => unit.id) },
    });
    expect(madeGroup.ok(), await madeGroup.text()).toBe(true);
    group = (await madeGroup.json()) as UnitGroup;
    for (let index = 0; index < 10; index++) {
      const made = await page.request.post(`/v1/vehicles/${units[1]!.id}/commands`, {
        data: { name: 'reboot', properties: {} },
      });
      expect(made.status()).toBe(201);
    }
    const madeTemplate = await page.request.post('/v1/commands/templates', {
      data: {
        name,
        question: { command: 'position.request', protocol: 'jt808', profiles: ['JT tracker'] },
      },
    });
    expect(madeTemplate.ok(), await madeTemplate.text()).toBe(true);
    saved = (await madeTemplate.json()) as CommandTemplate;

    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/');
    const open = page.getByRole('button', { name: `Commands for ${group.name}` });
    await expect(open).toBeVisible();
    await expect(page.getByRole('button', { name: 'Commands for No group' })).toHaveCount(0);
    await open.click();
    await page.getByRole('button', { name: `${name} 2 of 3` }).click();
    const choice = page.getByRole('dialog', { name: `Choose targets in ${group.name}` });
    await expect(choice).toBeVisible();
    await expect(choice.locator('section')).toHaveCount(2);
    for (const unit of units)
      await expect(choice.getByRole('checkbox', { name: unit.name, exact: true })).toHaveCount(1);
    await expect(
      choice.getByRole('region', { name: 'Queued until the device can take it' }),
    ).toBeVisible();
    await expect(choice.getByText(units[2]!.name, { exact: true })).toBeVisible();
    await expect(
      choice.getByText('not JT tracker. No command was sent.', { exact: false }),
    ).toBeVisible();
    await expect(choice.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
    for (const theme of ['light', 'dark'] as const)
      for (const width of [1280, 375] as const) await capture('preview', width, theme);

    await choice.getByRole('button', { name: 'Send to 2 units', exact: true }).click();
    const check = page.getByRole('dialog', { name: `${name} on ${group.name}?` });
    await expect(check.getByText('The queue is full.', { exact: true })).toBeVisible();
    await expect(check.locator('li').filter({ hasText: '“Reboot” from' })).toHaveCount(1);
    const send = check.getByRole('button', { name: 'Send to 2 units', exact: true });
    await expect(send).toBeDisabled();
    const agreeing = check.getByRole('checkbox', { name: 'Remove only these queued commands' });
    await agreeing.nth(1).check();
    await expect(send).toBeEnabled();
    for (const theme of ['light', 'dark'] as const)
      for (const width of [1280, 375] as const) await capture('confirmation', width, theme);
    const submitted = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/commands/templates/${saved!.id}/run`) && response.ok(),
    );
    await send.click();
    const answer = (await (await submitted).json()) as CommandTemplateRun;
    expect(answer.targets.map((target) => target.compatible)).toEqual([true, true]);
    const results = page.getByRole('dialog', { name: 'Results, failed first' });
    await expect(results.getByText('Queued', { exact: true })).toHaveCount(2);
    const queuedBefore = answer.targets.filter((target) => target.state === 'queued');
    await results.getByRole('button', { name: 'Remove 2 queued' }).click();
    await page
      .getByRole('dialog', { name: 'Remove 2 queued commands?' })
      .getByRole('button', {
        name: 'Remove',
        exact: true,
      })
      .click();
    await expect(results.getByText('Removed', { exact: true })).toHaveCount(2);
    for (const theme of ['light', 'dark'] as const)
      for (const width of [1280, 375] as const) await capture('results', width, theme);
    for (const target of queuedBefore) {
      const read = await page.request.get(`/v1/vehicles/${target.unitId}/commands?pageSize=100`);
      const commands = (await read.json()) as { commands: UnitCommand[] };
      expect(commands.commands.find((command) => command.id === target.commandId)?.state).toBe(
        'cancelled',
      );
    }
    await results.getByRole('link', { name: 'Tasks' }).first().click();
    await expect(page).toHaveURL(/\/events\?unit=/);
    expect(new URL(page.url()).searchParams.get('unit')).toBe(answer.targets[0]!.unitId);
    await expect(page.getByRole('heading', { name: 'Tasks', exact: true }).first()).toBeVisible();
  } finally {
    if (saved)
      await page.request.delete(`/v1/commands/templates/${saved.id}`, {
        data: { revision: saved.revision },
      });
    if (group) await page.request.delete(`/v1/unit-groups/${group.id}`);
    for (const unit of units) await page.request.delete(`/v1/vehicles/${unit.id}`);
  }
});
