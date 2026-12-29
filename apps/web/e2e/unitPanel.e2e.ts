// The one panel of a unit on Monitoring: the tab it opens on, the ways back to the list, and what
// stays on every tab. No camera is asked for a picture here.
import { expect, type Locator, type Page, test } from '@playwright/test';
import type { Units } from '@routly/contract';
import { fleet, noLive, panelOf } from './fleet.ts';
import { line } from './line.ts';
import { read } from './read.ts';

type Unit = Units['vehicles'][number];

const summaryOf = (panel: Locator, unit: Unit) => {
  const where =
    unit.address ?? `${unit.position.latitude.toFixed(5)}, ${unit.position.longitude.toFixed(5)}`;
  return {
    where,
    summary: panel.locator('div').filter({ hasText: where }).filter({ hasText: unit.name }).last(),
  };
};

const markerOf = (page: Page, name: string) =>
  page
    .locator('.maplibregl-marker')
    .and(page.getByRole('button', { name: `Select ${name}`, exact: true }));

async function pick(page: Page, unit: Unit) {
  await line(page, unit.name).getByRole('button', { name: unit.name, exact: true }).click();
  const panel = panelOf(page, unit);
  await expect(panel).toBeVisible();
  return panel;
}

async function pickMarker(page: Page, unit: Unit) {
  const marker = markerOf(page, unit.name);
  // The map draws its marks once its style has come over the network.
  await expect(marker).toBeAttached({ timeout: 20_000 });
  await marker.dispatchEvent('click');
}

test.beforeEach(({ page }) => noLive(page));

test('picking a unit in the list opens Info, and Back, the arrow and Escape all leave', async ({
  page,
}) => {
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  const unit = vehicles[0]!;
  await page.goto('/');

  const checkOpen = async () => {
    const panel = await pick(page, unit);
    const info = panel.getByRole('button', { name: 'Info', exact: true });
    await expect(info).toHaveAttribute('aria-pressed', 'true');
    await expect(panel.getByText('Position', { exact: true })).toBeVisible();
    await expect(page).not.toHaveURL(/module=/);
    return panel;
  };

  await checkOpen();
  await page.goBack();
  await expect(page).not.toHaveURL(/unit=/);
  await expect(line(page, unit.name)).toBeVisible();

  const panel = await checkOpen();
  await panel.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).not.toHaveURL(/unit=/);
  await expect(line(page, unit.name)).toBeVisible();

  await checkOpen();
  await page.keyboard.press('Escape');
  await expect(page).not.toHaveURL(/unit=/);
  await expect(line(page, unit.name)).toBeVisible();
});

test('picking a unit on the map opens Info too', async ({ page }) => {
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  const unit = vehicles[0]!;
  await page.goto('/');
  await pickMarker(page, unit);

  const panel = panelOf(page, unit);
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Info', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(panel.getByText('Position', { exact: true })).toBeVisible();
  await expect(page).not.toHaveURL(/module=/);
  await page.goBack();
  await expect(page).not.toHaveURL(/unit=/);
  await expect(line(page, unit.name)).toBeVisible();
});

test('pressing Timeline then browser Back shows Info again, and a second Back the list', async ({
  page,
}) => {
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  const unit = vehicles[0]!;
  await page.goto('/');
  const panel = await pick(page, unit);
  await panel.getByRole('button', { name: 'Info', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'Info', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await panel.getByRole('button', { name: 'Timeline', exact: true }).click();
  await expect(page).toHaveURL(/module=timeline/);
  await expect(panel.getByRole('button', { name: 'Timeline', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await page.goBack();
  await expect(page).not.toHaveURL(/module=/);
  await expect(panel.getByRole('button', { name: 'Info', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.goBack();
  await expect(page).not.toHaveURL(/unit=/);
  await expect(line(page, unit.name)).toBeVisible();
});

test('the first visible tab opens with no module in the address and no write on the wire', async ({
  page,
}) => {
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  const unit = vehicles[0]!;
  const writes: string[] = [];
  const live: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/v1/live/')) live.push(path);
    if (request.method() !== 'GET' && path.startsWith('/v1/'))
      writes.push(`${request.method()} ${path}`);
  });
  // The browser writes its look once on a new session; keep that out of the pick's traffic.
  await page.route('**/v1/auth/me', async (route) => {
    const answer = await route.fetch();
    const json = await answer.json();
    await route.fulfill({ response: answer, json: { ...json, appearance: null } });
  });
  await page.route('**/v1/auth/appearance', (route) => route.fulfill({ json: {} }));

  const open = async (rows: string) => {
    await page.addInitScript((value) => localStorage.setItem('fs.card.rows', value), rows);
    const settled = page.waitForResponse(
      (response) =>
        response.url().endsWith('/v1/auth/appearance') && response.request().method() === 'PUT',
    );
    await page.goto('/');
    await expect(line(page, unit.name)).toBeVisible();
    await settled;
    writes.length = 0;
    live.length = 0;
    await line(page, unit.name).getByRole('button', { name: unit.name, exact: true }).click();
    const panel = panelOf(page, unit);
    await expect(panel).toBeVisible();
    await expect(page).not.toHaveURL(/module=/);
    return panel;
  };

  {
    const panel = await open('info:0,commands:1,timeline:1,video:1');
    await expect(panel.getByRole('button', { name: 'Commands', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(panel.getByRole('heading', { name: 'History' })).toBeVisible();
    expect(writes).toEqual([]);
  }

  {
    const panel = await open('video:1,info:1,timeline:1,commands:1');
    await expect(panel.getByRole('button', { name: 'Video', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(panel.locator('[data-segment="history"]')).toBeVisible();
    expect(writes).toEqual([]);
    expect(live).toEqual([]);
  }

  {
    const panel = await open('info:0,timeline:0,video:0,commands:0');
    await expect(panel.getByRole('navigation', { name: 'Path' })).toBeVisible();
    await expect(panel.locator('[data-segment]')).toHaveCount(0);
    await expect(panel.getByText('Position', { exact: true })).toHaveCount(0);
    await expect(panel.getByRole('heading', { name: 'History' })).toHaveCount(0);
    const { where } = summaryOf(panel, unit);
    await expect(panel.getByText(where, { exact: true }).first()).toBeVisible();
  }
});

test('another unit keeps the open tab, or falls back to Info when it has no camera', async ({
  page,
}) => {
  const { tracker, camera } = await fleet(page);
  await page.goto('/');
  const cameraPanel = await pick(page, camera);
  await cameraPanel.getByRole('button', { name: 'Timeline', exact: true }).click();
  await expect(cameraPanel.getByRole('button', { name: 'Timeline', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await pickMarker(page, tracker);
  const trackerPanel = panelOf(page, tracker);
  await expect(trackerPanel).toBeVisible();
  await expect(trackerPanel.getByRole('button', { name: 'Timeline', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await page.goBack();
  await expect(cameraPanel).toBeVisible();
  await expect(cameraPanel.getByRole('button', { name: 'Timeline', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await cameraPanel.getByRole('button', { name: 'Video', exact: true }).click();
  await expect(cameraPanel.getByRole('button', { name: 'Video', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await pickMarker(page, tracker);
  await expect(trackerPanel).toBeVisible();
  await expect(page).not.toHaveURL(/module=/);
  await expect(trackerPanel.getByRole('button', { name: 'Info', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('the summary and More stay on every tab, and More lists the checkboxes', async ({ page }) => {
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  const unit = vehicles[0]!;
  await page.goto(`/?unit=${unit.id}`);
  const panel = panelOf(page, unit);
  const more = panel.getByRole('button', { name: 'More', exact: true });
  const { where, summary } = summaryOf(panel, unit);
  const names = ['Info', 'Timeline', 'Video', 'Commands'];

  for (const name of names) {
    await panel.getByRole('button', { name, exact: true }).click();
    await expect(panel.getByRole('button', { name, exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(panel.getByText(where, { exact: true }).first()).toBeVisible();
    await expect(summary.locator('span[title]').first()).toBeVisible();
    await expect(more).toBeVisible();

    await more.click();
    for (const box of names) await expect(page.getByRole('checkbox', { name: box })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('checkbox')).toHaveCount(0);
  }
});

test('editing hides the strip and content, and Escape leaves the unit open', async ({ page }) => {
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  const unit = vehicles[0]!;
  await page.goto(`/?unit=${unit.id}`);
  const panel = panelOf(page, unit);
  await panel.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('button', { name: 'Edit chips' }).click();
  await expect(panel.locator('[data-segment]')).toHaveCount(0);
  await expect(panel.locator('[data-row]').first()).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(panel.locator('[data-row]')).toHaveCount(0);
  await expect(panel.locator('[data-segment]').first()).toBeVisible();
  await expect(panel).toBeVisible();
  await expect(page).toHaveURL(/unit=/);
});

test('hiding the open tab opens the next, and showing it again keeps the open one', async ({
  page,
}) => {
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  const unit = vehicles[0]!;
  await page.goto(`/?unit=${unit.id}`);
  const panel = panelOf(page, unit);
  const more = panel.getByRole('button', { name: 'More', exact: true });
  await expect(panel.getByRole('button', { name: 'Info', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await more.click();
  await page.getByRole('checkbox', { name: 'Info' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Info', exact: true })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Timeline', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await more.click();
  await page.getByRole('checkbox', { name: 'Info' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Info', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await expect(panel.getByRole('button', { name: 'Timeline', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});
