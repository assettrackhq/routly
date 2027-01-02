// One zone: readable details stay useful without zones.write; editing is an explicit native form.
import { Stack } from 'expo-router';
import { useRef, useState } from 'react';
import { accessDecision, useAccess } from '@/api/access';
import { readFailure } from '@/api/failure';
import { usePoll } from '@/api/hooks';
import type { Zone as ZoneRecord } from '@/api/schema';
import { useSession } from '@/api/session';
import { zoneGroupMemberships, zoneShapeFacts, zoneUnitApplications } from '@/domain/zones';
import { shortDistance } from '@/lib/format';
import { ZoneMap } from '@/map';
import { RecordMissing } from '@/navigation/RecordMissing';
import { to } from '@/navigation/routes';
import { SPACE } from '@/theme';
import { Busy, Button, Group, Inset, ListRow, Page, Refusal, Txt } from '@/ui';
import { DeleteZone } from './DeleteZone';
import { useZoneReceipt } from './receipt';
import { zoneShapeText } from './shape';
import { SavedZoneNote, ZoneEditor } from './ZoneEditor';
import { ZoneVisits } from './ZoneVisits';

function ShapeRows({ zone }: { zone: ZoneRecord }) {
  const { measurement } = useSession();
  const facts = zoneShapeFacts(zone.shape);
  return (
    <>
      <Group title="Shape">
        <ListRow
          title={facts.kind === 'circle' ? 'Circle' : facts.kind === 'line' ? 'Line' : 'Polygon'}
          value={
            facts.kind === 'circle'
              ? `Radius ${shortDistance(facts.radiusM ?? 0, measurement)}`
              : facts.kind === 'line'
                ? `Width ${shortDistance(facts.widthM ?? 0, measurement)}`
                : `${facts.areas} ${facts.areas === 1 ? 'area' : 'areas'}`
          }
          chevron={false}
        />
        {facts.kind !== 'circle' ? (
          <ListRow
            title="Points"
            value={`${facts.points} ${facts.points === 1 ? 'point' : 'points'}`}
            chevron={false}
          />
        ) : null}
        {facts.kind === 'polygon' ? (
          <ListRow
            title="Holes"
            value={`${facts.holes ?? 0} ${facts.holes === 1 ? 'hole' : 'holes'}`}
            chevron={false}
          />
        ) : null}
      </Group>
      <Inset>
        <Txt face="subhead" tone="muted">
          {zoneShapeText(zone.shape, measurement)}
        </Txt>
      </Inset>
    </>
  );
}

export function Zone({ id, createdAt }: { id: string; createdAt?: string }) {
  return <ZoneDetail key={id} id={id} createdAt={createdAt} />;
}

function ZoneDetail({ id, createdAt }: { id: string; createdAt?: string }) {
  const zone = usePoll('/v1/zones/{id}', { params: { id } });
  const units = usePoll('/v1/unit-groups');
  const groups = usePoll('/v1/zone-groups');
  const access = useAccess();
  const decision = accessDecision(access, 'zones.write');
  const canWrite = decision.state === 'ready';
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState<ZoneRecord | null>(null);
  const receipt = useZoneReceipt(id, createdAt);
  const accepted = saved ?? receipt;
  const caughtUp = useRef<string | null>(null);
  // A poll keeps its previous answer while the route id changes and after that id's read fails.
  const committed = useRef<string | null>(null);
  if (!zone.pending && zone.data && !zone.error) committed.current = id;
  const heldAnswer =
    !zone.pending && zone.data && (!zone.error || committed.current === id) ? zone.data : null;
  if (zone.loading || zone.pending) return <Busy label="Finding the zone…" />;
  if (!heldAnswer) {
    return (
      <RecordMissing fallback={to('zones')}>
        {readFailure(zone.error ?? 'This zone is no longer available.', zone.cause)}
      </RecordMissing>
    );
  }
  // A matching poll retires this accepted answer once; a later failed read does not restore it.
  if (
    accepted &&
    !zone.pending &&
    !zone.error &&
    zone.data !== null &&
    Date.parse(zone.data.updatedAt) >= Date.parse(accepted.updatedAt)
  ) {
    caughtUp.current = `${id}:${accepted.updatedAt}`;
  }
  const held =
    accepted && caughtUp.current !== `${id}:${accepted.updatedAt}`
      ? { ...accepted, unitsInside: heldAnswer.unitsInside }
      : heldAnswer;
  if (editing) {
    return (
      <ZoneEditor
        original={held}
        canWrite={canWrite}
        onSaved={(answer) => {
          setSaved(answer);
          setEditing(false);
        }}
      />
    );
  }
  const applies =
    units.loading && held.unitGroups.length > 0
      ? ['Loading unit groups…']
      : units.error && !units.data && held.unitGroups.length > 0
        ? ['Unit groups unavailable']
        : zoneUnitApplications(held, units.data?.groups ?? []);
  const belongs = groups.loading
    ? ['Loading zone groups…']
    : groups.error && !groups.data
      ? ['Zone groups unavailable']
      : zoneGroupMemberships(held, groups.data?.groups ?? []);
  return (
    <Page>
      <Stack.Screen options={{ title: held.name }} />
      {zone.error ? <Refusal inset>{readFailure(zone.error, zone.cause)}</Refusal> : null}
      {units.error ? <Refusal inset>{readFailure(units.error, units.cause)}</Refusal> : null}
      {groups.error ? <Refusal inset>{readFailure(groups.error, groups.cause)}</Refusal> : null}
      {accepted ? <SavedZoneNote zone={accepted} /> : null}
      <ZoneMap
        zone={held}
        fallback={
          <Txt face="subhead" tone="muted" align="center" style={{ padding: SPACE.lg }}>
            The map is unavailable. The shape is still described below.
          </Txt>
        }
      />
      <ShapeRows zone={held} />
      <Group title="Details">
        <ListRow title="Name" value={held.name} chevron={false} />
        <ListRow title="Colour" value={held.colour} chevron={false} />
        <ListRow
          title="Description"
          value={held.description ?? 'No description'}
          lines={2}
          chevron={false}
        />
        <ListRow title="Inside now" value={`${held.unitsInside} inside`} chevron={false} />
      </Group>
      <Group title="Applies to">
        <ListRow title="Unit groups" subtitle={applies.join(', ')} lines={2} chevron={false} />
        <ListRow
          title="Zone groups"
          subtitle={belongs.length > 0 ? belongs.join(', ') : 'Not in a zone group'}
          lines={2}
          chevron={false}
        />
      </Group>
      <ZoneVisits key={id} zoneId={id} />
      {canWrite ? (
        <Inset gap={8}>
          <Button label="Edit zone" kind="tinted" onPress={() => setEditing(true)} />
          <DeleteZone id={id} canWrite />
        </Inset>
      ) : null}
    </Page>
  );
}
