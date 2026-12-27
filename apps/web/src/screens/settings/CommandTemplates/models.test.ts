import { TEMPLATE_TITLE } from '@routly/contract';
import { expect, it } from 'vitest';
import { modelsOf } from './models';

const unit = (model: string, protocol: 'teltonika' | 'jt808' | null, expected = protocol) => ({
  model,
  protocol,
  expectedProtocol: expected,
});

it('counts the units of the protocol by model, whatever its case, and keeps chosen ones', () => {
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
  ]);
});

it('offers a model that lower-cases longer than a template takes, and not one already too long', () => {
  const model = `${'M'.repeat(119)}İ`;
  const units = [unit(model, 'teltonika'), unit('M'.repeat(121), 'teltonika')];
  expect(modelsOf(units, 'teltonika', [])).toEqual([{ name: model, count: 1 }]);
});
