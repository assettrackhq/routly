// The returned points as text: VoiceOver reads the same times, positions and speeds the cursor and
// the map show, and tapping a row seeks the clock to that exact point.
import { useMemo } from 'react';
import type { Measurement, TrackPoint } from '@/api/schema';
import { Empty, Group, ListRow } from '@/ui';
import { pointsIn, type ReplayWindow } from './replay';
import { pointFacts } from './replayText';

export function ReplayPoints({
  points,
  window,
  zone,
  units,
  onSeek,
}: {
  points: readonly TrackPoint[];
  window: ReplayWindow;
  zone?: string;
  units: Measurement;
  onSeek: (at: number) => void;
}) {
  const { from, to } = window;
  const ordered = useMemo(() => pointsIn(points, { from, to }), [points, from, to]);
  // Two returned points can share one instant, so each row's key counts its occurrence at that time.
  const rows = useMemo(() => {
    const seen = new Map<string, number>();
    return ordered.map((point) => {
      const occurrence = seen.get(point.at) ?? 0;
      seen.set(point.at, occurrence + 1);
      return { point, key: `${point.at}:${occurrence}` };
    });
  }, [ordered]);
  if (rows.length === 0) {
    return <Empty icon="map">No positions were recorded in this window.</Empty>;
  }
  return (
    <Group
      title={`${rows.length} ${rows.length === 1 ? 'point' : 'points'}`}
      note="The same times, positions and speeds the cursor shows. Tap a point to seek to it."
    >
      {rows.map(({ point, key }) => {
        const facts = pointFacts(point, zone, units);
        return (
          <ListRow
            key={key}
            title={`${facts.time} · ${facts.position}`}
            value={facts.speed}
            onPress={() => onSeek(Date.parse(point.at))}
          />
        );
      })}
    </Group>
  );
}
