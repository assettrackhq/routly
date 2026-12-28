import type { Layout, NewLayout, Tile, Unit } from '@/api/schema';

export type DraftTile = NewLayout['tiles'][number];

/** The saved order is playback priority; manual admission pauses the oldest tile at a full cap. */
export function admit(current: readonly string[], id: string, cap: number): string[] {
  const next = [...current.filter((held) => held !== id), id];
  return next.slice(Math.max(0, next.length - Math.max(0, cap)));
}

export const initiallyPlaying = (tiles: readonly Tile[], cap: number): string[] =>
  tiles.slice(0, Math.max(0, cap)).map((tile) => tile.id);

export function moveTile(tiles: readonly DraftTile[], at: number, to: number): DraftTile[] {
  if (at < 0 || at >= tiles.length || to < 0 || to >= tiles.length || at === to) return [...tiles];
  const next = [...tiles];
  const [tile] = next.splice(at, 1);
  if (tile) next.splice(to, 0, tile);
  return next;
}

export const sameCamera = (one: DraftTile, other: DraftTile): boolean =>
  one.vehicleId === other.vehicleId && one.channel === other.channel;

export const tileName = (tile: DraftTile, unit: Unit | undefined): string => {
  const channel = unit?.channels[tile.channel - 1]?.name;
  return `${unit?.name ?? 'Missing unit'}, channel ${tile.channel}${channel ? `, ${channel}` : ''}`;
};

export const copyForEditing = (wall: Layout): { name: string; tiles: DraftTile[] } => ({
  name: `${wall.name} copy`,
  tiles: wall.tiles.map(({ vehicleId, channel, span }) => ({ vehicleId, channel, span })),
});
