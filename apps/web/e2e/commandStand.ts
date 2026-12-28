// Saved commands for the first unit of the stand, answered by the test, so nothing is sent to a device.
import { expect, type Page, type Route } from '@playwright/test';
import type { CommandTemplateRun, Units } from '@routly/contract';
import { read } from './read.ts';

/** The button that answers a command's question with yes. */
export const go = /^(Send|Queue)$/;

/** A complete contract answer for one saved command sent to one unit. */
export function runAnswer(
  unit: Units['vehicles'][number],
  template: { id: string; name: string },
  state: NonNullable<CommandTemplateRun['targets'][number]['state']> = 'queued',
): CommandTemplateRun {
  const protocol = unit.protocol ?? unit.expectedProtocol ?? 'jt808';
  return {
    id: `run-${template.id}`,
    templateId: template.id,
    templateName: template.name,
    templateRevision: 3,
    groupId: null,
    unitIds: [unit.id],
    actorId: null,
    actorName: null,
    command: 'config.get',
    protocol,
    profiles: [unit.model],
    properties: { keys: ['0x0029'] },
    createdAt: '2026-01-15T10:00:00.000Z',
    targets: [
      {
        unitId: unit.id,
        unitName: unit.name,
        protocol,
        compatible: true,
        commandId: null,
        state,
        reply: null,
        error: null,
        refusal: null,
      },
    ],
  };
}

/** Two saved commands that fit the first unit, on two pages, and one for another model; a run waits
 *  in `runs` until the test answers it. */
export async function stand(page: Page) {
  const { vehicles } = await read<Units>(page, '/v1/vehicles');
  const unit = vehicles[0]!;
  const runs: Route[] = [];
  const saved = (id: string, name: string, profile = unit.model) => ({
    id,
    name,
    profiles: [profile],
    command: 'config.get',
    properties: { keys: ['0x0029'] },
    protocol: unit.protocol ?? unit.expectedProtocol,
    revision: 3,
    ownerId: null,
    ownerName: null,
    createdBy: null,
    createdByName: null,
    createdAt: '2026-01-15T10:00:00.000Z',
    updatedAt: '2026-01-15T10:00:00.000Z',
  });
  await page.route('**/v1/commands/templates/*/run', (route) => void runs.push(route));
  await page.route('**/v1/commands/templates?*', (route) => {
    const second = route.request().url().includes('&page=2');
    return route.fulfill({
      json: {
        templates: second
          ? [saved('b', 'Second')]
          : [saved('a', 'First'), saved('x', 'Another model', 'no such model')],
        total: 3,
        page: second ? 2 : 1,
        pageSize: 2,
      },
    });
  });
  const send = (name: string) =>
    page.getByRole('button', { name: new RegExp(`^${name} — (Send|Queue)$`) });
  const ask = async (name: string) => {
    await send(name).click();
    const check = page.getByRole('dialog', { name: `${name} on ${unit.name}?` });
    await expect(check).toBeVisible();
    return check;
  };
  return { unit, runs, send, ask, pane: `/?unit=${unit.id}&module=commands` };
}
