import { useState } from 'react';
import { View } from 'react-native';

import type { Unit, UnitCard, UnitView } from '@/api/schema';
import { useSession } from '@/api/session';
import { usableChannels } from '@/domain/channels';
import { go } from '@/flows/go';
import { FleetMap } from '@/map';
import { LiveView } from '@/media';
import { ResultView } from '@/reports/render';
import { SPACE } from '@/theme';
import { Busy, Empty, Group, ListRow, Refusal } from '@/ui';
import { isReport, titleOf } from './model';
import { useUnitViewRun } from './useUnitViewRun';

/** Stored order is presentation order too: no sorting by geometry or native support. */
export function UnitViewCards({
  view,
  unit,
  groupIds,
}: {
  view: UnitView;
  unit: Unit;
  groupIds: string[];
}) {
  const cards = view.cards;
  if (cards.length === 0)
    return (
      <Empty icon="rectangle.on.rectangle">
        No cards have been saved for this unit. Console framing can limit a card to other units.
      </Empty>
    );
  return (
    <View style={{ gap: SPACE.lg }}>
      {cards.map((card) => (
        <UnitViewCard
          key={card.key}
          card={card}
          unit={unit}
          unitIds={[unit.id]}
          groupIds={groupIds}
        />
      ))}
    </View>
  );
}

export function UnitViewCard({
  card,
  unit,
  unitIds = [unit.id],
  groupIds = [],
}: {
  card: UnitCard;
  unit: Unit;
  unitIds?: string[];
  groupIds?: string[];
}) {
  const { measurement, readerTimezone } = useSession();
  const [collapsed, setCollapsed] = useState(false);
  const run = useUnitViewRun(card, unitIds, groupIds, !collapsed);
  return (
    <Group title={titleOf(card)}>
      <ListRow
        title={`${collapsed ? 'Expand' : 'Collapse'} ${titleOf(card)}`}
        icon={collapsed ? 'chevron.down' : 'chevron.up'}
        onPress={() => setCollapsed((value) => !value)}
        chevron={false}
      />
      {collapsed ? null : (
        <>
          {run.loading ? <Busy label="Asking the install for this card…" /> : null}
          {run.permission ? <Refusal>{run.permission}</Refusal> : null}
          {run.error ? <Refusal>{run.error}</Refusal> : null}
          {run.answer?.answer ? (
            <ResultView
              result={run.answer.answer}
              kind={run.answer.view.kind}
              units={measurement}
              zone={readerTimezone ?? undefined}
            />
          ) : null}
          {run.answer && !run.answer.answer && !run.error ? (
            <Empty>{run.answer.view.text?.trim() || 'This note is empty.'}</Empty>
          ) : null}
          {!isReport(card) ? <NativeCard card={card} unit={unit} /> : null}
        </>
      )}
    </Group>
  );
}

function NativeCard({ card, unit }: { card: UnitCard; unit: Unit }) {
  if (card.config.data === 'map' && card.config.show === 'map') {
    return (
      <View style={{ height: 240 }}>
        <FleetMap units={[unit]} selectedId={unit.id} fitLabel={`Centre ${unit.name}`} />
      </View>
    );
  }
  if (card.config.data === 'video' && card.config.show === 'video') {
    const first = usableChannels(unit)[0];
    if (!unit.connected || !first)
      return (
        <Empty icon="video.slash">
          This camera is offline. Its Standard view shows the latest status.
        </Empty>
      );
    return (
      <View style={{ height: 240 }}>
        <LiveView stream={{ vehicleId: unit.id, channel: first.n }} style={{ flex: 1 }} />
      </View>
    );
  }
  if (card.config.data === 'info' && card.config.show === 'list') {
    return (
      <ListRow
        title="Current information"
        subtitle="Open this unit’s existing Standard view."
        icon="sensor"
        onPress={go({ pathname: '/unit/[id]', params: { id: unit.id } })}
      />
    );
  }
  return (
    <Empty icon="rectangle.grid.2x2">
      This card is currently available in the console. Its title and place in this view are kept on
      Mobile.
    </Empty>
  );
}
