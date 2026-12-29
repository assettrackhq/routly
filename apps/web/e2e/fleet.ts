// A small fleet for monitoring tests: one tracker without a camera on the line, one camera unit
// online, and one offline unit. The demo fleet is all cameras, so its answer is changed here.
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
