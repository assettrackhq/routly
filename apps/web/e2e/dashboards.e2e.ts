import { expect, test } from '@playwright/test';
import type { Dashboard } from '@routly/contract';

test('many dashboard tabs scroll in the toolbar at phone width', async ({ page }) => {
  const made: Dashboard[] = [];
  try {
    for (let i = 0; i < 8; i++) {
      const res = await page.request.post('/v1/dashboards', {
        data: {
          name: `Overflow board ${i} — west depot weekly fuel`,
          definition: { cards: [] },
        },
      });
      made.push((await res.json()) as Dashboard);
    }
    const first = made[0];
    if (!first) throw new Error('a dashboard was made');
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/dashboards/${first.id}`);
    const tab = page.getByRole('button', { name: first.name, exact: true });
    await expect(tab).toBeVisible();
    // The strip is the tab's own box: it must fit the toolbar's width and scroll inside it,
    // rather than hold its content width and push the page sideways.
    const fit = await tab.locator('..').evaluate((strip) => {
      const box = strip.getBoundingClientRect();
      const row = strip.parentElement?.getBoundingClientRect();
      return {
        width: box.width,
        scroll: strip.scrollWidth,
        client: strip.clientWidth,
        row: row?.width ?? 0,
        page: document.documentElement.scrollWidth,
        view: window.innerWidth,
      };
    });
    expect(fit.scroll).toBeGreaterThan(fit.client);
    expect(fit.width).toBeLessThanOrEqual(fit.row);
    expect(fit.page).toBeLessThanOrEqual(fit.view);
  } finally {
    for (const board of made) await page.request.delete(`/v1/dashboards/${board.id}`);
  }
});

test('a dashboard is made from a template', async ({ page }) => {
  await page.goto('/dashboards/templates');
  const made = page.waitForResponse((r) => r.request().method() === 'POST' && r.ok());
  await page.getByRole('button', { name: 'Use it' }).first().click();
  const { id, name } = (await (await made).json()) as Dashboard;

  await expect(page).toHaveURL(new RegExp(`/dashboards/${id}(\\?|$)`));
  await expect(page.getByText(name).first()).toBeVisible();
});

test('a save over a newer version is refused, keeps the draft and reloads the server copy', async ({
  page,
}) => {
  const made = await page.request.post('/v1/dashboards', {
    data: { name: 'Shared board', definition: { cards: [] } },
  });
  const created = (await made.json()) as Dashboard;
  try {
    await page.goto(`/dashboards/${created.id}`);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    const name = page.getByRole('textbox', { name: 'Name', exact: true });
    await name.fill('My draft');
    // Somebody else saves the same board while this draft is open.
    const theirs = await page.request.patch(`/v1/dashboards/${created.id}`, {
      data: { name: 'Theirs', version: created.version },
    });
    expect(theirs.ok()).toBe(true);

    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('changed since you opened it');
    await expect(name).toHaveValue('My draft');

    await page.getByRole('button', { name: 'Reload', exact: true }).click();
    await expect(name).toHaveValue('Theirs');
    await expect(page.getByRole('button', { name: 'Reload', exact: true })).toBeHidden();

    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeHidden();
  } finally {
    await page.request.delete(`/v1/dashboards/${created.id}`);
  }
});

test('a reload after a refused save takes the stored parameters, and the next save keeps them', async ({
  page,
}) => {
  const made = await page.request.post('/v1/dashboards', {
    data: { name: 'Weekly board', definition: { parameters: { range: '7d' }, cards: [] } },
  });
  const created = (await made.json()) as Dashboard;
  try {
    await page.goto(`/dashboards/${created.id}`);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    const parameters = { range: '30d', groupBy: 'week' };
    const theirs = await page.request.patch(`/v1/dashboards/${created.id}`, {
      data: {
        name: 'Monthly board',
        definition: { parameters, cards: [] },
        version: created.version,
      },
    });
    expect(theirs.ok()).toBe(true);

    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('button', { name: 'Reload', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(
      'Monthly board',
    );

    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeHidden();
    const stored = await page.request.get(`/v1/dashboards/${created.id}`);
    expect(((await stored.json()) as Dashboard).definition.parameters).toEqual(parameters);
  } finally {
    await page.request.delete(`/v1/dashboards/${created.id}`);
  }
});
