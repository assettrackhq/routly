import { describe, expect, it } from 'vitest';
import { COMMANDS_BY_PROTOCOL } from '../commands.js';
import {
  catalogueEntryOf,
  catalogueModels,
  coversModel,
  type FleetModel,
  modelChoices,
  modelKey,
  UNIT_MODELS,
  unitModelName,
} from './unitModels.js';

describe('the catalogue', () => {
  it('names each model once and keeps every protocol an entry declares', () => {
    const ids = UNIT_MODELS.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    const names = UNIT_MODELS.map((entry) => modelKey(unitModelName(entry)));
    expect(new Set(names).size).toBe(names.length);
    for (const entry of UNIT_MODELS) {
      expect(['jt808', 'teltonika', 'n9m']).toContain(entry.protocol);
    }
  });

  it('never reads a brand as a protocol: one brand names entries on different protocols', () => {
    const streamax = UNIT_MODELS.filter((entry) => entry.brand === 'Streamax');
    expect(new Set(streamax.map((entry) => entry.protocol))).toEqual(new Set(['n9m', 'jt808']));
    expect(streamax.find((entry) => entry.protocol === 'jt808')?.profile).toBe('streamax-bus');
  });

  it('keeps commands with the protocol, never with a brand or model', () => {
    /// A Streamax model on the N9M protocol takes no more than the protocol does.
    for (const entry of UNIT_MODELS) {
      expect(Object.keys(COMMANDS_BY_PROTOCOL)).toContain(entry.protocol);
    }
    expect(COMMANDS_BY_PROTOCOL.n9m).toEqual([]);
    const n9m = UNIT_MODELS.find((entry) => entry.protocol === 'n9m');
    expect(n9m?.note).toContain('no commands');
  });

  it('distinguishes a model from a family and names the profile a variant needs', () => {
    const fmc640 = catalogueEntryOf(' fmc640 ');
    expect(fmc640).toMatchObject({ kind: 'model', protocol: 'teltonika', profile: 'fmc6xx' });
    const family = catalogueEntryOf('Teltonika Other FMB/FMC Tracker');
    expect(family).toMatchObject({ kind: 'family', profile: null });
    expect(catalogueEntryOf('Unlisted model')).toBeNull();
  });

  it('searches by brand or model, and narrows to one protocol when asked', () => {
    expect(catalogueModels('teltonika', 'fmc').map(unitModelName)).toContain('Teltonika FMC640');
    expect(catalogueModels('teltonika', 'streamax')).toEqual([]);
    expect(catalogueModels(null, 'streamax').map((entry) => entry.protocol)).toContain('jt808');
    expect(catalogueModels('n9m', '  n9m ').map(unitModelName)).toEqual(['Streamax N9M']);
  });
});

describe('an exact command match', () => {
  it('matches a model whatever its case and spacing, and nothing it is the start of', () => {
    expect(coversModel(['FMB920', 'FMC130'], ' fmc130 ')).toBe(true);
    expect(coversModel(['FMC130'], 'FMC1300')).toBe(false);
    expect(coversModel(['FMB920'], '')).toBe(false);
  });
});

describe('modelChoices', () => {
  it('offers the catalogue of the protocol when the fleet is empty', () => {
    const choices = modelChoices({ protocol: 'teltonika', fleet: [] });
    expect(choices.map((one) => one.name)).toEqual([
      'Teltonika FMB130',
      'Teltonika FMB920',
      'Teltonika FMC130',
      'Teltonika FMC640',
      'Teltonika FMC650',
      'Teltonika Other FMB/FMC tracker',
    ]);
    expect(choices.every((one) => one.count === 0 && one.entry)).toBe(true);
  });

  it('keeps a fleet spelling, counts its units, and does not drop an unlisted or chosen name', () => {
    const choices = modelChoices({
      protocol: 'teltonika',
      fleet: [
        { model: 'fmb920', protocol: 'teltonika' },
        { model: 'FMB920', expectedProtocol: 'teltonika' },
        { model: 'FMB920', protocol: null },
        { model: 'Cargo 7', protocol: 'teltonika' },
        { model: '', protocol: 'teltonika' },
      ],
      chosen: ['fmc130', 'Custom rig'],
    });
    expect(choices.find((one) => one.name === 'fmb920')).toEqual({
      name: 'fmb920',
      count: 2,
      entry: expect.objectContaining({ id: 'teltonika-fmb920' }),
    });
    expect(choices.find((one) => one.name === 'fmc130')).toEqual({
      name: 'fmc130',
      count: 0,
      entry: expect.objectContaining({ id: 'teltonika-fmc130' }),
    });
    expect(choices.find((one) => one.name === 'Cargo 7')).toEqual({
      name: 'Cargo 7',
      count: 1,
      entry: null,
    });
    expect(choices.find((one) => one.name === 'Custom rig')).toEqual({
      name: 'Custom rig',
      count: 0,
      entry: null,
    });
    /// A catalogue entry a choice already names is not listed a second time.
    expect(choices.some((one) => one.name === 'Teltonika FMC130')).toBe(false);
    expect(choices.some((one) => one.name === 'Teltonika FMB920')).toBe(false);
    expect(choices.filter((one) => one.name === 'Teltonika FMC640')).toHaveLength(1);
  });

  it('offers only devices when exact names are matched, and no families otherwise', () => {
    const devices = modelChoices({ protocol: 'teltonika', fleet: [], kinds: ['model'] });
    expect(devices.map((one) => one.name)).toEqual([
      'Teltonika FMB130',
      'Teltonika FMB920',
      'Teltonika FMC130',
      'Teltonika FMC640',
      'Teltonika FMC650',
    ]);
    expect(devices.every((one) => one.entry?.kind === 'model')).toBe(true);
    const families = modelChoices({ protocol: 'n9m', fleet: [] });
    expect(families.map((one) => one.name)).toEqual(['Streamax AD Plus', 'Streamax N9M']);
    expect(families.some((one) => one.entry?.kind === 'family')).toBe(true);
    const fleet = [{ model: 'Streamax Bus camera', protocol: 'jt808' }];
    const exact = { protocol: 'jt808', fleet, kinds: ['model'] as const };
    expect(modelChoices(exact)).toEqual([]);
    expect(modelChoices({ ...exact, chosen: ['Streamax Bus camera'] })[0]?.count).toBe(0);
  });

  it('splits units by the protocol they actually joined, whatever their model says', () => {
    const fleetUnits: FleetModel[] = [
      { model: 'Streamax Bus camera', protocol: 'jt808' },
      { model: 'Streamax N9M', protocol: 'n9m' },
      { model: 'Streamax N9M', expectedProtocol: 'n9m' },
    ];
    const bus = modelChoices({ protocol: 'jt808', fleet: fleetUnits });
    expect(bus.filter((one) => one.name === 'Streamax Bus camera')).toEqual([
      {
        name: 'Streamax Bus camera',
        count: 1,
        entry: expect.objectContaining({ profile: 'streamax-bus' }),
      },
    ]);
    expect(bus.some((one) => one.name === 'Streamax N9M')).toBe(false);
    const n9m = modelChoices({ protocol: 'n9m', fleet: fleetUnits });
    expect(n9m.find((one) => one.name === 'Streamax N9M')?.count).toBe(2);
  });
});
