// A returned point and a replay reading as words: the same facts the map shows and VoiceOver reads.
import type { Measurement, TrackPoint } from '@/api/schema';
import { speed } from '@/lib/format';
import { timeSeconds } from '@/lib/readerTime';
import type { ReplayReading } from './replay';

/** Latitude and longitude of an exact returned point, as a reader can compare. */
export const positionText = (point: TrackPoint): string =>
  `${point.position.latitude.toFixed(5)}, ${point.position.longitude.toFixed(5)}`;

/** The facts of a returned point: its own time, place and speed, never an estimate. */
export const pointFacts = (point: TrackPoint, zone: string | undefined, units: Measurement) => ({
  time: timeSeconds(point.at, zone),
  position: positionText(point),
  speed: speed(point.position.speed, units),
});

export const pointText = (
  point: TrackPoint,
  zone: string | undefined,
  units: Measurement,
): string => {
  const facts = pointFacts(point, zone, units);
  return `${facts.time} · ${facts.position} · ${facts.speed}`;
};

/** One line a row or an accessibility label reads for a reading at a moment. */
export const readingLine = (
  reading: ReplayReading,
  zone: string | undefined,
  units: Measurement,
  gap: boolean,
): string => {
  if (reading.point) return pointText(reading.point, zone, units);
  const at = timeSeconds(new Date(reading.at).toISOString(), zone);
  return gap ? `No reading at ${at} · gap in the record` : `No reading at ${at}`;
};
