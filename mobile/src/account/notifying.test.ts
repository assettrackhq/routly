// The alarm set is stored whole and read by the server: these tests hold every field to its plain
// value, the quiet clock to the reader's zone across clock changes, and a save to keeping edits.
import { describe, expect, it, vi } from 'vitest';
import type { Notifying } from '@/api/schema';
import {
  addMute,
  clockInstant,
  deviceZone,
  dropMute,
  isClock,
  isDay,
  isQuiet,
  isZone,
  liveMutes,
  mergeNotifying,
  muteKey,
  muteLabel,
  nightHours,
  notifyingOf,
  PLAIN_NOTIFYING,
  preparedNotifying,
  quietEmpty,
  quietOverMidnight,
  SEVERITIES,
  SEVERITY_MAX,
  SEVERITY_MIN,
  sameMute,
  saveNotifying,
  severityValue,
} from './notifying';

const overnight = { from: '22:00', to: '07:00', zone: 'UTC', letCritical: true };

describe('the plain alarm set', () => {
  it('starts somebody who never saved from the install plain values', () => {
    expect(notifyingOf(null)).toEqual(PLAIN_NOTIFYING);
    expect(notifyingOf(undefined)).toEqual(PLAIN_NOTIFYING);
    expect(PLAIN_NOTIFYING).toEqual({
      desktop: true,
      atLeast: 0,
      types: [],
      groups: [],
      quiet: null,
      mutes: [],
    });
    expect(notifyingOf({ atLeast: 4 })).toEqual({ ...PLAIN_NOTIFYING, atLeast: 4 });
  });

  it('offers every severity from 0 to 10 and clamps stray values into it', () => {
    expect(SEVERITY_MIN).toBe(0);
    expect(SEVERITY_MAX).toBe(10);
    expect(SEVERITIES).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(severityValue(-2)).toBe(0);
    expect(severityValue(4.4)).toBe(4);
    expect(severityValue(10.6)).toBe(10);
  });

  it('reads clocks, days and zones the server accepts', () => {
    expect(isClock('00:00')).toBe(true);
    expect(isClock('23:59')).toBe(true);
    expect(isClock('24:00')).toBe(false);
    expect(isClock('7:00')).toBe(false);
    expect(isDay('2026-12-27')).toBe(true);
    expect(isDay('27-12-2026')).toBe(false);
    expect(isZone('Europe/Berlin')).toBe(true);
    expect(isZone('Not/AZone')).toBe(false);
    expect(isZone(deviceZone())).toBe(true);
    expect(nightHours('Asia/Tokyo')).toEqual({
      from: '22:00',
      to: '07:00',
      zone: 'Asia/Tokyo',
      letCritical: true,
    });
  });
});

describe('quiet hours', () => {
  it('runs an ordinary window from its start up to but not including its end', () => {
    const day = { from: '09:00', to: '17:00', zone: 'UTC', letCritical: false };
    expect(isQuiet(day, new Date('2026-01-15T09:00:00Z'))).toBe(true);
    expect(isQuiet(day, new Date('2026-01-15T12:00:00Z'))).toBe(true);
    expect(isQuiet(day, new Date('2026-01-15T16:59:00Z'))).toBe(true);
    expect(isQuiet(day, new Date('2026-01-15T17:00:00Z'))).toBe(false);
    expect(isQuiet(day, new Date('2026-01-15T08:59:00Z'))).toBe(false);
  });

  it('runs an end before the start over midnight', () => {
    expect(quietOverMidnight(overnight)).toBe(true);
    expect(isQuiet(overnight, new Date('2026-01-15T21:59:00Z'))).toBe(false);
    expect(isQuiet(overnight, new Date('2026-01-15T22:00:00Z'))).toBe(true);
    expect(isQuiet(overnight, new Date('2026-01-15T23:59:00Z'))).toBe(true);
    expect(isQuiet(overnight, new Date('2026-01-16T00:00:00Z'))).toBe(true);
    expect(isQuiet(overnight, new Date('2026-01-16T06:59:00Z'))).toBe(true);
    expect(isQuiet(overnight, new Date('2026-01-16T07:00:00Z'))).toBe(false);
  });

  it('keeps no quiet hours when the two times are equal, and none at all when switched off', () => {
    const equal = { from: '22:00', to: '22:00', zone: 'UTC', letCritical: true };
    expect(quietEmpty(equal)).toBe(true);
    expect(quietOverMidnight(equal)).toBe(false);
    expect(isQuiet(equal, new Date('2026-01-15T22:00:00Z'))).toBe(false);
    expect(isQuiet(null, new Date('2026-01-15T22:00:00Z'))).toBe(false);
  });

  it('reads the clock in the quiet zone rather than the install zone', () => {
    const tokyo = { from: '09:00', to: '10:00', zone: 'Asia/Tokyo', letCritical: false };
    expect(isQuiet(tokyo, new Date('2026-01-15T00:30:00Z'))).toBe(true);
    expect(isQuiet({ ...tokyo, zone: 'UTC' }, new Date('2026-01-15T00:30:00Z'))).toBe(false);
    expect(isQuiet({ ...tokyo, zone: 'Not/AZone' }, new Date('2026-01-15T00:30:00Z'))).toBe(false);
  });

  it('follows the reader zone across the spring and autumn clock changes', () => {
    const berlin = { from: '22:00', to: '07:00', zone: 'Europe/Berlin', letCritical: true };
    // 2026-03-29 02:00 in Berlin jumps to 03:00.
    expect(isQuiet(berlin, new Date('2026-03-28T22:30:00Z'))).toBe(true);
    expect(isQuiet(berlin, new Date('2026-03-29T04:30:00Z'))).toBe(true);
    expect(isQuiet(berlin, new Date('2026-03-29T05:00:00Z'))).toBe(false);
    // 2026-10-25 03:00 in Berlin falls back to 02:00.
    expect(isQuiet(berlin, new Date('2026-10-24T22:30:00Z'))).toBe(true);
    expect(isQuiet(berlin, new Date('2026-10-25T00:30:00Z'))).toBe(true);
    expect(isQuiet(berlin, new Date('2026-10-25T01:30:00Z'))).toBe(true);
    expect(isQuiet(berlin, new Date('2026-10-25T05:59:00Z'))).toBe(true);
    expect(isQuiet(berlin, new Date('2026-10-25T06:00:00Z'))).toBe(false);
  });

  it('turns a day and a clock time into the instant that zone means', () => {
    expect(clockInstant('2026-01-15', '04:30', 'Europe/Berlin')).toBe('2026-01-15T03:30:00.000Z');
    expect(clockInstant('2026-07-15', '04:30', 'Europe/Berlin')).toBe('2026-07-15T02:30:00.000Z');
    expect(clockInstant('2026-01-15', '04:30', 'Asia/Tokyo')).toBe('2026-01-14T19:30:00.000Z');
    expect(clockInstant('2026-03-29', '04:30', 'Europe/Berlin')).toBe('2026-03-29T02:30:00.000Z');
    expect(clockInstant('2026-10-25', '02:30', 'Europe/Berlin')).toBe('2026-10-25T01:30:00.000Z');
    expect(clockInstant('2026-01-15', '04:30', 'Not/AZone')).toBeNull();
    expect(clockInstant('15-01-2026', '04:30', 'UTC')).toBeNull();
    expect(clockInstant('2026-01-15', '25:00', 'UTC')).toBeNull();
  });
});

describe('mutes', () => {
  const now = new Date('2026-01-15T12:00:00Z');
  const unitOnly = { unitId: 'u1', type: null, until: null };
  const typeOnly = { unitId: null, type: 'overspeed', until: null };
  const both = { unitId: 'u1', type: 'overspeed', until: '2026-01-16T00:00:00.000Z' };
  const everything = { unitId: null, type: null, until: null };

  it('keeps only mutes that have not reached their end', () => {
    const ended = { unitId: 'u2', type: null, until: '2026-01-15T12:00:00.000Z' };
    const later = { unitId: 'u3', type: null, until: '2026-01-15T12:00:01.000Z' };
    expect(liveMutes([unitOnly, ended, later], now)).toEqual([unitOnly, later]);
  });

  it('keeps one mute per target, where asking again moves its end', () => {
    const first = { unitId: 'u1', type: null, until: null };
    const again = { unitId: 'u1', type: null, until: '2026-01-17T00:00:00.000Z' };
    expect(sameMute(first, again)).toBe(true);
    expect(sameMute(unitOnly, typeOnly)).toBe(false);
    expect(muteKey(unitOnly)).toBe('u1:*');
    expect(muteKey(everything)).toBe('*:*');
    const list = addMute([first, typeOnly], again);
    expect(list).toEqual([typeOnly, again]);
  });

  it('takes off only the target asked for', () => {
    expect(dropMute([unitOnly, typeOnly, both], both)).toEqual([unitOnly, typeOnly]);
    expect(dropMute([unitOnly, typeOnly], everything)).toEqual([unitOnly, typeOnly]);
  });

  it('names what a mute covers from the names the screen knows', () => {
    const unit = (id: string) => (id === 'u1' ? 'Truck 1' : id);
    const type = (name: string) => (name === 'overspeed' ? 'Speeding' : name);
    expect(muteLabel(both, unit, type)).toBe('Speeding on Truck 1');
    expect(muteLabel(unitOnly, unit, type)).toBe('Truck 1');
    expect(muteLabel(typeOnly, unit, type)).toBe('Speeding');
    expect(muteLabel(everything, unit, type)).toBe('Everything');
  });
});

const previous: Notifying = {
  desktop: true,
  atLeast: 3,
  types: ['overspeed'],
  groups: [],
  quiet: overnight,
  mutes: [
    { unitId: 'u1', type: null, until: null },
    { unitId: null, type: 'fatigue', until: '2026-02-01T00:00:00.000Z' },
  ],
};

describe('saving the whole set', () => {
  it('lays only the person edits over the answer reloaded from the server', () => {
    const held: Notifying = {
      ...previous,
      atLeast: 8,
      mutes: [
        { unitId: null, type: 'fatigue', until: '2026-03-01T00:00:00.000Z' },
        { unitId: null, type: null, until: '2026-01-20T00:00:00.000Z' },
      ],
    };
    const fresh: Notifying = {
      desktop: false,
      atLeast: 5,
      types: ['overspeed', 'fatigue'],
      groups: ['g1'],
      quiet: { from: '23:00', to: '06:00', zone: 'Europe/Berlin', letCritical: false },
      mutes: [
        { unitId: 'u1', type: null, until: null },
        { unitId: 'u2', type: 'door', until: null },
        { unitId: null, type: 'fatigue', until: '2026-02-01T00:00:00.000Z' },
      ],
    };
    expect(mergeNotifying(previous, held, fresh)).toEqual({
      desktop: false,
      atLeast: 8,
      types: ['overspeed', 'fatigue'],
      groups: ['g1'],
      quiet: fresh.quiet,
      mutes: [
        // The server's new unit mute survives, the unit the person removed stays removed.
        { unitId: 'u2', type: 'door', until: null },
        // The person's new end for a mute they changed wins over the server's copy.
        { unitId: null, type: 'fatigue', until: '2026-03-01T00:00:00.000Z' },
        { unitId: null, type: null, until: '2026-01-20T00:00:00.000Z' },
      ],
    });
  });

  it('keeps an edited field even when the server still holds the old value', () => {
    const fresh = { ...previous, desktop: false, types: ['fatigue'], groups: ['g2'] };
    const held = { ...previous, types: [] };
    expect(mergeNotifying(previous, held, fresh)).toEqual({
      ...fresh,
      // Clearing the chosen types is the person's edit, while the untouched switch takes the server's.
      desktop: false,
      types: [],
    });
  });

  it('drops mutes whose end has passed from the set it writes', () => {
    const now = new Date('2026-03-15T00:00:00Z');
    const result = preparedNotifying(previous, previous, previous, now);
    expect(result).toEqual({
      ...previous,
      mutes: [{ unitId: 'u1', type: null, until: null }],
    });
  });

  it('reloads before writing so a change made elsewhere survives beside the edits', async () => {
    const reload = vi.fn(async () => ({
      notifying: { ...previous, groups: ['g9'], desktop: false } as Notifying,
    }));
    const send = vi.fn(async (_body: Notifying) => ({ ok: true }));
    const held = { ...previous, atLeast: 9 };
    const saved = await saveNotifying(previous, held, reload, send, new Date('2026-01-01T00:00Z'));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({
      desktop: false,
      atLeast: 9,
      types: ['overspeed'],
      groups: ['g9'],
      quiet: overnight,
      mutes: [
        { unitId: 'u1', type: null, until: null },
        { unitId: null, type: 'fatigue', until: '2026-02-01T00:00:00.000Z' },
      ],
    });
    expect(saved).toEqual(send.mock.calls[0]?.[0]);
  });

  it('still carries the whole held set when the reload is offline, and reports a refused write', async () => {
    const reload = vi.fn(async () => {
      throw new Error('offline');
    });
    const success = vi.fn(async () => ({ ok: true }));
    const held = { ...previous, atLeast: 7 };
    const now = new Date('2026-01-01T00:00:00Z');
    expect(await saveNotifying(previous, held, reload, success, now)).toEqual(held);
    expect(success).toHaveBeenCalledWith(held);

    const refused = vi.fn(async () => null);
    expect(await saveNotifying(previous, held, reload, refused, now)).toBeNull();
    expect(refused).toHaveBeenCalledWith(held);
  });
});
