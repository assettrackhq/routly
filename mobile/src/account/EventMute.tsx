// A mute started from one event changes only the reader's own alarm set. The event and its review
// stay as they are; the whole set is reloaded and sent with only this mute added.
import { useRef } from 'react';
import { refreshMe, useAccountWrite } from '@/api/account';
import type { Event, Mute } from '@/api/schema';
import { useSession } from '@/api/session';
import { eventLabel } from '@/domain/meta';
import { feel } from '@/lib/feel';
import { ask, Group, ListRow, Refusal } from '@/ui';
import { addMute, liveMutes, MUTE_SPANS, muteUntil, notifyingOf, saveNotifying } from './notifying';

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
  const { me, base, amend } = useSession();
  const put = useAccountWrite('put', '/v1/auth/notifying');
  const saving = useRef(false);
  const scopes = scopesFor(event, unitName);

  const save = async (scope: Scope, span: (typeof MUTE_SPANS)[number]) => {
    if (saving.current) return;
    saving.current = true;
    try {
      const previous = notifyingOf(me?.notifying);
      const now = new Date();
      const held = {
        ...previous,
        mutes: addMute(liveMutes(previous.mutes, now), {
          ...scope.mute,
          until: muteUntil(span.value, now),
        }),
      };
      const body = await saveNotifying(
        previous,
        held,
        () => refreshMe(base),
        (payload) => put.send({ body: payload }),
        now,
      );
      if (body === null) {
        feel.refused();
        return;
      }
      amend({ notifying: body });
      feel.done();
    } finally {
      saving.current = false;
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
          onPress={put.busy ? undefined : start}
          chevron={!put.busy}
        />
      </Group>
      <Refusal inset>{put.error}</Refusal>
    </>
  );
}
