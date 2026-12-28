import type { Layout, NewLayout, Tile, Unit } from '@/api/schema';

export type DraftTile = NewLayout['tiles'][number];

const wholeCap = (cap: number): number => Math.max(0, Math.floor(cap));

/** Response tile ids are transient. Camera occurrence keys survive an unchanged layout poll. */
export function tileKeys(tiles: readonly DraftTile[]): string[] {
  const seen = new Map<string, number>();
  return tiles.map((tile) => {
    const camera = `${tile.vehicleId}:${tile.channel}`;
    const occurrence = seen.get(camera) ?? 0;
    seen.set(camera, occurrence + 1);
    return `${camera}:${occurrence}`;
  });
}

/** The saved order is playback priority; manual admission pauses the oldest tile at a full cap. */
export function admit(current: readonly string[], id: string, cap: number): string[] {
  const next = [...current.filter((held) => held !== id), id];
  return next.slice(Math.max(0, next.length - wholeCap(cap)));
}

export const initiallyPlaying = (tiles: readonly Tile[], cap: number): string[] =>
  tileKeys(tiles).slice(0, wholeCap(cap));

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

/** Blank names and copies receive a distinct name before the server's name-keyed save sees them. */
export function uniqueWallName(requested: string, walls: readonly Layout[]): string {
  const base = requested.trim() || 'Layout';
  for (let suffix = 1; ; suffix += 1) {
    const candidate = suffix === 1 ? base : `${base} ${suffix}`;
    if (!walls.some((wall) => wall.name === candidate)) return candidate;
  }
}
