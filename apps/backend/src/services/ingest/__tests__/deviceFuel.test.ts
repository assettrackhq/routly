import type { FastifyInstance } from 'fastify';
import { DEFAULT_FUEL_PROFILE } from 'fleet-telematics-engine';
import { describe, expect, it, vi } from 'vitest';
import { makeMessage } from '../../calculators/__tests__/helpers.js';
import { compileSensors, type SensorRow } from '../../sensors/unit/index.js';
import { resolveDeviceFuel, sumFuelTanks, tankReaders } from '../deviceFuel.js';

const row = (id: string, index: number, name: string, parameter: string): SensorRow => ({
  id,
  type: 'fuel_level',
  name,
  index,
  parameter,
  unit: 'L',
  calculationTable: [],
  lowerBound: null,
  upperBound: null,
  minValue: null,
  maxValue: null,
  validatorId: null,
  config: {},
});

const tanks = [row('t1', 1, 'Tank 1', 'lls.1'), row('t2', 2, 'Tank 2', 'lls.2')];

describe('fuel tanks', () => {
  it('leaves the level as read when nothing or only the first tank is chosen', () => {
    expect(tankReaders(tanks, [])).toBeUndefined();
    expect(tankReaders(tanks, ['t1'])).toBeUndefined();
    expect(tankReaders(tanks, ['gone'])).toBeUndefined();
  });

  it('reads the first tank as the level and any other by its name', () => {
    expect(tankReaders(tanks, ['t1', 't2'])).toEqual(['fuelLevel', 'Tank 2']);
    expect(tankReaders(tanks, ['t2'])).toEqual(['Tank 2']);
  });

  it('finds a tank chosen on the shared mapping by its name once the unit has its own list', () => {
    expect(tankReaders(tanks, ['mapping:Tank 1', 'mapping:Tank 2'])).toEqual([
      'fuelLevel',
      'Tank 2',
    ]);
  });

  it('takes a value measured in litres as a tank, and nothing else', () => {
    const litres = { ...row('a1', 2, 'tank_b', 'lls.2'), type: 'analog', config: {} };
    const volts = { ...litres, id: 'a2', name: 'battery', unit: 'V' };
    expect(tankReaders([...tanks, litres, volts], ['t1', 'a1', 'a2'])).toEqual([
      'fuelLevel',
      'tank_b',
    ]);
  });

  it('sums the chosen tanks into one level', () => {
    const { definitions } = compileSensors(tanks);
    const message = makeMessage({ fuelLevel: 60, rawData: { 'lls.1': 60, 'lls.2': 40 } });
    sumFuelTanks(message, ['fuelLevel', 'Tank 2'], definitions);
    expect(message.fuelLevel).toBe(100);
  });

  it('leaves the level unknown when a tank did not report, not emptied', () => {
    const { definitions } = compileSensors(tanks);
    const message = makeMessage({ fuelLevel: 60, rawData: { 'lls.1': 60 } });
    sumFuelTanks(message, ['fuelLevel', 'Tank 2'], definitions);
    expect(message.fuelLevel).toBeNull();
  });
});

function fakeFastify(getProfiles: () => Promise<unknown>) {
  return {
    analysisProfile: { getProfiles: vi.fn(getProfiles) },
    prisma: { sensorMapping: { findMany: vi.fn(async () => []) } },
    log: { warn: vi.fn() },
  } as unknown as FastifyInstance;
}

const unit = (id: string, assetClass: string, sensors: SensorRow[]) => ({
  id,
  organizationId: 'org',
  assetClass,
  sensors,
});

describe('resolveDeviceFuel', () => {
  const vehicles = [
    unit('truck', 'POWERED', tanks),
    unit('plain', 'POWERED', []),
    unit('trailer', 'UNPOWERED', []),
  ];

  it('carries only configured units, and every unpowered one switched off', async () => {
    const fastify = fakeFastify(async () => {
      const configured = { ...DEFAULT_FUEL_PROFILE, minDrainLiters: 9, levelSensors: ['t1', 't2'] };
      return new Map([
        ['truck', { config: configured, appliedLayerIds: ['p@1'] }],
        ['plain', { config: DEFAULT_FUEL_PROFILE, appliedLayerIds: [] }],
        ['trailer', { config: DEFAULT_FUEL_PROFILE, appliedLayerIds: [] }],
      ]);
    });
    const result = await resolveDeviceFuel(fastify, vehicles);

    expect(result.get('truck')?.fuel?.minDrainLiters).toBe(9);
    expect(result.get('truck')?.fuelTanks).toEqual(['fuelLevel', 'Tank 2']);
    expect(result.has('plain')).toBe(false);
    expect(result.get('trailer')?.fuel?.enabled).toBe(false);
  });

  it('falls back to the defaults when the profiles cannot be read', async () => {
    const fastify = fakeFastify(async () => {
      throw new Error('db down');
    });
    const result = await resolveDeviceFuel(fastify, vehicles);
    expect(result.has('truck')).toBe(false);
    expect(result.get('trailer')?.fuel?.enabled).toBe(false);
    expect(fastify.log.warn).toHaveBeenCalled();
  });

  it('reads the tanks of a unit on the shared mapping from that mapping', async () => {
    const mapped = unit('mapped', 'POWERED', []);
    const fastify = fakeFastify(
      async () =>
        new Map([
          [
            'mapped',
            {
              config: {
                ...DEFAULT_FUEL_PROFILE,
                levelSensors: ['mapping:fuelLevel', 'mapping:tank_b'],
              },
              appliedLayerIds: ['p@1'],
            },
          ],
        ])
    );
    vi.mocked(fastify.prisma.sensorMapping.findMany).mockResolvedValue([
      {
        id: 'mapping',
        organizationId: 'org',
        trackerType: 'custom',
        definitions: { tank_b: { type: 'measurement', sources: ['lls.2'], unit: 'L' } },
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);
    const entry = (await resolveDeviceFuel(fastify, [mapped])).get('mapped');

    expect(entry?.fuelTanks).toEqual(['fuelLevel', 'tank_b']);
    const message = makeMessage({ fuelLevel: 60, rawData: { 'lls.2': 40 } });
    sumFuelTanks(message, entry?.fuelTanks ?? [], entry?.fuelDefinitions);
    expect(message.fuelLevel).toBe(100);
  });
});
