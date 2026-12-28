// One record from GET /v1/vehicles/{id}/sensors/config: its definition, calibration points and
// where it came from. Only a unit-owned sensor under sensors.write has an edit control; system and
// template sensors stay read-only and say why.
import type { SensorDef, SensorTemplate } from '@/api/schema';
import {
  type SensorSource,
  sensorSource,
  sensorSourceText,
  sensorTypeText,
} from '@/domain/provenance';
import { Button, Group, Inset, ListRow } from '@/ui';
import { CalibrationEditor } from './CalibrationEditor';
import {
  CALIBRATION_SHORT_NOTE,
  calibrationEffectText,
  calibrationPointsText,
  limitsText,
} from './model';

const readOnlyReason = (source: SensorSource, canWrite: boolean): string => {
  if (source.kind === 'system') return 'System sensors are fixed and cannot be edited here.';
  if (source.kind === 'template')
    return `Template sensor from ${source.name}; templates are changed in the Routly console.`;
  if (!canWrite) return 'Calibration editing needs sensors.write, which your role does not allow.';
  return '';
};

export function SensorDefinition({
  unitId,
  sensor,
  templates,
  canWrite,
  editing,
  onEdit,
  onSaved,
  onSaving,
  onCancel,
}: {
  unitId: string;
  sensor: SensorDef;
  templates: readonly SensorTemplate[] | null;
  canWrite: boolean;
  editing: boolean;
  onEdit: () => void;
  onSaved: (answer: SensorDef, write: number) => void;
  onSaving: () => number;
  onCancel: () => void;
}) {
  const source = sensorSource(sensor, templates);
  const editable = canWrite && source.kind === 'unit';
  const reason = readOnlyReason(source, canWrite);
  return (
    <>
      <Group title={sensor.name} note={sensorSourceText(source)}>
        <ListRow
          title="Type"
          value={sensor.type === 'system' ? 'System' : sensorTypeText(sensor.type)}
          chevron={false}
        />
        <ListRow
          title="Formula"
          value={sensor.formula || 'None'}
          chevron={false}
          lines={2}
          untruncated
        />
        <ListRow title="Unit" value={sensor.unit || 'None'} chevron={false} />
        <ListRow title="Limits" value={limitsText(sensor)} chevron={false} />
        <ListRow
          title="Calibration"
          value={calibrationPointsText(sensor.calibration)}
          subtitle={
            sensor.calibration.length >= 2
              ? calibrationEffectText(sensor.calibration.length)
              : CALIBRATION_SHORT_NOTE
          }
          chevron={false}
          lines={4}
          untruncated
        />
        {editable ? (
          <Inset>
            <Button label={`Edit calibration of ${sensor.name}`} kind="tinted" onPress={onEdit} />
          </Inset>
        ) : (
          <ListRow
            title="Calibration editing"
            value="Read only"
            subtitle={reason}
            chevron={false}
            lines={3}
            untruncated
          />
        )}
      </Group>
      {editable && editing ? (
        <CalibrationEditor
          unitId={unitId}
          sensor={sensor}
          onSaved={onSaved}
          onSaving={onSaving}
          onCancel={onCancel}
        />
      ) : null}
    </>
  );
}
