// A mute started from one event changes only the reader's own alarm set. The event and its review
// stay as they are; the whole set is reloaded and sent with only this mute added.
import { useRef, useState } from 'react';
import { refreshMe, useAccountWrite } from '@/api/account';
import type { Event, Mute } from '@/api/schema';
import { useSession } from '@/api/session';
import { eventLabel } from '@/domain/meta';
import { feel } from '@/lib/feel';
import { ask, Group, ListRow, Refusal } from '@/ui';
import { MUTE_SPANS, muteUntil, saveNewMute } from './notifying';

interface Scope {
  label: string;
  mute: Omit<Mute, 'until'>;
}

function scopesFor(event: Event, unitName: string | null): Scope[] {
  const type = eventLabel(event.type);
  const unit = unitName ?? event.vehicleId;
  const scopes: Scope[] = [
    { label: `This event type: ${type}`, mute: { unitId: null, type: event.type } },
  ];
  if (event.vehicleId) {
    scopes.push(
      {
        label: `This type on this unit: ${type} on ${unit}`,
        mute: { unitId: event.vehicleId, type: event.type },
      },
      { label: `This unit: everything on ${unit}`, mute: { unitId: event.vehicleId, type: null } },
    );
  }
  scopes.push({ label: 'Everything', mute: { unitId: null, type: null } });
  return scopes;
}

export function EventMute({ event, unitName }: { event: Event; unitName: string | null }) {
  const { base, amend } = useSession();
  const put = useAccountWrite('put', '/v1/auth/notifying');
  const saving = useRef(false);
  const [savingNow, setSavingNow] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const scopes = scopesFor(event, unitName);

  const save = async (scope: Scope, span: (typeof MUTE_SPANS)[number]) => {
    if (saving.current) return;
    saving.current = true;
    setSavingNow(true);
    setFailure(null);
    put.clearError();
    try {
      const now = new Date();
      const selected: Mute = { ...scope.mute, until: muteUntil(span.value, now) };
      const result = await saveNewMute(
        selected,
        () => refreshMe(base),
        (payload) => put.send({ body: payload }),
        now,
      );
      if (!result.ok) {
        setFailure(result.reason);
        feel.refused();
        return;
      }
      amend({ notifying: result.notifying });
      feel.done();
    } finally {
      saving.current = false;
      setSavingNow(false);
    }
  };

  const start = () => {
    ask(
      'Mute which alarms?',
      scopes.map((scope) => ({ label: scope.label })),
      (at) => {
        const scope = at === null ? undefined : scopes[at];
        if (!scope) return;
        ask(
          'Mute until when?',
          MUTE_SPANS.map((span) => ({ label: span.label })),
          (when) => {
            const span = when === null ? undefined : MUTE_SPANS[when];
            if (span) void save(scope, span);
          },
          'Only your own alarms are muted, and a mute is skipped rather than delivered later.',
        );
      },
    );
  };

  return (
    <>
      <Group title="Alarms">
        <ListRow
          title="Mute alarms from this event"
          subtitle="Only your own alarms; the event and its review do not change"
          icon="bell.slash"
          value={savingNow ? 'Saving…' : undefined}
          onPress={savingNow ? undefined : start}
          chevron={!savingNow}
        />
      </Group>
      <Refusal inset>{failure ?? put.error}</Refusal>
    </>
  );
}
