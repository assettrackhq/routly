// One unit's sensor history and definitions. History asks the one series route for the whole unit
// and draws the chosen sensor with gaps and its tabular values; definitions come from the config
// route and template sensors take their names through the shared provenance reader. Only
// calibration is written here, and only for a unit-owned sensor under sensors.write.
import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { accessDecision, useAccess } from '@/api/access';
import { readFailure } from '@/api/failure';
import { useLoad } from '@/api/hooks';
import { useSession } from '@/api/session';
import { dateTime, timeSeconds } from '@/lib/readerTime';
import { type CalibrationSave, useSensorEdits } from '@/sensors/editState';
import {
  formatValue,
  pageOf,
  periodWindow,
  sensorPeriods,
  seriesSamples,
  seriesSummary,
  thinningNotice,
} from '@/sensors/model';
import { SensorChart } from '@/sensors/SensorChart';
import { SensorDefinition } from '@/sensors/SensorDefinition';
import { Busy, Button, Chips, Empty, Group, Inset, ListRow, Page, Refusal, Txt } from '@/ui';

export default function SensorsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { measurement, readerTimezone } = useSession();
  const access = useAccess();
  const decision = accessDecision(access, 'sensors.write');
  const choices = useMemo(() => sensorPeriods(), []);
  const initial = useMemo(() => choices[1] ?? choices[0], [choices]);
  const readUnit = useRef(id);
  const [period, setPeriod] = useState(initial?.value ?? '7');
  const [window, setWindow] = useState(() => periodWindow(initial?.days ?? 7));
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const unit = useLoad('/v1/vehicles/{id}', {
    params: { id },
    resetOnKeyChange: true,
    dropOnRefusal: true,
  });
  const config = useLoad('/v1/vehicles/{id}/sensors/config', {
    params: { id },
    resetOnKeyChange: true,
    dropOnRefusal: true,
    trackLifecycle: true,
  });
  const templates = useLoad('/v1/sensor-templates', { dropOnRefusal: true });
  const series = useLoad('/v1/vehicles/{id}/sensors/series', {
    params: { id },
    query: window,
    resetOnKeyChange: true,
    dropOnRefusal: true,
  });

  const drafts = useSensorEdits(
    id,
    config.revision,
    config.withdrawn > 0 || unit.withdrawn > 0 || decision.state === 'denied',
  );
  const { editing } = drafts;
  const canWrite =
    unit.withdrawn === 0 &&
    (decision.state === 'ready' || (decision.state === 'unavailable' && editing !== null));
  useEffect(() => {
    readUnit.current = id;
  }, [id]);

  const choosePeriod = (value: string | null) => {
    if (!value) return;
    const found = choices.find((choice) => choice.value === value) ?? choices[0];
    if (!found) return;
    setPeriod(found.value);
    setWindow(periodWindow(found.days));
    setPage(1);
  };

  const sensors = readUnit.current === id ? drafts.sensors(config.data?.sensors ?? [], id) : [];
  const knownTemplates =
    templates.loading || templates.pending || templates.error
      ? null
      : (templates.data?.templates ?? null);
  const history = series.data;
  const readerZone = readerTimezone ?? undefined;
  const chartSensors = history?.sensors ?? [];
  const selected =
    chartSensors.find((sensor) => sensor.key === selectedKey) ?? chartSensors[0] ?? null;
  const chart = history && selected ? seriesSamples(history, selected.key, measurement) : null;
  const summary = chart ? seriesSummary(chart.samples) : null;
  const table = chart ? pageOf(chart.samples, page) : null;
  const notice = history ? thinningNotice() : null;

  const readOnlyNote =
    decision.state === 'denied'
      ? decision.message
      : decision.state === 'unavailable'
        ? decision.message
        : null;

  return (
    <Page>
      <Stack.Screen options={{ title: 'Sensors' }} />
      <Inset gap={4}>
        <Txt face="title2" heading>
          {unit.data?.name ?? 'Unit sensors'}
        </Txt>
        <Txt face="footnote" tone="muted">
          Sensor history, definitions and this unit&apos;s own calibration points.
        </Txt>
        <Button
          label="Refresh sensors"
          kind="plain"
          onPress={() => {
            unit.reload();
            config.reload();
            templates.reload();
            series.reload();
          }}
        />
      </Inset>
      {readOnlyNote ? (
        <Inset>
          <Refusal inset>{readOnlyNote}</Refusal>
          {decision.state === 'unavailable' ? (
            <Button label="Retry permission" kind="plain" onPress={access.reload} />
          ) : null}
        </Inset>
      ) : null}
      {unit.error ? (
        <Inset>
          <Refusal inset>{readFailure(unit.error, unit.cause)}</Refusal>
        </Inset>
      ) : null}

      <Group title="History" note="One period for every sensor; pick the one to chart.">
        <Inset>
          <Chips
            label="History period"
            choices={choices.map(({ value, label }) => ({ value, label }))}
            chosen={period}
            onChoose={choosePeriod}
          />
        </Inset>
        {series.error && history ? (
          <Inset>
            <Refusal inset>{readFailure(series.error, series.cause)}</Refusal>
            <Button label="Try again" kind="plain" onPress={series.reload} />
          </Inset>
        ) : null}
        {series.loading && !history ? (
          <Inset>
            <Busy label="Reading sensor history…" />
          </Inset>
        ) : !history ? (
          <Inset>
            <Refusal inset>{readFailure(series.error, series.cause)}</Refusal>
            <Button label="Try again" kind="plain" onPress={series.reload} />
          </Inset>
        ) : chartSensors.length === 0 ? (
          <Empty>This unit has no sensor history to chart for the period.</Empty>
        ) : (
          <>
            <Inset>
              <Chips
                label="Chart sensor"
                choices={chartSensors.map((sensor) => ({
                  value: sensor.key,
                  label: sensor.label,
                }))}
                chosen={selected?.key ?? null}
                onChoose={(value) => {
                  setSelectedKey(value);
                  setPage(1);
                }}
              />
            </Inset>
            {notice ? (
              <Inset>
                <Txt face="footnote" tone="muted">
                  {notice}
                </Txt>
              </Inset>
            ) : null}
            {chart && selected && summary && table ? (
              <>
                <Inset gap={4}>
                  <Txt face="headline" heading>
                    {chart.label}
                    {chart.unit ? ` · ${chart.unit}` : ''}
                  </Txt>
                  <SensorChart
                    label={chart.label}
                    unit={chart.unit}
                    samples={chart.samples}
                    digital={selected.digital}
                    window={window}
                    readerTimezone={readerTimezone}
                  />
                </Inset>
                {summary.lowest === null || summary.highest === null || summary.average === null ? (
                  <Inset>
                    <Empty>No values for {chart.label} in this period.</Empty>
                  </Inset>
                ) : (
                  <Group title="Summary">
                    <ListRow
                      title="Lowest"
                      value={formatValue(summary.lowest, chart.unit)}
                      chevron={false}
                    />
                    <ListRow
                      title="Highest"
                      value={formatValue(summary.highest, chart.unit)}
                      chevron={false}
                    />
                    <ListRow
                      title="Average"
                      value={formatValue(summary.average, chart.unit)}
                      chevron={false}
                    />
                    <ListRow
                      title="Missing values"
                      value={String(summary.missing)}
                      chevron={false}
                    />
                  </Group>
                )}
                <Group title="Values">
                  {table.rows.map((sample, at) => (
                    <ListRow
                      // Points can share a timestamp; the index keeps duplicate moments distinct.
                      // biome-ignore lint/suspicious/noArrayIndexKey: a table row is its returned position
                      key={`${sample.at}-${at}`}
                      title={`${dateTime(sample.at, readerZone)} · ${timeSeconds(sample.at, readerZone)}`}
                      value={
                        sample.value === null
                          ? 'Missing'
                          : `${sample.value}${chart.unit ? ` ${chart.unit}` : ''}`
                      }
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
              </>
            ) : null}
          </>
        )}
      </Group>

      <Inset gap={4}>
        <Txt face="title2" heading>
          Definitions
        </Txt>
        <Txt face="footnote" tone="muted">
          Formulas, limits, new sensors and templates stay in the Routly console.
        </Txt>
      </Inset>
      {config.error ? (
        <Inset>
          <Refusal inset>{readFailure(config.error, config.cause)}</Refusal>
          <Button label="Try again" kind="plain" onPress={config.reload} />
        </Inset>
      ) : null}
      {config.loading || (readUnit.current !== id && config.pending) ? (
        <Busy label="Reading sensor definitions…" />
      ) : !config.data ? null : sensors.length === 0 ? (
        <Empty>
          This unit has no sensors. Sensors and templates are added in the Routly console.
        </Empty>
      ) : (
        <>
          {templates.error ? (
            <Inset>
              <Refusal inset>
                Template names may be out of date: {readFailure(templates.error, templates.cause)}
              </Refusal>
            </Inset>
          ) : null}
          {sensors.map((sensor) => (
            <SensorDefinition
              key={sensor.id}
              unitId={id}
              sensor={sensor}
              templates={knownTemplates}
              canWrite={canWrite}
              editing={editing?.sensorId === sensor.id}
              onEdit={() => drafts.edit(sensor.id)}
              onSaving={drafts.onSaving}
              onCancel={drafts.cancel}
              onSaved={(answer, write) => {
                const claimed = editing;
                const save: CalibrationSave | null =
                  claimed?.sensorId === sensor.id
                    ? {
                        ...claimed,
                        unitId: id,
                        sensorId: sensor.id,
                        write,
                        read: config.generation(),
                      }
                    : null;
                if (save) drafts.onSaved(save, answer);
                config.reload();
                series.reload();
              }}
            />
          ))}
        </>
      )}
    </Page>
  );
}
