import { expect, it } from 'vitest';
import { unitCommandSendBody } from './commands.js';
import { commandTemplateRunBody, newCommandTemplate, TEMPLATE_MODELS } from './commandTemplates.js';
import { coversModel } from './plain/unitModels.js';
import { parseTemplateQuestion } from './templateQuestion.js';

const base = {
  name: 'Switch',
  question: { command: 'output.set', protocol: 'teltonika', profiles: ['FMB'] },
};

it('derives complete template questions from the existing unit command union', () => {
  const complete = { ...base, question: { ...base.question, properties: { index: 4, on: false } } };
  expect(newCommandTemplate.parse(complete)).toEqual(complete);
  expect(newCommandTemplate.safeParse(base).success).toBe(false);
  expect(
    parseTemplateQuestion({ ...base.question, properties: { text: 'buried under name' } }),
  ).toMatchObject({ error: expect.any(String) });
  for (const command of ['reboot', 'position.request', 'custom', 'config.get', 'config.set'])
    expect(newCommandTemplate.shape.question.safeParse({ ...base.question, command }).success).toBe(
      ['reboot', 'position.request'].includes(command),
    );
});

it('keeps protocol validation at the transport and returns a capability error', () => {
  expect(
    newCommandTemplate.shape.question.safeParse({
      command: 'reboot',
      protocol: 'howen',
      profiles: ['Recorder'],
    }).success,
  ).toBe(false);
  expect(
    parseTemplateQuestion({
      ...base.question,
      properties: { index: 1, on: true },
      protocol: 'jt808',
    }),
  ).toMatchObject({ error: expect.stringContaining('not output.set') });
});

it('covers one to fifty models, each named once whatever its case', () => {
  const parse = (profiles: unknown) =>
    newCommandTemplate.shape.question.safeParse({
      command: 'reboot',
      protocol: 'teltonika',
      profiles,
    });
  expect(parse([' FMB920 ', 'FMC130']).data).toMatchObject({ profiles: ['FMB920', 'FMC130'] });
  const many = Array.from({ length: TEMPLATE_MODELS + 1 }, (_, i) => `M${i}`);
  expect(parse(many.slice(1)).success).toBe(true);
  for (const wrong of [[], [' '], ['FMB920', 'fmb920 '], many, 'FMB920', undefined])
    expect(parse(wrong).success).toBe(false);
  expect(coversModel(['FMB920', 'FMC130'], ' fmc130 ')).toBe(true);
  expect(coversModel(['FMB920'], '')).toBe(false);
});

it('leaves the group size limit to the install rather than the contract', () => {
  const ids = Array.from({ length: 300 }, (_, index) => `unit-${index}`);
  const run = (expectedRemovals: unknown, checkedUnitIds: unknown = ids) =>
    commandTemplateRunBody.safeParse({
      kind: 'group',
      groupId: 'g',
      revision: 1,
      checkedUnitIds,
      expectedRemovals,
    });
  const full = Object.fromEntries(ids.map((id) => [id, ids]));
  expect(run(full).success).toBe(true);
  expect(run({ [ids[0]!]: ids }).success).toBe(true);
  expect(run({}, ids).success).toBe(true);
  expect(unitCommandSendBody.safeParse({ name: 'reboot', expectedRemovals: ids }).success).toBe(
    true,
  );
});
