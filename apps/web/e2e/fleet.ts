// What the monitoring tests share: a unit's panel, a stand that starts no camera, and a small fleet:
// one tracker without a camera on the line, one camera unit online, and one offline unit. The demo
// fleet is all cameras, so its answer is changed here.
import type { Page } from '@playwright/test';
import type { Units } from '@routly/contract';
import { read } from './read.ts';

export type Fleet = Record<'tracker' | 'camera' | 'quiet', Units['vehicles'][number]>;

/** The first unit has no camera and is on the line, the second has one online, the third offline. */
export async function fleet(page: Page): Promise<Fleet> {
  const answer = await read<Units>(page, '/v1/vehicles');
  const [first, second, third] = answer.vehicles;
  const tracker = { ...first, connected: true, cameraChannels: null, channels: [] };
  const camera = { ...second, connected: true };
  const quiet = { ...third, connected: false };
  await page.route('**/v1/vehicles', (route) =>
    route.fulfill({ json: { ...answer, vehicles: [tracker, camera, quiet] } }),
  );
  return { tracker, camera, quiet };
}

export const panelOf = (page: Page, unit: Units['vehicles'][number]) =>
  page.getByRole('region', { name: unit.name, exact: true });

/** Refuses every live order, so no camera is started. */
export const noLive = (page: Page) =>
  page.route('**/v1/live/**', (route) =>
    route.fulfill({ status: 503, json: { error: 'no camera is started in this test' } }),
  );
