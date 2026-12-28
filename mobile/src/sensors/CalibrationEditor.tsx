// Calibration points for one unit-owned sensor. Only `{ calibration }` is ever sent; refused or
// offline saves leave the typed points in place, and the old and new tables are both shown before
// saving. Fewer than two points apply no calibration.

import { Fragment, useState } from 'react';
import { Platform } from 'react-native';
import { useSend } from '@/api/hooks';
import type { CalibrationPoint, SensorDef } from '@/api/schema';
import { feel } from '@/lib/feel';
import { Button, Group, Inset, ListRow, Refusal, RowField, Txt } from '@/ui';
import {
  CALIBRATION_SHORT_NOTE,
  type CalibrationRow,
  calibrationDraft,
  calibrationEffectText,
  calibrationPointsText,
  parseCalibration,
  sameCalibration,
} from './model';

export function CalibrationEditor({
  unitId,
  sensor,
  onSaved,
  onSaving,
  onCancel,
}: {
  unitId: string;
  sensor: SensorDef;
  onSaved: (answer: SensorDef, write: number) => void;
  onSaving: () => number;
  onCancel?: () => void;
}) {
  const save = useSend('patch', '/v1/vehicles/{id}/sensors/config/{sensorId}');
  const [saved, setSaved] = useState<CalibrationPoint[]>(sensor.calibration);
  const [rows, setRows] = useState<CalibrationRow[]>(() => calibrationDraft(sensor.calibration));
  const parsed = parseCalibration(rows);
  const dirty = parsed.error === null && !sameCalibration(parsed.points, saved);
  const invalid = parsed.error;

  const edit = (at: number, field: 'x' | 'y', value: string) =>
    setRows((held) => held.map((row, index) => (index === at ? { ...row, [field]: value } : row)));

  const add = () => setRows((held) => [...held, { x: '', y: '' }]);
  const remove = (at: number) => setRows((held) => held.filter((_, index) => index !== at));

  const submit = async () => {
    if (invalid || !dirty || save.busy) return;
    const write = onSaving();
    const answer = await save.send({
      params: { id: unitId, sensorId: sensor.id },
      body: { calibration: parsed.points },
    });
    if (answer === null) {
      feel.refused();
      return;
    }
    setSaved(answer.calibration);
    setRows(calibrationDraft(answer.calibration));
    feel.done();
    onSaved(answer, write);
  };

  return (
    <Group title={`Calibration · ${sensor.name}`} note={CALIBRATION_SHORT_NOTE}>
      <ListRow
        title="Current calibration"
        value={calibrationPointsText(saved)}
        subtitle={calibrationEffectText(saved.length)}
        chevron={false}
        lines={3}
        untruncated
      />
      <ListRow
        title="New calibration"
        value={invalid ? 'Fix the points below' : calibrationPointsText(parsed.points)}
        subtitle={invalid ?? calibrationEffectText(parsed.points.length)}
        tone={invalid ? 'danger' : undefined}
        chevron={false}
        lines={3}
        untruncated
      />
      {rows.map((row, at) => (
        // Rows are edited in place; removing one closes the gap by position.
        // biome-ignore lint/suspicious/noArrayIndexKey: the table row is its current position
        <Fragment key={at}>
          <RowField
            label={`Point ${at + 1} x`}
            value={row.x}
            onChangeText={(value) => edit(at, 'x', value)}
            keyboard={Platform.select({
              ios: 'numbers-and-punctuation',
              default: 'decimal-pad',
            })}
            disabled={save.busy}
          />
          <RowField
            label={`Point ${at + 1} y`}
            value={row.y}
            onChangeText={(value) => edit(at, 'y', value)}
            keyboard={Platform.select({
              ios: 'numbers-and-punctuation',
              default: 'decimal-pad',
            })}
            disabled={save.busy}
          />
          <Button
            label={`Remove point ${at + 1}`}
            kind="danger"
            disabled={save.busy}
            onPress={() => remove(at)}
          />
        </Fragment>
      ))}
      <Inset>
        <Button label="Add calibration point" kind="tinted" disabled={save.busy} onPress={add} />
      </Inset>
      {invalid ? (
        <Inset>
          <Refusal inset>{invalid}</Refusal>
        </Inset>
      ) : null}
      {save.error ? (
        <Inset>
          <Refusal inset>{save.error}</Refusal>
        </Inset>
      ) : null}
      <Inset>
        <Txt face="footnote" tone="muted">
          {saved.length >= 2 || parsed.points.length >= 2
            ? `Current points: ${calibrationPointsText(saved)}. New points: ${
                invalid ? 'invalid' : calibrationPointsText(parsed.points)
              }.`
            : `Current points: ${calibrationPointsText(saved)}. New points: ${
                invalid ? 'invalid' : calibrationPointsText(parsed.points)
              }. ${CALIBRATION_SHORT_NOTE}`}
        </Txt>
      </Inset>
      <Inset>
        <Button
          label="Save calibration"
          busy={save.busy}
          disabled={Boolean(invalid) || !dirty}
          onPress={() => void submit()}
        />
      </Inset>
      {onCancel ? (
        <Inset>
          <Button label="Cancel" kind="plain" disabled={save.busy} onPress={onCancel} />
        </Inset>
      ) : null}
    </Group>
  );
}
