// The unit's sensors over one trip: one series request for the whole unit at the trip's begin and
// end, the chosen sensors drawn against the replay window, the cursor's moment marked on each, and
// a table that gives the same values to a screen reader. Nothing is estimated between returned
// points; a gap breaks the line, and a chosen sensor with no readings says so.
import { useMemo, useState } from 'react';
import { readFailure } from '@/api/failure';
import { useLoad } from '@/api/hooks';
import type { Measurement, Trip } from '@/api/schema';
import { dateTime, timeSeconds } from '@/lib/readerTime';
import { formatExactValue, formatValue, pageOf } from '@/sensors/model';
import { Busy, Button, Empty, Group, Inset, ListRow, MultiChips, Refusal, Txt } from '@/ui';
import { type ReplayWindow, windowOfTrip } from './replay';
import { TripSensorChart } from './TripSensorChart';
import { type TripSensorSeries, tripSensorSeries, tripSensors } from './tripSensors';

const unitSuffix = (unit: string): string => (unit ? ` · ${unit}` : '');

function TripSensorCard({
  sensor,
  window,
  at,
  zone,
  onSeek,
}: {
  sensor: TripSensorSeries;
  window: ReplayWindow;
  at: number;
  zone?: string;
  onSeek: (at: number) => void;
}) {
  const [page, setPage] = useState(1);
  const table = pageOf(sensor.samples, page);
  const hasReadings = sensor.summary.count > 0;
  return (
    <>
      <Group
        title={`${sensor.label}${unitSuffix(sensor.unit)}`}
        note={sensor.digital ? 'On/off sensor, drawn as steps.' : undefined}
      >
        {!hasReadings ? (
          <Empty>{`No readings for ${sensor.label} in this trip.`}</Empty>
        ) : (
          <>
            <Inset gap={4}>
              <TripSensorChart
                sensorKey={sensor.key}
                label={sensor.label}
                unit={sensor.unit}
                digital={sensor.digital}
                samples={sensor.samples}
                window={window}
                at={at}
                zone={zone}
                onSeek={onSeek}
              />
            </Inset>
            <ListRow
              title="Lowest"
              value={formatValue(sensor.summary.lowest, sensor.unit)}
              chevron={false}
            />
            <ListRow
              title="Highest"
              value={formatValue(sensor.summary.highest, sensor.unit)}
              chevron={false}
            />
            <ListRow
              title="Average"
              value={formatValue(sensor.summary.average, sensor.unit)}
              chevron={false}
            />
            <ListRow
              title="Missing values"
              value={String(sensor.summary.missing)}
              chevron={false}
            />
          </>
        )}
      </Group>
      {hasReadings ? (
        <Group title={`${sensor.label} values`}>
          {table.rows.map((sample, order) => (
            <ListRow
              // Points can share a timestamp; the index keeps duplicate moments distinct.
              // biome-ignore lint/suspicious/noArrayIndexKey: a table row is its returned position
              key={`${sample.at}-${order}`}
              title={`${dateTime(sample.at, zone)} · ${timeSeconds(sample.at, zone)}`}
              value={formatExactValue(sample.value, sensor.unit)}
              chevron={false}
            />
          ))}
          {table.pages > 1 ? (
            <Inset>
              <Txt face="footnote" tone="muted">
                Showing {table.start}–{table.end} of {table.total}
              </Txt>
              <Button
                label="Previous values"
                kind="tinted"
                disabled={table.page <= 1}
                onPress={() => setPage(table.page - 1)}
              />
              <Button
                label="Next values"
                kind="tinted"
                disabled={table.page >= table.pages}
                onPress={() => setPage(table.page + 1)}
              />
            </Inset>
          ) : null}
        </Group>
      ) : null}
    </>
  );
}

export function TripSensors({
  unitId,
  trip,
  zone,
  measurement,
  at,
  onSeek,
}: {
  unitId: string;
  trip: Pick<Trip, 'begin' | 'end'>;
  zone?: string;
  measurement?: Measurement;
  at: number;
  onSeek: (at: number) => void;
}) {
  const window = useMemo(() => windowOfTrip(trip), [trip]);
  const scope = `${unitId}:${trip.begin}:${trip.end}`;
  const series = useLoad('/v1/vehicles/{id}/sensors/series', {
    params: { id: unitId },
    query: { from: trip.begin, to: trip.end },
    resetOnKeyChange: true,
    dropOnRefusal: true,
  });
  const [picked, setPicked] = useState<{ scope: string; keys: string[] }>({
    scope: '',
    keys: [],
  });
  const history = series.data;
  const sensors = history ? tripSensors(history) : [];
  const known = new Set(sensors.map((sensor) => sensor.key));
  const chosen = (picked.scope === scope ? picked.keys : []).filter((key) => known.has(key));
  const toggle = (key: string) =>
    setPicked((current) => {
      const keys = current.scope === scope ? current.keys : [];
      return {
        scope,
        keys: keys.includes(key) ? keys.filter((one) => one !== key) : [...keys, key],
      };
    });
  const drawn = history
    ? chosen
        .map((key) => tripSensorSeries(history, window, key, measurement))
        .filter((one): one is TripSensorSeries => one !== null)
    : [];
  const failed = series.error !== null;
  return (
    <>
      <Group
        title="Sensors"
        note="Choose one or more of the unit's sensors to draw them over this trip."
      >
        {failed ? (
          <Inset>
            <Refusal inset>{readFailure(series.error, series.cause)}</Refusal>
            <Button label="Try again" kind="plain" onPress={series.reload} />
          </Inset>
        ) : null}
        {!history && !failed ? (
          <Inset>
            <Busy label="Reading sensors for this trip…" />
          </Inset>
        ) : null}
        {history && sensors.length === 0 ? <Empty>This unit has no sensors.</Empty> : null}
        {history && sensors.length > 0 ? (
          <>
            <Inset>
              <MultiChips
                label="Trip sensors"
                choices={sensors.map((sensor) => ({ value: sensor.key, label: sensor.label }))}
                chosen={chosen}
                onToggle={toggle}
              />
            </Inset>
            {chosen.length === 0 ? (
              <Inset>
                <Txt face="footnote" tone="muted">
                  No sensor is chosen yet; choose one above to draw it over this trip.
                </Txt>
              </Inset>
            ) : null}
          </>
        ) : null}
      </Group>
      {drawn.map((sensor) => (
        <TripSensorCard
          key={`${scope}:${sensor.key}`}
          sensor={sensor}
          window={window}
          at={at}
          zone={zone}
          onSeek={onSeek}
        />
      ))}
    </>
  );
}
