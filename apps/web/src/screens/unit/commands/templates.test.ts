import type { CommandTemplate } from '@routly/contract';
import { describe, expect, it } from 'vitest';
import type { Unit } from '@/api';
import { me } from '@/mock/fixtures/people';
import { fitsUnit, maySendTemplate } from './templates';

const saved = (command: CommandTemplate['command'], protocol: CommandTemplate['protocol']) =>
  ({
    id: 't1',
    name: 'Saved command',
    command,
    protocol,
    profiles: ['FMC tracker', 'FMB tracker'],
    properties: {},
  }) as CommandTemplate;
const unit = { protocol: 'teltonika', expectedProtocol: null, model: 'FMB tracker' } as Unit;

describe('unit command template eligibility', () => {
  it('allows a compatible owner-owned command', () => {
    expect(maySendTemplate(me, unit, saved('output.set', 'teltonika'))).toBe(true);
  });

  it('still refuses an output command to an operator and every command to a viewer', () => {
    expect(
      maySendTemplate({ ...me, role: 'operator' }, unit, saved('output.set', 'teltonika')),
    ).toBe(false);
    expect(maySendTemplate({ ...me, role: 'viewer' }, unit, saved('reboot', 'teltonika'))).toBe(
      false,
    );
  });

  it('refuses a protocol revision without hiding the saved template', () => {
    expect(maySendTemplate(me, { ...unit, protocol: 'jt808' }, saved('reboot', 'teltonika'))).toBe(
      false,
    );
    expect(maySendTemplate(me, { ...unit, protocol: null }, saved('reboot', 'teltonika'))).toBe(
      false,
    );
  });

  it('refuses a model revision without hiding the saved template', () => {
    expect(
      maySendTemplate(me, { ...unit, model: 'Other tracker' }, saved('reboot', 'teltonika')),
    ).toBe(false);
    expect(
      maySendTemplate(me, { ...unit, model: 'fmb TRACKER' }, saved('reboot', 'teltonika')),
    ).toBe(true);
    expect(maySendTemplate(me, { ...unit, model: '' }, saved('reboot', 'teltonika'))).toBe(false);
  });

  it('reads the expected protocol when none was chosen and matches only the covered model', () => {
    const chosen = saved('reboot', 'teltonika');
    expect(fitsUnit({ ...unit, protocol: null, expectedProtocol: 'teltonika' }, chosen)).toBe(true);
    expect(fitsUnit({ ...unit, model: 'Other tracker' }, chosen)).toBe(false);
    expect(fitsUnit({ ...unit, protocol: 'jt808' }, chosen)).toBe(false);
  });
});
