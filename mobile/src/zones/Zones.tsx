// Every zone the install keeps, with native authoring and zone-group management when permitted.
import { useState } from 'react';
import { View } from 'react-native';
import { accessDecision, useAccess } from '@/api/access';
import { readFailure } from '@/api/failure';
import { useLoad, usePoll } from '@/api/hooks';
import { zonesInGroup } from '@/domain/zones';
import { go } from '@/flows/go';
import { to } from '@/navigation/routes';
import { RADIUS, SPACE, useTheme } from '@/theme';
import { Busy, Button, Chips, Empty, Group, Inset, ListRow, Page, Refusal } from '@/ui';
import { NewZoneGroup } from './NewZoneGroup';

const SWATCH = 18;

function ColourDot({ colour }: { colour: string }) {
  const { c } = useTheme();
  const safe = /^#[0-9a-fA-F]{3,8}$/.test(colour) ? colour : c.quiet;
  return (
    <View
      accessible
      accessibilityLabel={`Colour ${colour}`}
      style={{ width: SWATCH, height: SWATCH, borderRadius: RADIUS.pill, backgroundColor: safe }}
    />
  );
}

export function Zones() {
  const zones = usePoll('/v1/zones');
  const groups = useLoad('/v1/zone-groups');
  const access = useAccess();
  const decision = accessDecision(access, 'zones.write');
  const canWrite = decision.state === 'ready';
  const [groupId, setGroupId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const choices = (groups.data?.groups ?? []).map((group) => ({
    value: group.id,
    label: group.name,
  }));
  const shown = zonesInGroup(zones.data?.zones ?? [], groupId, groups.data?.groups ?? []);
  if (zones.loading) return <Busy label="Asking the install for the zones…" />;
  const failure = zones.error ? readFailure(zones.error, zones.cause) : null;
  return (
    <Page>
      {failure ? <Refusal inset>{failure}</Refusal> : null}
      {groups.error ? <Refusal inset>{readFailure(groups.error, groups.cause)}</Refusal> : null}
      {decision.state === 'unavailable' ? <Refusal inset>{decision.message}</Refusal> : null}
      {canWrite ? (
        <Inset gap={8}>
          <Button label="New zone" kind="tinted" onPress={go(to('newZone'))} />
          <Button
            label="New zone group"
            kind="tinted"
            disabled={adding}
            onPress={() => setAdding(true)}
          />
        </Inset>
      ) : null}
      {adding ? (
        <NewZoneGroup
          canWrite={canWrite}
          onAdded={() => {
            setAdding(false);
            groups.reload();
          }}
          onCancel={() => setAdding(false)}
        />
      ) : null}
      {choices.length > 0 ? (
        <View style={{ gap: SPACE.sm }}>
          <Chips label="Zone group" choices={choices} chosen={groupId} onChoose={setGroupId} />
        </View>
      ) : null}
      {zones.data ? (
        <Group
          title={`Zones${groupId ? ` in ${choices.find((choice) => choice.value === groupId)?.label ?? groupId}` : ''}`}
        >
          {shown.length === 0 ? (
            <Empty>
              {groupId ? 'No zones in this zone group.' : 'No zones on this install yet.'}
            </Empty>
          ) : (
            shown.map((zone) => (
              <ListRow
                key={zone.id}
                title={zone.name}
                subtitle={zone.description ?? 'No description'}
                value={`${zone.unitsInside} inside`}
                icon="mappin.and.ellipse"
                trailing={<ColourDot colour={zone.colour} />}
                lines={2}
                onPress={go(to('zone', { id: zone.id }))}
              />
            ))
          )}
        </Group>
      ) : null}
      <Group title="Zone groups">
        {(groups.data?.groups ?? []).length === 0 && !groups.error ? (
          <Empty>No zone groups yet.</Empty>
        ) : (
          (groups.data?.groups ?? []).map((group) => (
            <ListRow
              key={group.id}
              title={group.name}
              value={`${group.zoneIds.length} ${group.zoneIds.length === 1 ? 'zone' : 'zones'}`}
              icon="rectangle.3.group"
              onPress={go(to('zoneGroup', { id: group.id }))}
            />
          ))
        )}
      </Group>
    </Page>
  );
}
