// A returned sample at its instant in the requested window, not an evenly spaced index. A missing
// value is a gap, never a bar at zero. Screen density affects only columns; the table has every point.
import { View } from 'react-native';
import { dateTime, timeSeconds } from '@/lib/readerTime';
import { RADIUS, toneColor, useTheme } from '@/theme';
import { Row, Txt } from '@/ui';
import type { SeriesSample } from './model';
import { chartColumns } from './projection';

export function SensorChart({
  label,
  unit,
  samples,
  window,
  readerTimezone,
  height = 120,
  digital = false,
}: {
  label: string;
  unit: string;
  samples: readonly SeriesSample[];
  window: { from: string; to: string };
  readerTimezone?: string | null;
  height?: number;
  digital?: boolean;
}) {
  const { c } = useTheme();
  const columns = chartColumns(samples, height, window);
  const values = columns.filter((column) => column.height !== null).length;
  const gaps = samples.length - values;
  return (
    <View>
      <View
        testID="sensor-chart"
        accessible
        accessibilityRole="image"
        accessibilityLabel={`${label} ${digital ? 'digital ' : ''}chart with ${values} values${unit ? ` in ${unit}` : ''} and ${gaps} missing ${gaps === 1 ? 'gap' : 'gaps'}`}
        style={{ height, width: '100%', alignItems: 'flex-end' }}
      >
        {columns.map((column) => (
          <View
            key={column.id}
            style={{
              position: 'absolute',
              left: `${column.left * 100}%`,
              width: `${column.width * 100}%`,
              height: '100%',
              justifyContent: 'flex-end',
            }}
          >
            {column.height === null ? null : (
              <View
                style={{
                  height: column.height,
                  borderRadius: RADIUS.sm / 4,
                  backgroundColor: `${toneColor(c, 'info')}88`,
                }}
              />
            )}
          </View>
        ))}
      </View>
      <Row between>
        <Txt face="caption" tone="muted" tabular>
          {`${dateTime(window.from, readerTimezone ?? undefined)} ${timeSeconds(window.from, readerTimezone ?? undefined)}`}
        </Txt>
        <Txt face="caption" tone="muted" tabular>
          {`${dateTime(window.to, readerTimezone ?? undefined)} ${timeSeconds(window.to, readerTimezone ?? undefined)}`}
        </Txt>
      </Row>
    </View>
  );
}
