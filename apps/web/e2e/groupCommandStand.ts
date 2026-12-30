// The stand for the group command browser tests: three units of one group and stubbed answers.
import type { Page } from '@playwright/test';
import type {
  CommandTemplateCheck,
  CommandTemplateRun,
  UnitCommand,
  Units,
} from '@routly/contract';
import { read } from './read.ts';

const AT = '2026-01-15T10:00:00.000Z';

const command = (over: Partial<UnitCommand>): UnitCommand => ({
  id: 'old',
  vehicleId: 'unit',
  name: 'config.get',
  properties: { keys: ['0x0029'] },
  state: 'queued',
  attempts: 0,
  askedBy: 'Sam Rivera',
  template: { id: 't0', name: 'Read settings' },
  group: null,
  removedBy: null,
  reply: null,
  error: null,
  createdAt: AT,
  expiresAt: null,
  sentAt: null,
  answeredAt: null,
  rttMs: null,
  ...over,
});

export async function stand(page: Page) {
  const real = (await read<Units>(page, '/v1/vehicles')).vehicles.slice(0, 3);
  const [first, second, third] = real.map((unit, i) => ({
    ...unit,
    name: ['Van North', 'Truck Middle', 'Van South'][i]!,
    model: i === 2 ? 'JC450' : 'JC400P',
    protocol: 'jt808' as const,
    expectedProtocol: 'jt808' as const,
    connected: i !== 1,
    openEvents: [4, 0, 2][i]!,
  }));
  const vehicles = [first!, second!, third!];
  const group = {
    id: 'g1',
    name: 'North depot',
    unitIds: vehicles.map((unit) => unit.id),
    createdAt: AT,
  };
  const template = {
    id: 'group-restart',
    name: 'Restart after service',
    command: 'reboot',
    protocol: 'jt808',
    profiles: ['JC400P'],
    properties: {},
    revision: 3,
    ownerId: null,
    ownerName: null,
    createdBy: null,
    createdByName: null,
    createdAt: AT,
    updatedAt: AT,
    selection: 'preview',
    canTake: 2,
  };
  const removed = command({ vehicleId: second.id });
  const reason = 'Model JC450, not JC400P';
  const refusal = `${third.name} is model JC450, not JC400P. No command was sent.`;
  const check: CommandTemplateCheck = {
    templateId: template.id,
    templateName: template.name,
    templateRevision: template.revision,
    groupId: group.id,
    command: 'reboot',
    protocol: 'jt808',
    profiles: ['JC400P'],
    properties: {},
    receivesNow: [
      {
        unitId: first.id,
        unitName: first.name,
        protocol: 'jt808',
        speed: 0,
        refusal: null,
        removed: [],
        replaced: [],
      },
    ],
    queued: [
      {
        unitId: second.id,
        unitName: second.name,
        protocol: 'jt808',
        speed: 0,
        refusal: null,
        removed: [removed],
        replaced: [],
      },
    ],
    refused: [
      {
        unitId: third.id,
        unitName: third.name,
        protocol: 'jt808',
        speed: 0,
        refusal: reason,
        removed: [],
        replaced: [],
      },
    ],
  };
  const run: CommandTemplateRun = {
    id: 'run-1',
    templateId: template.id,
    templateName: template.name,
    templateRevision: template.revision,
    groupId: group.id,
    unitIds: vehicles.map((unit) => unit.id),
    actorId: 'owner',
    actorName: 'Owner',
    command: 'reboot',
    protocol: 'jt808',
    profiles: ['JC400P'],
    properties: {},
    createdAt: AT,
    targets: [
      {
        unitId: first.id,
        unitName: first.name,
        protocol: 'jt808',
        compatible: true,
        commandId: 'cmd-queued',
        state: 'queued',
        reply: null,
        error: null,
        refusal: null,
      },
      {
        unitId: third.id,
        unitName: third.name,
        protocol: 'jt808',
        compatible: false,
        commandId: null,
        state: null,
        reply: null,
        error: null,
        refusal,
      },
      {
        unitId: second.id,
        unitName: second.name,
        protocol: 'jt808',
        compatible: true,
        commandId: 'cmd-failed',
        state: 'failed',
        reply: null,
        error: 'No answer after 3 tries',
        refusal: null,
      },
    ],
  };
  const initialTargets = structuredClone(run.targets);
  const cancelled: string[] = [];
  let checked: unknown = null;
  let sent: unknown = null;
  let reads = 0;
  const settle = (unitId: string, patch: Partial<CommandTemplateRun['targets'][number]>) => {
    for (const target of run.targets) {
      if (target.unitId === unitId) Object.assign(target, patch);
    }
  };
  await page.route('**/v1/auth/me', async (route) => {
    const answer = await route.fetch();
    const json = await answer.json();
    await route.fulfill({ response: answer, json: { ...json, appearance: null } });
  });
  await page.route('**/v1/vehicles', (route) => route.fulfill({ json: { vehicles } }));
  await page.route('**/v1/unit-groups', (route) => route.fulfill({ json: { groups: [group] } }));
  await page.route('**/v1/unit-groups/g1/command-templates?byName=1', (route) =>
    route.fulfill({ json: { templates: [template], units: vehicles.length } }),
  );
  await page.route('**/v1/commands/templates/group-restart/check', (route) => {
    checked = route.request().postDataJSON();
    return route.fulfill({ json: check });
  });
  await page.route('**/v1/commands/templates/group-restart/run', (route) => {
    sent = route.request().postDataJSON();
    run.targets = structuredClone(initialTargets);
    return route.fulfill({ status: 201, json: run });
  });
  await page.route('**/v1/commands/templates/results/run-1', (route) => {
    reads += 1;
    return route.fulfill({ json: run });
  });
  await page.route('**/v1/vehicles/*/commands/*/cancel', (route) => {
    cancelled.push(route.request().url());
    const unitId = new URL(route.request().url()).pathname.split('/')[3] ?? '';
    settle(unitId, { state: 'cancelled' });
    return route.fulfill({
      json: command({
        id: 'cmd-queued',
        vehicleId: unitId,
        state: 'cancelled',
        removedBy: 'Owner',
        template: { id: template.id, name: template.name },
        group: { id: group.id, name: group.name },
      }),
    });
  });
  return {
    vehicles,
    group,
    template,
    reason,
    checked: () => checked,
    refreshName: () => {
      for (const unit of check.refused) unit.unitName = 'Van South refreshed';
    },
    sent: () => sent,
    cancelled,
    reads: () => reads,
    answer: (unitId: string, patch: Partial<CommandTemplateRun['targets'][number]>) =>
      settle(unitId, patch),
  };
}
