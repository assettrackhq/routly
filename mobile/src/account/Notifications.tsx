// Every choice that decides which alarms reach the signed-in person. The install stores the set
// whole, so every write reloads the person first and lays only this person's edits over the fresh
// answer; a refused or offline write leaves the form standing.
import { useRef, useState } from 'react';
import { Switch } from 'react-native';
import { refreshMe, useAccountWrite } from '@/api/account';
import { useLoad } from '@/api/hooks';
import { same } from '@/api/same';
import type { Notifying } from '@/api/schema';
import { useSession } from '@/api/session';
import { eventLabel, severityLabel } from '@/domain/meta';
import { feel } from '@/lib/feel';
import { Button, Group, Inset, ListRow, Page, Refusal } from '@/ui';
import { MutesSection } from './MutesSection';
import { ManyChoices, OneChoices } from './NotificationChoices';
import { mergeNotifying, notifyingOf, SEVERITIES, saveNotifying, severityValue } from './notifying';
import { QuietHoursSection } from './QuietHoursSection';

const SEVERITY_CHOICES = SEVERITIES.map((value) => ({
  id: String(value),
  label: `${value} · ${severityLabel(value)}`,
}));

export default function NotificationsScreen() {
  const { me, base, amend } = useSession();
  const initial = useRef(notifyingOf(me?.notifying)).current;
  const [held, setHeld] = useState<Notifying>(initial);
  const heldRef = useRef(initial);
  const baselineRef = useRef(initial);
  const saving = useRef(false);
  const pending = useRef(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [needsRetry, setNeedsRetry] = useState(false);
  const put = useAccountWrite('put', '/v1/auth/notifying');
  const settings = useLoad('/v1/settings');
  const groups = useLoad('/v1/unit-groups');
  const vehicles = useLoad('/v1/vehicles');
  const zone = me?.readerTimezone ?? undefined;

  const flush = async () => {
    if (saving.current) return;
    saving.current = true;
    try {
      while (pending.current) {
        pending.current = false;
        const want = heldRef.current;
        if (same(want, baselineRef.current)) {
          setNeedsRetry(false);
          continue;
        }
        const previous = baselineRef.current;
        setFailure(null);
        put.clearError();
        const saved = await saveNotifying(
          previous,
          want,
          () => refreshMe(base),
          (payload) => put.send({ body: payload }),
        );
        if (!saved.ok) {
          pending.current = false;
          setFailure(saved.reason);
          setNeedsRetry(true);
          feel.refused();
          break;
        }
        const body = saved.notifying;
        baselineRef.current = body;
        setNeedsRetry(false);
        if (same(heldRef.current, want)) {
          heldRef.current = body;
          setHeld(body);
        } else {
          const rebased = mergeNotifying(want, heldRef.current, body);
          heldRef.current = rebased;
          setHeld(rebased);
        }
        amend({ notifying: body });
        feel.done();
      }
    } finally {
      saving.current = false;
    }
  };

  const change = (make: (current: Notifying) => Notifying) => {
    const next = make(heldRef.current);
    if (same(next, heldRef.current)) return;
    heldRef.current = next;
    setHeld(next);
    pending.current = true;
    void flush();
  };

  const retry = () => {
    if (saving.current) return;
    pending.current = true;
    setFailure(null);
    put.clearError();
    void flush();
  };

  const eventTypes = [...new Set([...(settings.data?.eventTypes ?? []), ...held.types])].map(
    (id) => ({ id, label: eventLabel(id) }),
  );
  const groupList = groups.data?.groups ?? [];
  const knownGroups = new Set(groupList.map((group) => group.id));
  const groupChoices = [
    ...groupList.map((group) => ({ id: group.id, label: group.name })),
    ...held.groups
      .filter((id) => !knownGroups.has(id))
      .map((id) => ({ id, label: groups.data ? 'Deleted group' : id })),
  ];
  const units = (vehicles.data?.vehicles ?? []).map((unit) => ({ id: unit.id, name: unit.name }));
  const typeNames = [
    ...new Set([
      ...(settings.data?.eventTypes ?? []),
      ...held.types,
      ...held.mutes.flatMap((mute) => (mute.type ? [mute.type] : [])),
    ]),
  ];
  const readError = settings.error ?? groups.error ?? vehicles.error;

  return (
    <Page>
      <Group
        title="Browser notifications"
        note="Browser notifications come from the console in a browser. This app does not deliver alarms while it is closed."
      >
        <ListRow
          title="Browser notifications"
          subtitle="Allow the console in a browser to reach you"
          trailing={
            <Switch
              accessibilityLabel="Browser notifications"
              value={held.desktop}
              onValueChange={(desktop) => change((current) => ({ ...current, desktop }))}
            />
          }
          chevron={false}
        />
      </Group>
      <OneChoices
        title="Lowest severity that alerts"
        note="Nothing milder than this reaches you, all the way from 0 to 10."
        choices={SEVERITY_CHOICES}
        chosen={String(held.atLeast)}
        onChoose={(id) => change((current) => ({ ...current, atLeast: severityValue(Number(id)) }))}
      />
      <ManyChoices
        title="Event types"
        note="No chosen type reads as every type."
        allLabel="Every type"
        allSubtitle="No type filter"
        choices={eventTypes}
        chosen={held.types}
        onChange={(types) => change((current) => ({ ...current, types }))}
      />
      <ManyChoices
        title="Unit groups"
        note="No chosen group is the whole fleet. With groups chosen, a unit in no group raises no alarm."
        allLabel="Whole fleet"
        allSubtitle="No group filter"
        choices={groupChoices}
        chosen={held.groups}
        onChange={(groupsChosen) => change((current) => ({ ...current, groups: groupsChosen }))}
      />
      <QuietHoursSection
        quiet={held.quiet}
        onChange={(quiet) => change((current) => ({ ...current, quiet }))}
      />
      <MutesSection
        mutes={held.mutes}
        units={units}
        types={typeNames}
        zone={zone}
        onChange={(changeMutes) =>
          change((current) => ({ ...current, mutes: changeMutes(current.mutes) }))
        }
      />
      <Refusal inset>{failure ?? put.error ?? readError}</Refusal>
      {needsRetry ? (
        <Inset>
          <Button label="Try saving again" kind="plain" onPress={retry} />
        </Inset>
      ) : null}
    </Page>
  );
}
