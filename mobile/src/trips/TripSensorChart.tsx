// One chosen sensor over the trip window: a line in its unit, or steps for an on/off sensor. The
// replay cursor's moment is marked, any touch seeks the replay clock, and a moment with no
// returned value says so instead of showing an estimate.
import { useState } from 'react';
import { type GestureResponderEvent, type LayoutChangeEvent, View } from 'react-native';
import { dateTime, timeSeconds } from '@/lib/readerTime';
import { formatValue, type SeriesSample } from '@/sensors/model';
import { RADIUS, SPACE, toneColor, useTheme } from '@/theme';
import { Txt } from '@/ui';
import { atFraction, fractionAt, type ReplayWindow } from './replay';
import { chartPlot, readingAtCursor } from './tripSensors';

const CHART_HEIGHT = 120;
const STROKE = 2;
const DOT = 6;

const momentText = (ms: number, zone?: string): string =>
  `${dateTime(new Date(ms).toISOString(), zone)} ${timeSeconds(new Date(ms).toISOString(), zone)}`;

export function TripSensorChart({
  sensorKey,
  label,
  unit,
  digital,
  samples,
  window,
  at,
  zone,
  onSeek,
}: {
  sensorKey: string;
  label: string;
  unit: string;
  digital: boolean;
  samples: readonly SeriesSample[];
  window: ReplayWindow;
  at: number;
  zone?: string;
  onSeek: (at: number) => void;
}) {
  const { c } = useTheme();
  const [width, setWidth] = useState(0);
  const plot = width > 0 ? chartPlot(samples, window, width, CHART_HEIGHT, digital) : null;
  const cursor = readingAtCursor(samples, at);
  const marked = fractionAt(window, at);
  const cursorTime = timeSeconds(new Date(at).toISOString(), zone);
  const colour = toneColor(c, 'info');
  const reading =
    cursor.value === null
      ? `No reading at ${cursorTime}`
      : `${cursorTime} · ${formatValue(cursor.value, unit)}`;
  const summary = `${label} ${digital ? 'on/off ' : ''}chart over this trip${unit ? ` in ${unit}` : ''}; ${
    cursor.value === null
      ? `no reading at ${cursorTime}`
      : `${formatValue(cursor.value, unit)} at ${cursorTime}`
  }`;
  const measure = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width);
  const seek = (event: GestureResponderEvent) => {
    const instant = atFraction(window, event.nativeEvent.locationX / width);
    if (Number.isFinite(width) && width > 0 && Number.isFinite(instant)) onSeek(instant);
  };
  return (
    <View
      testID={`trip-sensor-chart-${sensorKey}`}
      onLayout={measure}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderGrant={seek}
      onResponderMove={seek}
      style={{ width: '100%' }}
    >
      {/* Every child is non-touchable so a tap on a segment, dot or label is hit-tested against
          this view and locationX stays relative to the chart's full width. */}
      <View
        testID={`trip-sensor-plot-${sensorKey}`}
        accessible
        accessibilityRole="image"
        accessibilityLabel={summary}
        pointerEvents="none"
        style={{ height: CHART_HEIGHT, width: '100%' }}
      >
        {plot?.segments.map((segment, index) => {
          const dx = segment.x2 - segment.x1;
          const dy = segment.y2 - segment.y1;
          const length = Math.hypot(dx, dy);
          if (!(length > 0)) return null;
          const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
          return (
            <View
              // The array is the geometry in drawn order, so its index is the segment's identity.
              // biome-ignore lint/suspicious/noArrayIndexKey: order is geometry
              key={`${segment.kind}-${index}`}
              testID={`trip-sensor-${sensorKey}-${segment.kind}`}
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: (segment.x1 + segment.x2) / 2 - length / 2,
                top: (segment.y1 + segment.y2) / 2 - STROKE / 2,
                width: length,
                height: STROKE,
                borderRadius: STROKE / 2,
                backgroundColor: colour,
                transform: [{ rotate: `${angle}deg` }],
              }}
            />
          );
        })}
        {plot?.points.map((point, index) =>
          point.y === null ? null : (
            <View
              // The array is the returned order; duplicate instants stay distinct dots.
              // biome-ignore lint/suspicious/noArrayIndexKey: order is returned points
              key={`point-${index}`}
              testID={`trip-sensor-${sensorKey}-point`}
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: point.x - DOT / 2,
                top: point.y - DOT / 2,
                width: DOT,
                height: DOT,
                borderRadius: RADIUS.pill,
                backgroundColor: colour,
              }}
            />
          ),
        )}
        <View
          testID={`trip-sensor-cursor-${sensorKey}`}
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: `${marked * 100}%`,
            top: 0,
            bottom: 0,
            width: STROKE,
            backgroundColor: c.foreground,
          }}
        />
      </View>
      <View pointerEvents="none" style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Txt face="caption" tone="muted" tabular>
          {momentText(window.from, zone)}
        </Txt>
        <Txt face="caption" tone="muted" tabular>
          {momentText(window.to, zone)}
        </Txt>
      </View>
      <View pointerEvents="none">
        <Txt
          face="footnote"
          tone={cursor.value === null ? 'muted' : undefined}
          tabular
          style={{ paddingTop: SPACE.xs }}
        >
          {reading}
        </Txt>
      </View>
    </View>
  );
}
