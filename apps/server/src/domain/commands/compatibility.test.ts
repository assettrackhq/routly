import { expect, it } from 'vitest';
import { compatibility, refusalSentence } from './templateDecision.js';

const unit = (model: string) => ({
  id: 'u',
  name: 'Van 12',
  protocol: 'teltonika' as const,
  expectedProtocol: null,
  model,
  connected: false,
});
const ask = (model: string, profiles: string[]) =>
  compatibility(unit(model), 'reboot', 'teltonika', profiles);

it('takes a unit of any model the template covers and gives a short reason for another', () => {
  expect(ask(' fmc130 ', ['FMB920', 'FMC130'])).toBeNull();
  expect(ask('FMB140', ['FMB920'])).toBe('Model FMB140, not FMB920');
  expect(ask('', ['FMB920', 'FMC130', 'FMM003'])).toBe(
    'Model (not recorded), not FMB920, FMC130, or FMM003',
  );
});

it('builds the stored sentence from the same reason without changing what runs and audits say', () => {
  expect(refusalSentence('Van 12', 'Model FMB140, not FMB920')).toBe(
    'Van 12 is model FMB140, not FMB920. No command was sent.',
  );
  expect(refusalSentence('Van 12', 'Speaks jt808, not teltonika')).toBe(
    'Van 12 speaks jt808, not teltonika. No command was sent.',
  );
  expect(refusalSentence('Van 12', 'Expects jt808, which does not take reboot')).toBe(
    'Van 12 expects jt808, which does not take reboot. No command was sent.',
  );
});
