import { expect, test } from '@playwright/test';
import type { EventDetails, EventPage, UnitGroups } from '@routly/contract';
import { read } from './read.ts';

test('an event opens with its clip ready to play', async ({ page }) => {
  const { events } = await read<EventPage>(page, '/v1/events?pageSize=50');
  let filmed: string | undefined;
  for (const { event } of events) {
    const details = await read<EventDetails>(page, `/v1/events/${event.id}`);
    if (details.media.some((clip) => clip.status === 'ready')) {
      filmed = event.id;
      break;
    }
  }
  expect(filmed, 'the demo fleet files some events with a clip').toBeDefined();

  await page.goto(`/events/${filmed}`);
  const video = page.locator('video').first();
  await expect(video).toBeVisible();
  /// HAVE_METADATA: the file was served and the browser read it as a video.
  await expect
    .poll(() => video.evaluate((el: HTMLVideoElement) => el.readyState))
    .toBeGreaterThan(0);
});

test('a task is resolved from its card', async ({ page }) => {
  const { events } = await read<EventPage>(page, '/v1/events?pageSize=50');
  /// The demo board arrives worked, but always with a few cards in review or waiting on action.
  const card = events.find(({ event }) => event.reviewStatus !== 'done')?.event;
  expect(card, 'the demo board leaves some cards open').toBeDefined();

  await page.goto(`/events?open=${card?.id}`);
  await page.getByRole('button', { name: 'Resolve', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Reopen', exact: true })).toBeVisible();
  await expect
    .poll(async () => (await read<EventDetails>(page, `/v1/events/${card?.id}`)).event.reviewStatus)
    .toBe('done');
});

test('the Tasks page filters by a unit group at desk and phone widths', async ({
  page,
}, testInfo) => {
  const { groups } = await read<UnitGroups>(page, '/v1/unit-groups');
  let picked: UnitGroups['groups'][number] | null = null;
  for (const group of groups) {
    const answer = await read<EventPage>(
      page,
      `/v1/events?groups=${encodeURIComponent(group.id)}&pageSize=1`,
    );
    if (answer.total > 0) {
      picked = group;
      break;
    }
  }
  expect(picked, 'the demo fleet has a group with tasks').not.toBeNull();
  for (const width of [1280, 375] as const) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/events?groups=${encodeURIComponent(picked!.id)}`);
    await expect(
      page.getByRole('button', { name: `Remove ${picked!.name}`, exact: true }),
    ).toBeVisible();
    const path = testInfo.outputPath(`tasks-group-${width}.png`);
    await page.screenshot({ path, fullPage: true, animations: 'disabled' });
    await testInfo.attach(`tasks-group-${width}`, { path, contentType: 'image/png' });
  }
});
