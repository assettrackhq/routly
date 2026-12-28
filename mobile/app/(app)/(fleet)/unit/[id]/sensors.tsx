// One unit's sensor history and definitions. History asks the one series route for the whole unit
// and draws the chosen sensor with gaps and its tabular values; definitions come from the config
// route and template sensors take their names through the shared provenance reader. Only
// calibration is written here, and only for a unit-owned sensor under sensors.write.
import { Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { accessDecision, useAccess } from '@/api/access';
import { readFailure } from '@/api/failure';
import { useLoad } from '@/api/hooks';
import type { SensorDef } from '@/api/schema';
import { useSession } from '@/api/session';
import { time } from '@/lib/readerTime';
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
  const { measurement } = useSession();
  const access = useAccess();
  const decision = accessDecision(access, 'sensors.write');
  const canWrite = decision.state === 'ready';
  const choices = useMemo(() => sensorPeriods(), []);
  const [period, setPeriod] = useState(choices[1]?.value ?? choices[0]?.value ?? '7');
  const [window, setWindow] = useState(() => periodWindow(Number(choices[1]?.days ?? 7)));
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<string | null>(null);
  const [updated, setUpdated] = useState<Record<string, SensorDef>>({});

  const unit = useLoad('/v1/vehicles/{id}', { params: { id }, resetOnKeyChange: true });
  const config = useLoad('/v1/vehicles/{id}/sensors/config', {
    params: { id },
    resetOnKeyChange: true,
  });
  const templates = useLoad('/v1/sensor-templates');
  const series = useLoad('/v1/vehicles/{id}/sensors/series', {
    params: { id },
    query: window,
    resetOnKeyChange: true,
  });

  const choosePeriod = (value: string | null) => {
    if (!value) return;
    const found = choices.find((choice) => choice.value === value) ?? choices[0];
    if (!found) return;
    setPeriod(found.value);
    setWindow(periodWindow(found.days));
    setPage(1);
  };

  const sensors = (config.data?.sensors ?? []).map((sensor) => updated[sensor.id] ?? sensor);
  const knownTemplates =
    templates.loading || templates.pending || templates.error
      ? null
      : (templates.data?.templates ?? null);
  const chartSensors = series.data?.sensors ?? [];
  const selected =
    chartSensors.find((sensor) => sensor.key === selectedKey) ?? chartSensors[0] ?? null;
  const chart =
    series.data && selected ? seriesSamples(series.data, selected.key, measurement) : null;
  const summary = chart ? seriesSummary(chart.samples) : null;
  const table = chart ? pageOf(chart.samples, page) : null;
  const notice = series.data ? thinningNotice() : null;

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
      </Inset>
      {readOnlyNote ? (
        <Inset>
          <Refusal inset>{readOnlyNote}</Refusal>
          {decision.state === 'unavailable' ? (
            <Button label="Try again" kind="plain" onPress={access.reload} />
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
        {series.loading || series.pending ? (
          <Inset>
            <Busy label="Reading sensor history…" />
          </Inset>
        ) : series.error || !series.data ? (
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
                    ends={[time(window.from), time(window.to)]}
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
                      title={time(sample.at)}
                      value={
                        sample.value === null ? 'Missing' : formatValue(sample.value, chart.unit)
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
      {config.loading || config.pending ? (
        <Busy label="Reading sensor definitions…" />
      ) : config.error || !config.data ? (
        <Inset>
          <Refusal inset>{readFailure(config.error, config.cause)}</Refusal>
          <Button label="Try again" kind="plain" onPress={config.reload} />
        </Inset>
      ) : sensors.length === 0 ? (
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
              editing={editing === sensor.id}
              onEdit={() => setEditing(sensor.id)}
              onCancel={() => setEditing(null)}
              onSaved={(answer) => {
                setUpdated((held) => ({ ...held, [answer.id]: answer }));
                setEditing(null);
                config.reload();
              }}
            />
          ))}
        </>
      )}
    </Page>
  );
}
