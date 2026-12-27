import { expect, test } from '@playwright/test';
import type { CommandTemplateRun, UnitGroup, Units } from '@routly/contract';

test('a model is taken as typed, by keyboard, and a long one stays on a phone screen', async ({
  page,
}) => {
  const models = ['JC400P', 'Renault Master', 'JC450'];
  await page.route('**/v1/vehicles', async (route) => {
    const answer = await route.fetch();
    const json = (await answer.json()) as Units;
    const vehicles = json.vehicles.map((unit, i) => ({
      ...unit,
      protocol: 'jt808',
      model: models[i % models.length],
    }));
    await route.fulfill({ response: answer, json: { ...json, vehicles } });
  });
  await page.setViewportSize({ width: 375, height: 900 });
  await page.goto('/settings/templates/commands/new');
  const field = page.getByRole('button', { name: 'Device models', exact: true });
  const search = page.getByRole('textbox', { name: 'Search or type a model…', exact: true });
  const chip = (name: string) => page.getByRole('button', { name: `Remove ${name}`, exact: true });
  await field.press('Enter');
  await expect(page.getByRole('button', { name: /^JC400P/ })).toBeVisible();
  for (const typed of ['JC400', 'Renault Maste']) {
    await search.fill(typed);
    await search.press('Enter');
    await expect(chip(typed)).toBeVisible();
  }
  await expect(chip('JC400P')).toHaveCount(0);
  await expect(chip('Renault Master')).toHaveCount(0);
  await search.fill('jc450');
  await search.press('Enter');
  await expect(chip('JC450')).toBeVisible();
  await search.fill('Renault Maste');
  await search.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(chip('Renault Master')).toBeVisible();
  await search.fill('');
  await search.press('Escape');
  // The closing list gives the focus back a moment later.
  await expect(field).toBeFocused();

  await chip('JC450').press('Enter');
  await expect(chip('Renault Master')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(field).toBeFocused();

  for (const length of [30, 45, 120]) {
    const long = 'M'.repeat(length);
    await field.press('Enter');
    await search.fill(long);
    await search.press('Enter');
    await search.press('Escape');
    const cross = await chip(long).locator('svg').boundingBox();
    expect(cross!.x + cross!.width).toBeLessThan(375 - 16);
    await chip(long).locator('svg').click();
    await expect(chip(long)).toHaveCount(0);
  }
});

/** Evidence is captured in CI; the same scenario also proves the real HTTP integration. */
test('command templates edit, run on one unit and keep a partial group result', async ({
  page,
}, testInfo) => {
  test.slow();
  page.setDefaultTimeout(testInfo.project.timeout);
  const stamp = Date.now().toString(36);
  const name = `Output template ${stamp}`;
  const units: Units['vehicles'] = [];
  let group: UnitGroup | undefined;
  let templateId: string | undefined;
  let revision = 1;
  const capture = async (label: string, width: 1280 | 375) => {
    await page.setViewportSize({ width, height: 900 });
    const path = testInfo.outputPath(`command-templates-${width}-${label}.png`);
    await page.screenshot({ path, fullPage: true });
    await testInfo.attach(`command-templates-${width}-${label}`, {
      path,
      contentType: 'image/png',
    });
  };
  const choose = async (label: string, option: string) => {
    await page.getByRole('combobox', { name: label, exact: true }).click();
    const item = page.getByRole('option', { name: option, exact: true });
    await expect(item).toBeVisible();
    await item.click();
  };
  try {
    await page.goto('/settings/templates/commands/new');
    await page.getByRole('textbox', { name: 'Name', exact: true }).fill(name);
    await choose('Device protocol', 'teltonika');
    await choose('Command name', 'Switch output');
    await expect(page.getByText('Choose at least one model.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    // Neither model has a unit yet, so both are typed, from the keyboard alone.
    await page.getByRole('button', { name: 'Device models', exact: true }).press('Enter');
    const model = page.getByRole('textbox', { name: 'Search or type a model…', exact: true });
    await expect(model).toBeFocused();
    await model.fill('FMB tracker');
    await model.press('Enter');
    await model.fill('FMC tracker');
    await model.press('Enter');
    await capture('models', 1280);
    await capture('models', 375);
    await model.press('Escape');
    await expect(model).toHaveCount(0);
    await capture('create', 1280);
    await capture('create', 375);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page).toHaveURL(/\/settings\/templates\/commands\/(?!new$)[^/]+$/);
    templateId = page.url().split('/').at(-1);
    if (!templateId) throw new Error('The new template has no id');
    await page.reload();
    await page.getByRole('button', { name: 'Remove FMC tracker', exact: true }).click();
    await expect(
      page.getByRole('button', { name: 'Remove FMB tracker', exact: true }),
    ).toBeVisible();
    await page.getByRole('textbox', { name: 'Name', exact: true }).fill(`${name} revised`);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    revision += 1;
    await expect(page.getByText('Revision: 2', { exact: false })).toBeVisible();
    // One model alone, as every template saved before had, opens and stays as it was.
    await page.reload();
    await expect(page.getByRole('button', { name: /^Remove / })).toHaveText('FMB tracker');
    await capture('edit', 1280);
    await capture('edit', 375);

    for (let index = 0; index < 5; index++) {
      const incompatible = index === 0;
      const made = await page.request.post('/v1/vehicles', {
        data: {
          name: incompatible ? `Profile refusal ${stamp}` : `Teltonika target ${stamp} ${index}`,
          ident: String(861702000000000 + (Date.now() % 1000000) * 10 + index),
          protocol: 'teltonika',
          model: incompatible ? 'Other tracker' : 'FMB tracker',
        },
      });
      expect(made.ok(), await made.text()).toBe(true);
      units.push((await made.json()) as Units['vehicles'][number]);
    }
    const madeGroup = await page.request.post('/v1/unit-groups', {
      data: { name: `Output group ${stamp}`, unitIds: units.map((unit) => unit.id) },
    });
    expect(madeGroup.ok(), await madeGroup.text()).toBe(true);
    group = (await madeGroup.json()) as UnitGroup;

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/units/${units[0].id}?tab=commands`);
    await expect(page.getByText('No template fits its model.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send command', exact: true })).toBeDisabled();
    await capture('single-unit-profile-refusal', 1280);
    await capture('single-unit-profile-refusal', 375);

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/units/${units[1].id}?tab=commands`);
    await page.getByRole('button', { name: 'Send command', exact: true }).click();
    await page.getByRole('button', { name: `${name} revised — Queue`, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: /^Switch output/ });
    await dialog.getByRole('textbox').fill(units[1].name);
    const single = page.waitForResponse((response) =>
      response.url().endsWith(`/commands/templates/${templateId}/run`),
    );
    await dialog.getByRole('button', { name: 'Queue', exact: true }).click();
    expect(((await (await single).json()) as CommandTemplateRun).targets).toHaveLength(1);
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('1 of 10 waiting', { exact: true })).toBeVisible();
    await capture('single-unit-result', 1280);
    await capture('single-unit-result', 375);

    await page.goto(`/settings/templates/commands/${templateId}`);
    await page.getByRole('button', { name: 'Run template', exact: true }).click();
    const groupDialog = page.getByRole('dialog', { name: 'Run the saved command?' });
    await groupDialog.getByRole('combobox', { name: 'Target', exact: true }).click();
    await page.getByRole('option', { name: 'Unit group', exact: true }).click();
    await groupDialog.getByRole('combobox', { name: 'Unit group', exact: true }).click();
    await page.getByRole('option', { name: group.name, exact: true }).click();
    await groupDialog.getByRole('button', { name: 'Run template', exact: true }).click();
    await expect(groupDialog).toHaveCount(0);
    const outcome = page.getByRole('region', { name: `${name} revised · revision ${revision}` });
    await expect(outcome.getByText('5', { exact: false }).first()).toBeVisible();
    await expect(outcome.getByText(`Profile refusal ${stamp}`, { exact: true })).toBeVisible();
    await expect(outcome.getByText('Refused', { exact: true })).toBeVisible();
    await expect(outcome.getByText('No command was sent', { exact: false })).toBeVisible();
    await expect(outcome.getByText('Queued', { exact: true })).toHaveCount(4);
    await capture('partial-group', 1280);
    await capture('partial-group', 375);
    const retry = outcome.getByRole('button', { name: 'Try again', exact: true });
    await retry.click();
    await expect(retry).toBeEnabled();
    await capture('refreshed-group', 1280);
    await capture('refreshed-group', 375);
  } finally {
    if (templateId) {
      await page.request.delete(`/v1/commands/templates/${templateId}`, { data: { revision } });
    }
    if (group) await page.request.delete(`/v1/unit-groups/${group.id}`);
    for (const unit of units) await page.request.delete(`/v1/vehicles/${unit.id}`);
  }
});
