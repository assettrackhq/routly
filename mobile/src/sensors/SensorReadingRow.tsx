import type { Measurement, UnitReadings } from '@/api/schema';
import { SENSOR_SYMBOL, SENSOR_TONE, sensorText } from '@/domain/sensors';
import { ListRow } from '@/ui';

type Reading = UnitReadings['sensors'][number];

/** A live reading, separate from the configurable definition and its history. */
export function SensorReadingRow({ sensor, units }: { sensor: Reading; units: Measurement }) {
  return (
    <ListRow
      title={sensor.label}
      icon={SENSOR_SYMBOL[sensor.icon]}
      iconTone={SENSOR_TONE[sensor.tone ?? 'neutral']}
      value={sensorText(sensor, units)}
      chevron={false}
    />
  );
}
