import { describe, expect, it } from 'vitest';
import { COMMAND_FIXTURES } from '@/api/commands.fixture';
import type { UnitCommand } from '@/api/schema';
import { COMMAND_STATUS } from '@/domain/meta';
import { askedByText, attemptsText, commandName, propertiesText, rttText } from './meta';

const STATES: Record<UnitCommand['state'], string> = {
  queued: 'Queued',
  sent: 'Sent',
  answered: 'Answered',
  failed: 'Failed',
  expired: 'Expired',
  cancelled: 'Cancelled',
};

describe('command history wording', () => {
  it('names every contract state, each with its own words and fixture', () => {
    for (const [state, label] of Object.entries(STATES) as [UnitCommand['state'], string][]) {
      expect(COMMAND_STATUS[state].label).toBe(label);
      expect(COMMAND_FIXTURES[state].state).toBe(state);
    }
    expect(new Set(Object.keys(STATES)).size).toBe(6);
    expect(new Set(Object.values(STATES)).size).toBe(6);
    // @ts-expect-error the contract has no such command state
    const unknown: UnitCommand['state'] = 'unknown';
    expect(unknown).toBe('unknown');
  });

  it('keeps unknown command and property names as they came', () => {
    expect(commandName('reboot')).toBe('Reboot');
    expect(commandName('vendor.extension' as UnitCommand['name'])).toBe('vendor.extension');
    expect(propertiesText({ text: 'AT+CSQ', vendorMode: 'raw', channels: [1, 2] })).toBe(
      'text=AT+CSQ, vendorMode=raw, channels=[1,2]',
    );
    expect(propertiesText({})).toBe('');
  });

  it('words the sender, tries and round trip in the units they arrived in', () => {
    expect(askedByText(null)).toBe('System');
    expect(askedByText('Owner One')).toBe('Owner One');
    expect(attemptsText(0)).toBe('0 tries');
    expect(attemptsText(1)).toBe('1 try');
    expect(attemptsText(3)).toBe('3 tries');
    expect(rttText(1450)).toBe('1450 ms');
  });
});
