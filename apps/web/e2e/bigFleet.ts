// A fleet too large to draw whole, answered in place of the stand's: 2000 units and 60 groups, each
// unit in three of them, so the grouped list is 6000 lines long.
import type { Page } from '@playwright/test';
import type { UnitGroups, Units } from '@routly/contract';
import { read } from './read.ts';

export const FLEET = { units: 2000, groups: 60 };

/** Answers the fleet and its groups. A change to `vehicles` is in the next answer. */
export async function bigFleet(page: Page) {
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  const answer: Units = {
    vehicles: Array.from({ length: FLEET.units }, (_, i) => ({
      ...vehicles[i % vehicles.length]!,
      id: `big-${i}`,
      name: `Unit ${String(i).padStart(4, '0')}`,
      address: `${i} Main St, Miami`,
      openEvents: i % 4,
      // Long enough ago that the words for it do not change while a test watches the lines.
      lastSeenAt: new Date(Date.now() - 10 * 24 * 3_600_000).toISOString(),
    })),
  };
  const groups: UnitGroups['groups'] = Array.from({ length: FLEET.groups }, (_, g) => ({
    id: `group-${g}`,
    name: `Group ${String(g).padStart(2, '0')}`,
    unitIds: answer.vehicles.filter((_, i) => (g - (i % 60) + 60) % 20 === 0).map((u) => u.id),
    createdAt: new Date(0).toISOString(),
  }));
  await page.route('**/v1/vehicles', (route) => route.fulfill({ json: answer }));
  await page.route('**/v1/unit-groups', (route) => route.fulfill({ json: { groups } }));
  return answer;
}
