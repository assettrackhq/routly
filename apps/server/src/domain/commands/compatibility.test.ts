import { expect, it } from 'vitest';
import { compatibility } from './templateRuns.js';

const unit = (model: string) => ({
  id: 'u',
  name: 'Van 12',
  protocol: 'teltonika' as const,
  expectedProtocol: null,
  model,
});
const ask = (model: string, profiles: string[]) =>
  compatibility(unit(model), 'reboot', 'teltonika', profiles);

it('takes a unit of any model the template covers and names them all to another', () => {
  expect(ask(' fmc130 ', ['FMB920', 'FMC130'])).toBeNull();
  expect(ask('FMB140', ['FMB920'])).toBe(
    'Van 12 is model FMB140, not FMB920. No command was sent.',
  );
  expect(ask('', ['FMB920', 'FMC130', 'FMM003'])).toBe(
    'Van 12 is model (not recorded), not FMB920, FMC130, or FMM003. No command was sent.',
  );
});
