// Asking a camera's SD card for a chosen window: one validated POST, then the queue under Videos.
// The longest period is the signed-in person's install limit, measured in elapsed time.
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useAccess } from '@/api/access';
import { ApiError, call } from '@/api/client';
import { usePoll } from '@/api/hooks';
import { useSession } from '@/api/session';
import { usableChannels } from '@/domain/channels';
import {
  defaultPullDraft,
  PULL_MODES,
  PULL_QUALITIES,
  type PullDraft,
  type PullMode,
  type PullQuality,
  pullRequestBody,
} from '@/domain/pullRequest';
import { feel } from '@/lib/feel';
import { to } from '@/navigation/routes';
import { GUTTER } from '@/theme';
import { Busy, Button, Empty, Group, ListRow, Page, Refusal, RowField, Segments } from '@/ui';

const MODE_LABEL: Record<PullMode, string> = { now: 'Now', when_online: 'When online' };
const QUALITY_LABEL: Record<PullQuality, string> = { sd: 'SD', hd: 'HD' };

const modeChoices = PULL_MODES.map((value) => ({ value, label: MODE_LABEL[value] }));
const qualityChoices = PULL_QUALITIES.map((value) => ({ value, label: QUALITY_LABEL[value] }));

export function PullRequestForm({ initialUnit }: { initialUnit?: string }) {
  const { base, phase, me, readerTimezone, lost } = useSession();
  const { can } = useAccess();
  const units = usePoll('/v1/vehicles');
  const zone = readerTimezone ?? undefined;
  const longest = me?.limits.pullLongestMinutes;
  const cardNoteAllowed = can('card.write');
  const [draft, setDraft] = useState<PullDraft>(() =>
    defaultPullDraft(new Date(), zone, longest ?? 1),
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);

  useEffect(() => {
    if (!initialUnit || draft.vehicleId) return;
    if (units.data?.vehicles.some((unit) => unit.id === initialUnit))
      setDraft((held) => (held.vehicleId ? held : { ...held, vehicleId: initialUnit }));
  }, [initialUnit, units.data, draft.vehicleId]);

  if (me === null || longest === undefined)
    return (
      <Page>
        <Busy label="Reading your pull limit…" />
      </Page>
    );

  const change = (patch: Partial<PullDraft>) => {
    setFormError(null);
    setDraft((held) => ({ ...held, ...patch }));
  };
  const chooseUnit = (vehicleId: string) => change({ vehicleId, channels: [] });
  const toggleChannel = (n: number) =>
    change({
      channels: draft.channels.includes(n)
        ? draft.channels.filter((channel) => channel !== n)
        : [...draft.channels, n],
    });
  const selected = units.data?.vehicles.find((unit) => unit.id === draft.vehicleId) ?? null;
  const channels = usableChannels(selected);

  const submit = async () => {
    if (sending.current) return;
    const checked = pullRequestBody(draft, {
      longestMinutes: longest,
      zone,
      cardNoteAllowed,
    });
    if (!checked.body) {
      setFormError(checked.error);
      feel.refused();
      return;
    }
    if (phase !== 'in' || !base) {
      setFormError('Sign in to ask the camera for a pull.');
      feel.refused();
      return;
    }
    const body = checked.body;
    sending.current = true;
    setBusy(true);
    setFormError(null);
    let accepted = false;
    try {
      await call(base, 'post', '/v1/sd/requests', { body });
      accepted = true;
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) lost();
      setFormError(reason instanceof Error ? reason.message : String(reason));
      feel.refused();
    } finally {
      sending.current = false;
      setBusy(false);
    }
    if (accepted) {
      feel.done();
      router.replace(to('videos', { shelf: 'pulled' }));
    }
  };

  return (
    <Page>
      <Refusal inset>{units.error}</Refusal>
      {units.loading && !units.data ? (
        <Busy />
      ) : (
        <>
          <Group title="Unit" note="Choose the unit whose card holds the footage.">
            {units.data?.vehicles.length ? (
              units.data.vehicles.map((unit) => (
                <ListRow
                  key={unit.id}
                  title={unit.name}
                  subtitle={unit.plate}
                  icon={unit.id === draft.vehicleId ? 'checkmark.circle.fill' : 'circle'}
                  selected={unit.id === draft.vehicleId}
                  chevron={false}
                  onPress={() => chooseUnit(unit.id)}
                />
              ))
            ) : (
              <Empty icon="car">No units to pull from.</Empty>
            )}
          </Group>
          <Group
            title="Channels"
            note={
              selected
                ? 'Choose one or more camera channels off this card.'
                : 'Choose a unit first.'
            }
          >
            {selected ? (
              channels.length > 0 ? (
                channels.map((channel) => (
                  <ListRow
                    key={channel.n}
                    title={channel.name || `Channel ${channel.n}`}
                    icon={draft.channels.includes(channel.n) ? 'checkmark.circle.fill' : 'circle'}
                    selected={draft.channels.includes(channel.n)}
                    chevron={false}
                    onPress={() => toggleChannel(channel.n)}
                  />
                ))
              ) : (
                <Empty icon="video.slash">This unit has no usable camera channel.</Empty>
              )
            ) : null}
          </Group>
          <Group
            title="Period"
            note={`A pull is at most ${longest} minutes by elapsed time in ${zone ?? 'your local time zone'}. A clock change can make a wall-clock window longer or shorter.`}
          >
            <RowField
              label="From day"
              value={draft.fromDay}
              onChangeText={(fromDay) => change({ fromDay })}
              placeholder="YYYY-MM-DD"
            />
            <RowField
              label="From time"
              value={draft.fromClock}
              onChangeText={(fromClock) => change({ fromClock })}
              placeholder="HH:MM"
            />
            <RowField
              label="To day"
              value={draft.toDay}
              onChangeText={(toDay) => change({ toDay })}
              placeholder="YYYY-MM-DD"
            />
            <RowField
              label="To time"
              value={draft.toClock}
              onChangeText={(toClock) => change({ toClock })}
              placeholder="HH:MM"
            />
          </Group>
          <Group
            title="Mode"
            note="Now asks the camera at once and stops if it does not answer. When online waits until the camera next dials in."
          >
            <Segments
              choices={modeChoices}
              chosen={draft.mode}
              onChoose={(mode) => change({ mode })}
              label="Mode"
              style={{ margin: GUTTER }}
            />
          </Group>
          <Group title="Quality">
            <Segments
              choices={qualityChoices}
              chosen={draft.quality}
              onChoose={(quality) => change({ quality })}
              label="Quality"
              style={{ margin: GUTTER }}
            />
          </Group>
          {cardNoteAllowed ? (
            <Group
              title="Board card"
              note="Also puts a card on the board when the pull is asked, with this note as its first comment."
            >
              <RowField
                label="Card note"
                value={draft.cardNote}
                onChangeText={(cardNote) => change({ cardNote })}
                placeholder="Optional note"
              />
            </Group>
          ) : null}
          <Refusal inset>{formError}</Refusal>
          <Button
            label="Request the pull"
            busy={busy}
            onPress={() => void submit()}
            style={{ marginHorizontal: GUTTER }}
          />
          <Empty icon="sdcard">
            The install asks the camera; this phone only reads the queue from the install.
          </Empty>
        </>
      )}
    </Page>
  );
}
