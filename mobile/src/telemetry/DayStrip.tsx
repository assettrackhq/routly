// The day strip of raw telemetry: one capsule per local day with what that day holds, so a
// person sees which day to open before reading any message.
import { Pressable, ScrollView, View } from 'react-native';
import type { DayCount } from '@/api/schema';
import { dayLabel } from '@/lib/format';
import { FIXED, GUTTER, RADIUS, SPACE, useTheme } from '@/theme';
import { Txt } from '@/ui';

export function DayStrip({
  days,
  chosen,
  zone,
  onChoose,
}: {
  days: readonly DayCount[];
  chosen: string;
  zone?: string;
  onChoose: (day: string) => void;
}) {
  const { c } = useTheme();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityLabel="Day strip"
      contentContainerStyle={{ gap: SPACE.sm, paddingHorizontal: GUTTER }}
    >
      {days.map((day) => {
        const on = day.day === chosen;
        return (
          <Pressable
            key={day.day}
            accessibilityRole="button"
            accessibilityLabel={`${dayLabel(day.day, zone)}: ${day.messages} messages, ${day.trips} trips, ${day.events} events, ${day.media} media`}
            accessibilityState={{ selected: on }}
            onPress={() => onChoose(day.day)}
            style={({ pressed }) => ({
              backgroundColor: on ? c.accent : c.subtle,
              borderRadius: RADIUS.md,
              borderCurve: 'continuous',
              paddingHorizontal: SPACE.md,
              paddingVertical: SPACE.sm,
              gap: 1,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <Txt
              face="subhead"
              weight={on ? '600' : '500'}
              style={on ? { color: FIXED.ground } : undefined}
            >
              {dayLabel(day.day, zone)}
            </Txt>
            <Txt
              face="caption"
              tone={on ? undefined : 'muted'}
              tabular
              style={on ? { color: FIXED.ground } : undefined}
            >
              {`${day.messages} messages · ${day.trips} trips`}
            </Txt>
            <Txt
              face="caption"
              tone={on ? undefined : 'muted'}
              tabular
              style={on ? { color: FIXED.ground } : undefined}
            >
              {`${day.events} events · ${day.media} media`}
            </Txt>
          </Pressable>
        );
      })}
      {days.length === 0 ? (
        <View style={{ paddingHorizontal: GUTTER }}>
          <Txt face="footnote" tone="muted">
            No day counts returned for this stretch.
          </Txt>
        </View>
      ) : null}
    </ScrollView>
  );
}
