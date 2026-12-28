import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';
import { usePoll, useSend } from '@/api/hooks';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { go } from '@/flows/go';
import { feel } from '@/lib/feel';
import { goLive, to } from '@/navigation/routes';
import { FIXED, GUTTER, SPACE } from '@/theme';
import { ask, Busy, Button, Empty, Group, Refusal, Txt } from '@/ui';
import { admit, initiallyPlaying } from './model';
import { WallTile } from './WallTile';

const TABLET_WIDTH = 700;

export function LiveWall({ id }: { id: string }) {
  const { me } = useSession();
  const walls = usePoll('/v1/live/layouts');
  const units = usePoll('/v1/vehicles');
  const remove = useSend('delete', '/v1/live/layouts/{id}');
  const [playing, setPlaying] = useState<string[]>([]);
  const [stopped, setStopped] = useState<ReadonlySet<string>>(new Set());
  const wall = walls.data?.layouts.find((held) => held.id === id);
  const cap = Math.min(LIMITS.gridLive, me?.limits.liveTilesMost ?? 0);
  const { width: windowWidth } = useWindowDimensions();
  const columns = windowWidth >= TABLET_WIDTH ? 4 : 2;
  const available = Math.min(windowWidth, 1024) - GUTTER * 2 - SPACE.sm * (columns - 1);
  const column = Math.max(0, available / columns);
  useEffect(() => {
    setPlaying(initiallyPlaying(wall?.tiles ?? [], cap));
    setStopped(new Set());
  }, [wall?.tiles, cap]);
  if (walls.loading || me === null) return <Busy />;
  if (!wall)
    return (
      <Group>
        <Refusal>{walls.error ?? 'This wall is no longer saved on the install.'}</Refusal>
      </Group>
    );
  const unitById = new Map(units.data?.vehicles.map((unit) => [unit.id, unit]));
  const start = (tileId: string) => {
    setPlaying((held) => admit(held, tileId, cap));
    setStopped((held) => {
      const next = new Set(held);
      next.delete(tileId);
      return next;
    });
  };
  const stop = (tileId: string) => {
    setPlaying((held) => held.filter((heldId) => heldId !== tileId));
    setStopped((held) => new Set(held).add(tileId));
  };
  const stopAll = () => {
    setPlaying([]);
    setStopped(new Set(wall.tiles.map((tile) => tile.id)));
  };
  const forget = () =>
    ask(
      `Delete ${wall.name}?`,
      [{ label: 'Delete wall', destructive: true }],
      async (at) => {
        if (at !== 0) return;
        if ((await remove.send({ params: { id: wall.id } })) === null) return feel.refused();
        feel.done();
        router.back();
      },
      'Only this saved arrangement is removed. Units and their recordings stay on the install.',
    );
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: FIXED.ground }}
      contentContainerStyle={{ gap: SPACE.lg, paddingVertical: GUTTER }}
    >
      <View style={{ paddingHorizontal: GUTTER, gap: SPACE.sm }}>
        <Txt face="title2" style={{ color: FIXED.ink }}>
          {wall.name}
        </Txt>
        <Txt face="footnote" style={{ color: FIXED.inkDim }}>
          {cap} {cap === 1 ? 'tile plays' : 'tiles play'} at once: the lower of the app limit (
          {LIMITS.gridLive}) and your install limit ({me.limits.liveTilesMost}). Starting a paused
          tile pauses the oldest playing tile when full. A missing unit opens no stream.
        </Txt>
        <Refusal>{units.error ?? remove.error}</Refusal>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm }}>
          <Button label="Stop all" kind="tinted" onPress={stopAll} />
          <Button label="Change wall" kind="tinted" onPress={go(to('newWall', { from: id }))} />
          <Button label="Delete wall" kind="danger" busy={remove.busy} onPress={forget} />
        </View>
        <Txt face="footnote" style={{ color: FIXED.inkDim }}>
          Changing a wall saves a new arrangement. The install has no operation for updating a saved
          wall.
        </Txt>
      </View>
      {wall.tiles.length === 0 ? <Empty icon="video.slash">This wall has no cameras.</Empty> : null}
      {units.loading ? <Busy label="Checking the wall’s units…" /> : null}
      {!units.loading && units.data ? (
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: SPACE.sm,
            paddingHorizontal: GUTTER,
            maxWidth: 1024,
            alignSelf: 'center',
          }}
        >
          {wall.tiles.map((tile) => (
            <WallTile
              key={tile.id}
              tile={tile}
              unit={unitById.get(tile.vehicleId)}
              on={playing.includes(tile.id)}
              stopped={stopped.has(tile.id)}
              canStart={cap > 0}
              width={column * tile.span + SPACE.sm * (tile.span - 1)}
              onStart={() => start(tile.id)}
              onStop={() => stop(tile.id)}
              onOpen={go(goLive(tile.vehicleId, tile.channel))}
            />
          ))}
        </View>
      ) : null}
    </ScrollView>
  );
}
