// How a unit's panel on Monitoring sits in short and phone windows, and how its open tab looks.
import { expect, test } from '@playwright/test';
import type { Units } from '@routly/contract';
import { noLive, panelOf } from './fleet.ts';
import { read } from './read.ts';

test.beforeEach(({ page }) => noLive(page));

test('Timeline and Video keep a tall inner list inside the panel in short and phone windows', async ({
  page,
}) => {
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  const unit = vehicles[0]!;
  for (const viewport of [
    { width: 1280, height: 480 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    for (const name of ['Timeline', 'Video'] as const) {
      await page.goto(`/?unit=${unit.id}`);
      const panel = panelOf(page, unit);
      await expect(panel).toBeVisible();
      await panel.getByRole('button', { name, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`module=${name.toLowerCase()}`));

      const scroller = panel.locator('div.overflow-y-auto').first();
      const inner = panel.locator('div.overflow-y-auto').nth(1);
      await expect(inner).toBeVisible();
      // 22.5rem at least, but never more than the body leaves under the strip.
      const room = await scroller.evaluate((el) => {
        const strip = el.querySelector('div.sticky')!;
        const content = strip.nextElementSibling!.getBoundingClientRect().height;
        return { content, most: el.clientHeight - strip.getBoundingClientRect().height };
      });
      const at = `${name} at ${viewport.width}px`;
      expect(room.content, at).toBeGreaterThanOrEqual(Math.min(360, room.most) - 1);
      expect(room.content, at).toBeLessThanOrEqual(room.most + 1);

      await scroller.evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
      await expect
        .poll(() =>
          scroller.evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 1),
        )
        .toBe(true);

      const strip = panel.locator('div.sticky.top-0').first();
      const [panelBox, scrollerBox, innerNow, stripBox, scrollTop] = await Promise.all([
        panel.boundingBox(),
        scroller.boundingBox(),
        inner.boundingBox(),
        strip.boundingBox(),
        scroller.evaluate((el) => el.scrollTop),
      ]);
      expect(panelBox, `${name} panel at ${viewport.width}px`).not.toBeNull();
      expect(scrollerBox, `${name} scroller at ${viewport.width}px`).not.toBeNull();
      expect(innerNow, `${name} inner list after scroll`).not.toBeNull();
      expect(stripBox, `${name} strip at ${viewport.width}px`).not.toBeNull();
      expect(innerNow!.y + innerNow!.height, `${name} inner bottom`).toBeLessThanOrEqual(
        panelBox!.y + panelBox!.height + 1,
      );
      await expect(strip).toBeVisible();
      expect(stripBox!.y).toBeGreaterThanOrEqual(scrollerBox!.y - 1);
      expect(stripBox!.y + stripBox!.height).toBeLessThanOrEqual(
        scrollerBox!.y + scrollerBox!.height + 1,
      );
      if (scrollTop > 0) expect(Math.abs(stripBox!.y - scrollerBox!.y)).toBeLessThanOrEqual(2);
    }
  }
});

test('keyboard focus on the selected tab wears the accent-foreground outline in both themes', async ({
  page,
}) => {
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  const unit = vehicles[0]!;
  await page.goto(`/?unit=${unit.id}`);
  const panel = panelOf(page, unit);
  const target = panel.locator('[data-segment="info"]');
  await expect(target).toHaveAttribute('aria-pressed', 'true');

  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((next) => {
      document.documentElement.dataset.theme = next;
    }, theme);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

    await panel.getByRole('button', { name: 'More', exact: true }).focus();
    let reached = false;
    for (let step = 0; step < 40; step++) {
      await page.keyboard.press('Tab');
      if (await target.evaluate((el) => el === document.activeElement)) {
        reached = true;
        break;
      }
    }
    expect(reached).toBe(true);
    await expect(target).toBeFocused();

    // Polled: the outline's colour eases in with the label's.
    await expect
      .poll(() =>
        target.evaluate((el) => {
          const style = getComputedStyle(el);
          const pill = el.parentElement!.querySelector('span[aria-hidden]')!;
          const tokens = document.createElement('span');
          tokens.style.cssText = 'color: var(--accent-foreground); background: var(--accent)';
          document.body.append(tokens);
          const { color, backgroundColor } = getComputedStyle(tokens);
          tokens.remove();
          return {
            ringed: el.matches(':focus-visible') && style.outlineWidth === '2px',
            ink: style.outlineColor === color && style.color === color,
            filled: getComputedStyle(pill).backgroundColor === backgroundColor,
          };
        }),
      )
      .toEqual({ ringed: true, ink: true, filled: true });
  }
});
