// The unit's identity and map appearance. Readable without settings.write; editable fields send
// only what changed, and a device ID change asks first because the unit's history stays on it.
import { useRef, useState } from 'react';
import { UNIT_COLORS, UNIT_ICONS, type Unit } from '@/api/schema';
import { ask, Group, ListRow, RowField } from '@/ui';
import { PROTOCOL_NAMES, UNIT_PROTOCOLS, type UnitProtocol } from '@/units/drafts';
import { ModelPicker } from '@/units/ModelPicker';
import {
  type GeneralDraft,
  generalPatch,
  protocolText,
  unitColorLabel,
  unitIconLabel,
} from './generalDraft';

const protocolOf = (value: string | null): UnitProtocol | null =>
  UNIT_PROTOCOLS.find((one) => one === value) ?? null;

export function GeneralSettings({
  unit,
  draft,
  onChange,
  canWrite,
  draftMounted,
  busy = false,
}: {
  unit: Unit;
  draft: GeneralDraft;
  onChange: (update: (held: GeneralDraft) => GeneralDraft) => void;
  canWrite: boolean;
  draftMounted: boolean;
  busy?: boolean;
}) {
  const editable = canWrite && !busy;
  const writable = useRef(editable);
  writable.current = editable;
  const [pickingModel, setPickingModel] = useState(false);
  const showFields = canWrite || draftMounted;
  const identChanged = generalPatch(unit, draft).ident !== undefined;
  const configured = protocolOf(unit.expectedProtocol);
  const typed = configured !== null;
  // The picker follows the protocol the device reports, as command compatibility reads it, unless
  // the person has changed the protocol in this draft.
  const modelProtocol =
    draft.protocol !== configured
      ? draft.protocol
      : protocolOf(unit.protocol ?? unit.expectedProtocol);

  const change = (value: Partial<GeneralDraft>) => {
    if (!writable.current) return;
    onChange((held) => ({ ...held, ...value }));
  };

  const pick = (
    title: string,
    message: string,
    values: readonly string[],
    labels: readonly string[],
    apply: (value: string) => void,
  ) => {
    if (!writable.current) return;
    ask(
      title,
      labels.map((label) => ({ label })),
      (at) => {
        if (at === null) return;
        const value = values[at];
        if (value !== undefined) apply(value);
      },
      message,
    );
  };

  return (
    <>
      <Group
        title="Unit"
        note={
          identChanged
            ? 'History stays with the unit when its device ID changes.'
            : 'Changing the device ID keeps the unit and its history together.'
        }
      >
        {showFields ? (
          <>
            <RowField
              label="Name"
              value={draft.name}
              onChangeText={(name) => change({ name })}
              autoCapitalize="words"
              disabled={busy}
            />
            <RowField
              label="Plate"
              value={draft.plate}
              onChangeText={(plate) => change({ plate })}
              autoCapitalize="characters"
              disabled={busy}
            />
            <RowField
              label="VIN"
              value={draft.vin}
              onChangeText={(vin) => change({ vin })}
              autoCapitalize="characters"
              disabled={busy}
            />
            <ListRow
              title="Model"
              value={draft.model.trim() || 'None'}
              onPress={editable ? () => setPickingModel(true) : undefined}
              chevron={editable}
            />
            <RowField
              label="Device ID"
              value={draft.ident}
              onChangeText={(ident) => change({ ident })}
              autoCapitalize="characters"
              disabled={busy}
            />
            <ListRow
              title="Icon"
              value={unitIconLabel(draft.icon)}
              onPress={
                editable
                  ? () =>
                      pick(
                        'Icon',
                        'Choose the vehicle drawn on the map.',
                        UNIT_ICONS,
                        UNIT_ICONS.map(unitIconLabel),
                        (icon) => change({ icon: icon as Unit['icon'] }),
                      )
                  : undefined
              }
              chevron={editable}
            />
            <ListRow
              title="Colour"
              value={unitColorLabel(draft.color)}
              onPress={
                editable
                  ? () =>
                      pick(
                        'Colour',
                        'Choose the colour drawn on the map.',
                        UNIT_COLORS,
                        UNIT_COLORS.map(unitColorLabel),
                        (color) => change({ color: color as Unit['color'] }),
                      )
                  : undefined
              }
              chevron={editable}
            />
          </>
        ) : (
          <>
            <ListRow title="Name" value={unit.name} chevron={false} />
            <ListRow title="Plate" value={unit.plate || 'None'} chevron={false} />
            <ListRow title="VIN" value={unit.vin || 'None'} chevron={false} />
            <ListRow title="Model" value={unit.model || 'None'} chevron={false} />
            <ListRow title="Device ID" value={unit.ident} chevron={false} />
            <ListRow title="Icon" value={unitIconLabel(unit.icon)} chevron={false} />
            <ListRow title="Colour" value={unitColorLabel(unit.color)} chevron={false} />
          </>
        )}
      </Group>
      {pickingModel ? (
        <ModelPicker
          protocol={modelProtocol}
          value={draft.model}
          onSelect={(model) => {
            change({ model });
            setPickingModel(false);
          }}
          onCancel={() => setPickingModel(false)}
        />
      ) : null}
      <Group
        title="Protocol"
        note="What the unit is added as, and what its device ID is checked against."
      >
        {showFields ? (
          <>
            {unit.expectedProtocol === null ? (
              <ListRow
                title="Not specified"
                value={draft.protocol === null ? 'Current' : undefined}
                onPress={editable ? () => change({ protocol: null }) : undefined}
                chevron={false}
              />
            ) : null}
            {UNIT_PROTOCOLS.map((protocol) => (
              <ListRow
                key={protocol}
                title={PROTOCOL_NAMES[protocol]}
                value={draft.protocol === protocol ? 'Current' : undefined}
                onPress={editable ? () => change({ protocol }) : undefined}
                chevron={false}
              />
            ))}
            {!typed && unit.expectedProtocol !== null ? (
              <ListRow
                title={protocolText(unit.expectedProtocol, 'Not specified')}
                value={draft.protocol === null ? 'Current' : undefined}
                chevron={false}
              />
            ) : null}
          </>
        ) : (
          <ListRow
            title="Protocol"
            value={protocolText(unit.expectedProtocol, 'Not specified')}
            chevron={false}
          />
        )}
      </Group>
    </>
  );
}
