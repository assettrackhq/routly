import type { Layout, Unit } from '@/api';
import { hasCamera } from '@/domain/camera';
import { MINUTE_MS } from '@/domain/time';
import { type Box, FIRST, SNAP } from './place';

/** Ten minutes of watching, then the wall asks whether anyone is still there. */
export const ASK_AFTER_MS = 10 * MINUTE_MS;

export type Cam = { vehicleId: string; channel: number };

/** The windows up, but for a unit known to have no camera: that one holds no place until its camera
 *  is back. `fleet` is every unit, as a camera the list leaves out goes on streaming. */
export const onWallOf = (
  boxes: Record<string, unknown>,
  fleet: Pick<Unit, 'id' | 'cameraChannels'>[] | null,
) => Object.keys(boxes).filter((id) => !fleet?.some((u) => u.id === id && !hasCamera(u)));

/** A window's cameras as a saved layout keeps them. */
export const tilesOf = (vehicleId: string, channels: number[], box: Pick<Box, 'w'> = FIRST) =>
  channels.map((channel) => ({
    vehicleId,
    channel,
    span: (box.w >= FIRST.w * 2 - SNAP ? 2 : 1) as 1 | 2,
  }));

/** A saved layout's tiles as windows again: each unit's cameras, at the widest span they were kept. */
export function camerasOf(tiles: Layout['tiles']) {
  const windows = new Map<string, { channels: number[]; span: 1 | 2 }>();
  for (const tile of tiles) {
    const one = windows.get(tile.vehicleId) ?? { channels: [], span: 1 };
    if (!one.channels.includes(tile.channel)) one.channels.push(tile.channel);
    if (tile.span > one.span) one.span = tile.span;
    windows.set(tile.vehicleId, one);
  }
  return windows;
}
