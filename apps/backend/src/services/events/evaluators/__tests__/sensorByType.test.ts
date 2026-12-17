import { describe, expect, it } from 'vitest';
import { evaluateSensorLeap } from '../sensor.js';
import { evaluateSensorValue } from '../threshold.js';
import type { UnitSensors } from '../utils.js';
import { makeMessage } from './helpers.js';

/** The sensor names a trigger used before #192, and the type #192 migrates each to. */
const RENAMED = [
  ['fuelLevel', 'fuel_level', 'fuelLevel'],
  ['externalVoltage', 'external_voltage', 'externalVoltage'],
  ['batteryVoltage', 'battery_level', 'batteryVoltage'],
] as const;

describe('SENSOR_* triggers by sensor type (#192)', () => {
  it.each(RENAMED)('%s and %s fire on exactly the same messages', (legacy, type, field) => {
    const series = [40, 25, 11, 10, 9, 60, 5];
    const messages = series.map((value, i) =>
      makeMessage({ timestamp: new Date(2026, 0, 1, 0, i), [field]: value })
    );
    const fires = (sensor: string) =>
      messages.map((message, i) => [
        evaluateSensorValue(message, { sensor, operator: 'lte', value: 10 }).triggered,
        evaluateSensorLeap(message, { sensor, direction: 'both', minChange: 10 }, messages[i - 1])
          .triggered,
      ]);

    expect(fires(type)).toEqual(fires(legacy));
    expect(fires(type).some(([value]) => value)).toBe(true);
  });

  const units: UnitSensors = {
    types: { temperature: ['Reefer temp'] },
    definitions: {
      'Reefer temp': {
        type: 'measurement',
        sources: ['io.45'],
        scale: 0.1,
        offset: 0,
        extend: false,
      },
    },
  };

  it('reads a non-channel type through the unit’s own sensor', () => {
    const message = makeMessage({ rawData: { 'io.45': 52 } });
    const result = evaluateSensorValue(
      message,
      { sensor: 'temperature', operator: 'gt', value: 5 },
      units
    );
    expect(result.triggered).toBe(true);
    expect(result.data).toMatchObject({ value: expect.closeTo(5.2) });
  });

  it('falls back to the raw parameter of that name when the unit has no such sensor', () => {
    const message = makeMessage({ rawData: { temperature: 7 } });
    const config = { sensor: 'temperature', operator: 'gt', value: 5 } as const;
    expect(evaluateSensorValue(message, config).triggered).toBe(true);
    expect(evaluateSensorValue(message, config, { types: {}, definitions: {} }).triggered).toBe(
      true
    );
  });
});
