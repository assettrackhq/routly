import { TEMPLATE_TITLE } from '@routly/contract';
import { expect, it } from 'vitest';
import { modelsOf } from './models';

const unit = (model: string, protocol: 'teltonika' | 'jt808' | null, expected = protocol) => ({
  model,
  protocol,
  expectedProtocol: expected,
});

it('counts the units of the protocol by model, keeps chosen ones, and adds the catalogue', () => {
  const units = [
    unit('FMB920', 'teltonika'),
    unit(' fmb920 ', null, 'teltonika'),
    unit('FMC130', 'teltonika'),
    unit('FMC130', 'jt808', 'teltonika'),
    unit('', 'teltonika'),
    unit('M'.repeat(TEMPLATE_TITLE + 1), 'teltonika'),
  ];
  expect(modelsOf(units, 'teltonika', ['Fmb920', 'FMM003'])).toEqual([
    { name: 'Fmb920', count: 2 },
    { name: 'FMC130', count: 1 },
    { name: 'FMM003', count: 0 },
    { name: 'Teltonika FMB130', count: 0 },
    { name: 'Teltonika FMC640', count: 0 },
    { name: 'Teltonika FMC650', count: 0 },
  ]);
});

it('offers no catalogue entry for a protocol the catalogue holds no device of', () => {
  expect(modelsOf([], 'jt808', [])).toEqual([]);
  expect(modelsOf([], 'jt808', ['EH26'])).toEqual([{ name: 'EH26', count: 0 }]);
  const units = [unit('Streamax Bus camera', 'jt808'), unit('EH26', 'jt808')];
  expect(modelsOf(units, 'jt808', [])).toEqual([{ name: 'EH26', count: 1 }]);
  expect(modelsOf(units, 'jt808', ['Streamax Bus camera'])[1]).toEqual({
    name: 'Streamax Bus camera',
    count: 0,
  });
});

it('offers a model that lower-cases longer than a template takes, and not one already too long', () => {
  const model = `${'M'.repeat(119)}İ`;
  const units = [unit(model, 'teltonika'), unit('M'.repeat(121), 'teltonika')];
  expect(modelsOf(units, 'teltonika', [])).toEqual([
    { name: model, count: 1 },
    { name: 'Teltonika FMB130', count: 0 },
    { name: 'Teltonika FMB920', count: 0 },
    { name: 'Teltonika FMC130', count: 0 },
    { name: 'Teltonika FMC640', count: 0 },
    { name: 'Teltonika FMC650', count: 0 },
  ]);
});
