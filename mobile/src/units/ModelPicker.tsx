// A unit's model: the models the fleet already carries for the protocol, the catalogue's devices
// and families for it, and a search that saves a name the catalogue does not list as typed.
import { useState } from 'react';
import { useLoad } from '@/api/hooks';
import { Busy, Button, Group, ListRow, Refusal, Search } from '@/ui';
import { PROTOCOL_NAMES, type UnitProtocol } from './drafts';
import { modelKey, modelOptions } from './models';

const SEARCH = 'Search or type a model…';

function protocolLabel(protocol: UnitProtocol): string {
  return PROTOCOL_NAMES[protocol] ?? protocol;
}

export function ModelPicker({
  protocol,
  value,
  onSelect,
  onCancel,
}: {
  protocol: UnitProtocol | null;
  value: string;
  onSelect: (model: string) => void;
  onCancel: () => void;
}) {
  const catalogue = useLoad('/v1/unit-models');
  const fleet = useLoad('/v1/vehicles');
  const [query, setQuery] = useState('');
  const options = modelOptions({
    protocol,
    units: fleet.data?.vehicles ?? [],
    catalogue: catalogue.data?.models ?? [],
    chosen: value.trim() ? [value] : [],
  });
  const typed = query.trim();
  const needle = modelKey(typed);
  const shown = options.filter((one) => !needle || modelKey(one.name).includes(needle));
  const exact = options.find((one) => modelKey(one.name) === needle);
  const ranked = [
    { title: 'In the fleet', items: shown.filter((one) => one.count > 0) },
    {
      title: 'Catalogue',
      items: shown.filter((one) => one.count === 0 && !one.family),
    },
    { title: 'Families', items: shown.filter((one) => one.count === 0 && one.family) },
  ];
  const note =
    protocol === null
      ? 'Pick a protocol to see its models. A brand does not decide the protocol.'
      : `Models for ${protocolLabel(protocol)}. A brand does not decide the protocol.`;
  return (
    <>
      <Group note={note}>
        <Search value={query} onChangeText={setQuery} placeholder={SEARCH} />
      </Group>
      {catalogue.loading || fleet.loading ? <Busy label="Loading models…" /> : null}
      {catalogue.error ? (
        <>
          <Refusal>{catalogue.error}</Refusal>
          <Button label="Try the catalogue again" kind="plain" onPress={catalogue.reload} />
        </>
      ) : null}
      {fleet.error ? (
        <>
          <Refusal>{fleet.error}</Refusal>
          <Button label="Try the fleet again" kind="plain" onPress={fleet.reload} />
        </>
      ) : null}
      {typed && !exact ? (
        <Group>
          <ListRow title={`Use “${typed}”`} onPress={() => onSelect(typed)} chevron={false} />
        </Group>
      ) : null}
      {ranked.map(({ title, items }) =>
        items.length === 0 ? null : (
          <Group key={title} title={title}>
            {items.map((one) => (
              <ListRow
                key={one.name}
                title={one.name}
                subtitle={one.entry?.note ?? undefined}
                value={one.count > 0 ? String(one.count) : undefined}
                selected={modelKey(one.name) === modelKey(value)}
                onPress={() => onSelect(one.name)}
                chevron={false}
              />
            ))}
          </Group>
        ),
      )}
      <Group>
        {value.trim() !== '' ? (
          <ListRow title="None" onPress={() => onSelect('')} chevron={false} />
        ) : null}
        <ListRow title="Cancel" onPress={onCancel} chevron={false} />
      </Group>
    </>
  );
}
