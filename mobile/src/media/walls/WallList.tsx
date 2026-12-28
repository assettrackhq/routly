import { usePoll, useSend } from '@/api/hooks';
import type { Layout } from '@/api/schema';
import { go } from '@/flows/go';
import { feel } from '@/lib/feel';
import { to } from '@/navigation/routes';
import { GUTTER } from '@/theme';
import { ask, Busy, Button, Empty, Group, ListRow, Page, Refusal } from '@/ui';

export function WallList() {
  const walls = usePoll('/v1/live/layouts');
  const remove = useSend('delete', '/v1/live/layouts/{id}');
  const forget = (wall: Layout) =>
    ask(
      `Delete ${wall.name}?`,
      [{ label: 'Delete wall', destructive: true }],
      async (at) => {
        if (at !== 0) return;
        if ((await remove.send({ params: { id: wall.id } })) === null) return feel.refused();
        feel.done();
        walls.reload();
      },
      'Only this saved arrangement is removed. Units and their recordings stay on the install.',
    );
  return (
    <Page>
      <Button
        label="New live wall"
        icon="plus"
        onPress={go(to('newWall'))}
        style={{ marginHorizontal: GUTTER }}
      />
      <Refusal inset>{walls.error ?? remove.error}</Refusal>
      <Group note="Your saved walls belong to you on this install. Open one to start its admitted cameras.">
        {walls.loading ? <Busy /> : null}
        {!walls.loading && !walls.error && walls.data?.layouts.length === 0 ? (
          <Empty icon="rectangle.grid.2x2">
            No live walls yet. Add cameras and save an arrangement to open it here.
          </Empty>
        ) : null}
        {walls.data?.layouts.map((wall) => (
          <ListRow
            key={wall.id}
            title={wall.name}
            subtitle={`${wall.tiles.length} ${wall.tiles.length === 1 ? 'camera' : 'cameras'}`}
            icon="rectangle.grid.2x2"
            onPress={go(to('wall', { id: wall.id }))}
            trailing={
              <Button
                label="Delete"
                kind="danger"
                busy={remove.busy}
                onPress={() => forget(wall)}
              />
            }
          />
        ))}
      </Group>
    </Page>
  );
}
