// One sensor's returned values over the window, drawn with plain views. A missing value is a gap
// column with no mark, never a bar at zero. Height is relative to the lowest and highest returned
// values; a single value sits at half height so it cannot look empty.
import { View } from 'react-native';
import { RADIUS, SPACE, toneColor, useTheme } from '@/theme';
import { Row, Txt } from '@/ui';
import type { SeriesSample } from './model';

export function SensorChart({
  label,
  unit,
  samples,
  height = 120,
  ends,
  digital = false,
}: {
  label: string;
  unit: string;
  samples: readonly SeriesSample[];
  height?: number;
  ends?: [string, string];
  digital?: boolean;
}) {
  const { c } = useTheme();
  const values = samples
    .map((sample) => sample.value)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  const lowest = values.length ? Math.min(...values) : 0;
  const highest = values.length ? Math.max(...values) : 0;
  const span = highest - lowest;
  const gaps = samples.length - values.length;
  return (
    <View style={{ gap: SPACE.xs }}>
      <View
        testID="sensor-chart"
        accessible
        accessibilityRole="image"
        accessibilityLabel={`${label} ${digital ? 'digital ' : ''}chart with ${values.length} values${unit ? ` in ${unit}` : ''} and ${gaps} missing ${gaps === 1 ? 'gap' : 'gaps'}`}
        style={{ height, flexDirection: 'row', alignItems: 'flex-end', gap: 1 }}
      >
        {samples.map((sample, at) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a column is its position in the series
          <View key={at} style={{ flex: 1, height, justifyContent: 'flex-end' }}>
            {sample.value === null || !Number.isFinite(sample.value) ? null : (
              <View
                style={{
                  height:
                    span === 0
                      ? height / 2
                      : Math.max(2, ((sample.value - lowest) / span) * height),
                  borderRadius: RADIUS.sm / 4,
                  backgroundColor: `${toneColor(c, 'info')}88`,
                }}
              />
            )}
          </View>
        ))}
      </View>
      {ends ? (
        <Row between>
          <Txt face="caption" tone="muted" tabular>
            {ends[0]}
          </Txt>
          <Txt face="caption" tone="muted" tabular>
            {ends[1]}
          </Txt>
        </Row>
      ) : null}
    </View>
  );
}
