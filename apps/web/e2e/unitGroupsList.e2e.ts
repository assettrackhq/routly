// Monitoring's list by unit group in a real browser. The units and groups are answered here, so nothing
// on the shared stand changes, and what another test makes meanwhile is not among them.
import { expect, type Page, test } from '@playwright/test';
import type { Units } from '@routly/contract';
import { read } from './read.ts';

const group = (id: string, name: string, unitIds: string[]) => ({
  id,
  name,
  unitIds,
  createdAt: new Date(0).toISOString(),
});

// The map draws no tiles: they are not what is checked.
test.beforeEach(({ page }) =>
  page.route('**/style.json', (route) =>
    route.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
  ),
);

/** The first unit is in both groups, the second in the second, the third in none. */
async function grouped(page: Page) {
  const vehicles = (await read<Units>(page, '/v1/vehicles')).vehicles.slice(0, 3);
  const [a, b, c] = vehicles.map((unit) => unit.name) as [string, string, string];
  const [first, second] = vehicles.map((unit) => unit.id) as [string, string];
  const groups = [
    group('g1', 'North depot', [first]),
    group('g2', 'Vans', [first, second]),
    group('quiet', 'Quiet depot', []),
  ];
  await page.route('**/v1/vehicles', (route) => route.fulfill({ json: { vehicles } }));
  await page.route('**/v1/unit-groups', (route) => route.fulfill({ json: { groups } }));
  return { vehicles, groups, a, b, c };
}

/** The lines of the pane's lists, by the list's name; the flat list has none. */
const lists = (page: Page) =>
  page
    .locator('section ul')
    .evaluateAll((all) =>
      all.map((ul) => [
        ul.getAttribute('aria-label'),
        ...[...ul.querySelectorAll('li')].map(
          (li) => li.querySelector('button[aria-current]')?.textContent ?? '',
        ),
      ]),
    );
const head = (page: Page, name: string) =>
  page.getByRole('heading', { level: 3 }).getByRole('button', { name: new RegExp(`^${name}`) });
const menu = (page: Page) => page.getByRole('button', { name: 'Settings', exact: true }).last();
const row = (page: Page, name: string) =>
  page.getByRole('dialog').getByRole('button', { name: new RegExp(`^${name} \\d+$`) });
/** Every unit the map has a mark for, also one under a mark for several. */
const marks = (page: Page) =>
  page.locator('.maplibregl-marker').evaluateAll((all) =>
    all
      .map((el) => /^Select (.*)$/.exec(el.getAttribute('aria-label') ?? '')?.[1])
      .filter(Boolean)
      .sort(),
  );

test('a unit is under each of its groups, those in none come last, and a fold is remembered', async ({
  page,
}) => {
  const { a, b, c } = await grouped(page);
  await page.goto('/');
  await expect
    .poll(() => lists(page))
    .toEqual([['North depot', a], ['Vans', a, b], ['Quiet depot'], ['No group', c]]);
  await expect(head(page, 'Vans')).toHaveAccessibleName('Vans 2 units');

  await head(page, 'Vans').press('Enter');
  await expect(head(page, 'Vans')).toHaveAttribute('aria-expanded', 'false');
  await expect
    .poll(() => lists(page))
    .toEqual([['North depot', a], ['Quiet depot'], ['No group', c]]);
  await page.reload();
  await expect(head(page, 'Vans')).toHaveAttribute('aria-expanded', 'false');

  // Also after a unit was opened and closed.
  await page.getByRole('listitem').getByRole('button', { name: a, exact: true }).click();
  await expect(head(page, 'Vans')).toBeHidden();
  await page
    .getByRole('navigation', { name: 'Path' })
    .getByRole('button', { name: 'Units' })
    .click();
  await expect(head(page, 'Vans')).toHaveAttribute('aria-expanded', 'false');

  // A search opens what it finds, whatever the folds, and draws nothing else.
  await page.getByRole('button', { name: 'Find a unit' }).click();
  await page.getByRole('searchbox').or(page.getByRole('textbox')).fill(b);
  await expect.poll(() => lists(page)).toEqual([['Vans', b]]);
  await expect(head(page, 'Vans')).toHaveAccessibleName('Vans 1 unit');
  await expect(head(page, 'Vans')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(head(page, 'Vans')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('listitem').filter({ hasText: c })).toBeVisible();
});

test('a picked group narrows the list and the map to the same units, and All units brings them back', async ({
  page,
}) => {
  const { vehicles, a, b } = await grouped(page);
  const all = vehicles.map((unit) => unit.name);
  await page.goto('/');
  await expect.poll(() => marks(page)).toEqual([...all].sort());

  await menu(page).click();
  await expect(row(page, 'All units')).toHaveAttribute('aria-pressed', 'true');
  await row(page, 'Vans').click();
  await expect(page).toHaveURL(/[?&]group=g2(&|$)/);
  await expect(page.getByRole('region', { name: 'Vans' })).toBeVisible();
  await expect.poll(() => lists(page)).toEqual([['Vans', a, b]]);
  await expect.poll(() => marks(page)).toEqual([a, b].sort());

  await page.reload();
  await expect.poll(() => lists(page)).toEqual([['Vans', a, b]]);
  await menu(page).click();
  await row(page, 'Quiet depot').click();
  await expect(head(page, 'Quiet depot')).toHaveAccessibleName('Quiet depot 0 units');
  await expect.poll(() => lists(page)).toEqual([['Quiet depot']]);
  await expect.poll(() => marks(page)).toEqual([]);
  await expect(page.getByText('No units yet')).toHaveCount(0);
  await menu(page).click();
  await row(page, 'All units').click();
  await expect(page).not.toHaveURL(/group=/);
  await expect(page.getByRole('region', { name: 'Units' })).toBeVisible();
  await expect.poll(() => marks(page)).toEqual([...all].sort());
  await expect(head(page, 'North depot')).toBeVisible();
});

test('the list is flat with the switch off, which is remembered, and without groups there is no switch', async ({
  page,
}) => {
  const { vehicles } = await grouped(page);
  const flat = [[null, ...vehicles.map((unit) => unit.name)]];
  const group = page.getByRole('switch', { name: 'Group the list' });
  await page.goto('/');
  await menu(page).click();
  await expect(group).toBeChecked();
  await group.click();
  // The menu stays open under a switch.
  await expect(group).not.toBeChecked();
  await expect.poll(() => lists(page)).toEqual(flat);
  await page.reload();
  await expect.poll(() => lists(page)).toEqual(flat);
  await menu(page).click();
  await group.click();
  await expect(head(page, 'Vans')).toBeVisible();

  await page.route('**/v1/unit-groups', (route) => route.fulfill({ json: { groups: [] } }));
  await page.reload();
  await expect.poll(() => lists(page)).toEqual(flat);
  await menu(page).click();
  await expect(row(page, 'All units')).toBeVisible();
  await expect(group).toHaveCount(0);
});

test('groups that failed leave every unit in a flat list, with a way to ask again', async ({
  page,
}) => {
  const { vehicles, groups } = await grouped(page);
  await page.unroute('**/v1/unit-groups');
  let failing = true;
  await page.route('**/v1/unit-groups', (route) =>
    failing
      ? route.fulfill({ status: 500, json: { error: 'the groups are not there' } })
      : route.fulfill({ json: { groups } }),
  );
  await page.goto('/?group=g1');
  await expect(page.getByText('the groups are not there')).toBeVisible();
  await expect.poll(() => lists(page)).toEqual([[null, ...vehicles.map((unit) => unit.name)]]);
  failing = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('region', { name: 'North depot' })).toBeVisible();
  await expect(page.getByText('the groups are not there')).toHaveCount(0);
});

test('a unit put in a group from its card is under it in the list at once', async ({ page }) => {
  const { vehicles, groups, b } = await grouped(page);
  const second = vehicles[1]!.id;
  await page.route('**/v1/unit-groups/g1/units/*', (route) => {
    groups[0]!.unitIds.push(second);
    return route.fulfill({ json: groups[0] });
  });
  await page.goto(`/?unit=${second}`);
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('button', { name: 'Unit groups' }).click();
  await page.getByRole('checkbox', { name: 'North depot' }).click();
  await expect(page.getByRole('checkbox', { name: 'North depot' })).toBeChecked();
  await page.keyboard.press('Escape');
  await page
    .getByRole('navigation', { name: 'Path' })
    .getByRole('button', { name: 'Units' })
    .click();
  await expect(
    page.getByRole('list', { name: 'North depot' }).getByRole('button', { name: b, exact: true }),
  ).toBeVisible();
});

const FLEET = { units: 2000, groups: 60 };

/** A fleet too large to draw whole, every unit with a camera online and in three of the groups. */
async function bigFleet(page: Page) {
  const real = (await read<Units>(page, '/v1/vehicles')).vehicles;
  const vehicles = Array.from({ length: FLEET.units }, (_, i) => ({
    ...real[i % real.length]!,
    id: `big-${i}`,
    name: `Unit ${String(i).padStart(4, '0')}`,
    connected: true,
    cameraChannels: 2,
  }));
  const groups = Array.from({ length: FLEET.groups }, (_, g) => {
    const members = vehicles.filter((_, i) => i % 20 === g % 20);
    return group(
      `group-${g}`,
      `Group ${g}`,
      members.map((unit) => unit.id),
    );
  });
  await page.route('**/v1/vehicles', (route) => route.fulfill({ json: { vehicles } }));
  await page.route('**/v1/unit-groups', (route) => route.fulfill({ json: { groups } }));
}

test('a fleet of thousands draws only the lines near the view, and every one can be reached', async ({
  page,
}) => {
  test.slow();
  // No badges, so a line is one stop of Tab.
  await page.addInitScript(() => localStorage.setItem('fs.list.badges', '[]'));
  await bigFleet(page);
  const name = `Group ${FLEET.groups - 1}`;
  const count = (FLEET.units * 3) / FLEET.groups;
  const at = (place: number) =>
    page.getByRole('list', { name }).locator(`li[aria-posinset="${place}"]`);
  // The last line is always drawn, so the one before it tells whether the list followed the scroll.
  const toEnd = async () => {
    const first = page.getByRole('listitem').first();
    await expect(first).toBeInViewport();
    await first.evaluate((item) => {
      let box = item.parentElement;
      while (box && getComputedStyle(box).overflowY !== 'auto') box = box.parentElement;
      if (!box || box.scrollHeight <= box.clientHeight) throw new Error('No scrollable fleet list');
      box.scrollTop = box.scrollHeight;
    });
    for (const place of [count - 1, count]) await expect(at(place)).toBeInViewport();
    expect(await page.locator('section li').count()).toBeLessThan(80);
  };
  await page.goto('/');
  await toEnd();

  // Mounted again together with what it scrolls in.
  const fold = (label: string) =>
    page.getByRole('region', { name: 'Units' }).getByRole('button', { name: label, exact: true });
  await fold('Fold').click();
  await expect(page.locator('section li')).toHaveCount(0);
  await fold('Unfold').click();
  await toEnd();
  for (const view of ['Live', 'Map']) {
    await page.getByRole('button', { name: view, exact: true }).click();
    await expect(page).toHaveURL(view === 'Live' ? /view=live/ : /\/$/);
    await toEnd();
  }

  // Tab goes on from line to line, past what was drawn when it started, and back from below.
  const focused = () => page.evaluate(() => document.activeElement?.closest('li')?.ariaPosInSet);
  // The header's task count and lightning button are controls of their own before the lines.
  await page
    .getByRole('button', { name: /^Send a command to the whole group / })
    .last()
    .focus();
  await page.keyboard.press('Tab');
  await expect.poll(focused).toBe('1');
  for (let press = 1; press < 30; press++) await page.keyboard.press('Tab');
  await expect.poll(focused).toBe('30');
  await page.getByRole('separator', { name: 'Resize the pane' }).focus();
  await page.keyboard.press('Shift+Tab');
  await expect.poll(focused).toBe(String(count));
});
