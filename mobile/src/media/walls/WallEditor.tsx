import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useLoad, usePoll, useSend } from '@/api/hooks';
import { usableChannels } from '@/domain/channels';
import { feel } from '@/lib/feel';
import { to } from '@/navigation/routes';
import { GUTTER, SPACE } from '@/theme';
import { Busy, Button, Empty, Field, Group, Inset, ListRow, Page, Refusal } from '@/ui';

import {
  copyForEditing,
  type DraftTile,
  moveTile,
  sameCamera,
  tileName,
  uniqueWallName,
} from './model';

export function WallEditor({ from }: { from?: string }) {
  const walls = useLoad('/v1/live/layouts');
  const units = usePoll('/v1/vehicles');
  const save = useSend('post', '/v1/live/layouts');
  const original = from ? walls.data?.layouts.find((wall) => wall.id === from) : undefined;
  const [name, setName] = useState('');
  const [tiles, setTiles] = useState<DraftTile[]>([]);
  const saving = useRef(false);
  const active = useRef(true);
  const initialized = useRef<string | undefined>(undefined);
  const [formError, setFormError] = useState<string | null>(null);
  useEffect(
    () => () => {
      active.current = false;
    },
    [],
  );
  useEffect(() => {
    if (!original || initialized.current === from) return;
    initialized.current = from;
    const copy = copyForEditing(original);
    setName(uniqueWallName(copy.name, walls.data?.layouts ?? []));
    setTiles(copy.tiles);
  }, [from, original, walls.data?.layouts]);
  const patch = (at: number, change: Partial<DraftTile>) =>
    setTiles((held) => held.map((tile, index) => (index === at ? { ...tile, ...change } : tile)));
  const add = (tile: DraftTile) => {
    if (!tiles.some((held) => sameCamera(held, tile))) setTiles((held) => [...held, tile]);
  };
  const submit = async () => {
    if (saving.current) return;
    const typed = name.trim();
    const chosen = typed || uniqueWallName('', walls.data?.layouts ?? []);
    if (walls.data?.layouts.some((wall) => wall.name === chosen)) {
      setFormError(
        `A wall named “${chosen}” already exists. Choose another name; saving never replaces an existing wall.`,
      );
      feel.refused();
      return;
    }
    saving.current = true;
    setFormError(null);
    try {
      const saved = await save.send({ body: { name: chosen, tiles } });
      if (!saved) {
        if (active.current) feel.refused();
        return;
      }
      if (!active.current) return;
      feel.done();
      router.replace(to('wall', { id: saved.id }));
    } finally {
      saving.current = false;
    }
  };
  const ready = from === undefined || initialized.current === from;
  if (!walls.data)
    return <Page>{walls.error ? <Refusal inset>{walls.error}</Refusal> : <Busy />}</Page>;
  if (from && !original)
    return (
      <Page>
        <Refusal inset>The wall to copy is no longer saved on the install.</Refusal>
      </Page>
    );
  if (!ready)
    return (
      <Page>
        <Busy label="Reading the wall to copy…" />
      </Page>
    );
  return (
    <Page>
      <Inset>
        <Field
          label="Wall name"
          value={name}
          onChangeText={(text) => {
            setName(text);
            setFormError(null);
          }}
          placeholder={original ? `${original.name} copy` : 'Live wall'}
          autoCapitalize="sentences"
        />
      </Inset>
      {from ? (
        <Group note="The contract has no update operation. Saving keeps this as a new wall and leaves the original unchanged; delete the original separately if you no longer need it.">
          <ListRow title="This is a new save" icon="doc.on.doc" chevron={false} />
        </Group>
      ) : null}
      <Refusal inset>{formError ?? units.error ?? save.error}</Refusal>
      <Group
        title="Arrangement"
        note="Move cameras into playback priority order and choose one or two columns for each tile."
      >
        {tiles.length === 0 ? <Empty icon="rectangle.grid.2x2">Add a camera below.</Empty> : null}
        {tiles.map((tile, at) => {
          const unit = units.data?.vehicles.find((held) => held.id === tile.vehicleId);
          return (
            <ListRow
              key={`${tile.vehicleId}:${tile.channel}`}
              title={tileName(tile, unit)}
              subtitle={`${tile.span === 2 ? 'Two' : 'One'} columns · position ${at + 1}`}
              icon="video"
              chevron={false}
              untruncated
              trailing={
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', maxWidth: 150 }}>
                  <Button
                    label={`Move ${tileName(tile, unit)} up`}
                    kind="plain"
                    disabled={at === 0}
                    onPress={() => setTiles((held) => moveTile(held, at, at - 1))}
                  />
                  <Button
                    label={`Move ${tileName(tile, unit)} down`}
                    kind="plain"
                    disabled={at === tiles.length - 1}
                    onPress={() => setTiles((held) => moveTile(held, at, at + 1))}
                  />
                  <Button
                    label={`Make ${tileName(tile, unit)} ${tile.span === 2 ? 'narrow' : 'wide'}`}
                    kind="plain"
                    onPress={() => patch(at, { span: tile.span === 2 ? 1 : 2 })}
                  />
                  <Button
                    label={`Remove ${tileName(tile, unit)}`}
                    kind="danger"
                    onPress={() => setTiles((held) => held.filter((_, index) => index !== at))}
                  />
                </View>
              }
            />
          );
        })}
      </Group>
      <Button
        label={from ? 'Save as a new wall' : 'Save live wall'}
        icon="checkmark"
        disabled={tiles.length === 0}
        busy={save.busy}
        onPress={() => void submit()}
        style={{ marginHorizontal: GUTTER }}
      />
      <Group
        title="Add cameras"
        note="Only switched-on channels without a reported video loss are offered."
      >
        {units.loading ? <Busy /> : null}
        {!units.loading && units.data?.vehicles.length === 0 ? (
          <Empty icon="car">No units are available on this install.</Empty>
        ) : null}
        {units.data?.vehicles.flatMap((unit) =>
          usableChannels(unit).map((channel) => {
            const tile = { vehicleId: unit.id, channel: channel.n, span: 1 as const };
            const added = tiles.some((held) => sameCamera(held, tile));
            return (
              <ListRow
                key={`${unit.id}:${channel.n}`}
                title={tileName(tile, unit)}
                subtitle={unit.connected ? 'Connected' : 'Offline · can still be saved'}
                icon={added ? 'checkmark.circle.fill' : 'plus.circle'}
                chevron={false}
                onPress={added ? undefined : () => add(tile)}
              />
            );
          }),
        )}
        <View style={{ height: SPACE.sm }} />
      </Group>
    </Page>
  );
}
