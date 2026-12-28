import { describe, expect, it } from 'vitest';
import type { Layout } from '@/api/schema';
import {
  admit,
  copyForEditing,
  initiallyPlaying,
  moveTile,
  tileKeys,
  tileName,
  uniqueWallName,
} from './model';

const wall: Layout = {
  id: 'wall-1',
  name: 'Loading bay',
  updatedAt: '2026-12-25T06:00:00.000Z',
  tiles: [
    { id: 'one', vehicleId: 'unit-1', channel: 1, span: 2 },
    { id: 'two', vehicleId: 'unit-2', channel: 2, span: 1 },
    { id: 'three', vehicleId: 'unit-3', channel: 1, span: 1 },
  ],
};

describe('wall admission and editing', () => {
  it('starts only the first tiles up to the effective cap', () => {
    expect(initiallyPlaying(wall.tiles, 2)).toEqual(['unit-1:1:0', 'unit-2:2:0']);
    expect(initiallyPlaying(wall.tiles, 0)).toEqual([]);
  });

  it('manual start reuses its own slot or pauses the oldest admitted tile', () => {
    expect(admit(['one', 'two'], 'three', 2)).toEqual(['two', 'three']);
    expect(admit(['one', 'two'], 'one', 2)).toEqual(['two', 'one']);
    expect(admit(['one'], 'two', 0)).toEqual([]);
    expect(initiallyPlaying(wall.tiles, 1.5)).toEqual(['unit-1:1:0']);
    expect(admit(['one'], 'two', 1.5)).toEqual(['two']);
  });

  it('moves the whole tile and leaves out server ids on a changed-wall save', () => {
    expect(moveTile(copyForEditing(wall).tiles, 0, 2)).toEqual([
      { vehicleId: 'unit-2', channel: 2, span: 1 },
      { vehicleId: 'unit-3', channel: 1, span: 1 },
      { vehicleId: 'unit-1', channel: 1, span: 2 },
    ]);
    expect(copyForEditing(wall).name).toBe('Loading bay copy');
    expect(copyForEditing(wall).tiles[0]).not.toHaveProperty('id');
  });

  it('keeps transient response ids out of stable tile identities', () => {
    const first = tileKeys(wall.tiles);
    const polled = wall.tiles.map((tile, at) => ({ ...tile, id: `new-${at}` }));
    expect(tileKeys(polled)).toEqual(first);
    expect(tileKeys([wall.tiles[0]!, wall.tiles[0]!])[1]).toBe('unit-1:1:1');
  });

  it('chooses distinct default and repeated-copy names for the name-keyed POST', () => {
    expect(uniqueWallName('', [wall, { ...wall, name: 'Layout' }])).toBe('Layout 2');
    expect(uniqueWallName('Yard watch copy', [wall, { ...wall, name: 'Yard watch copy' }])).toBe(
      'Yard watch copy 2',
    );
  });

  it('names a missing unit without inventing a camera', () => {
    expect(tileName(wall.tiles[0]!, undefined)).toBe('Missing unit, channel 1');
  });
});
