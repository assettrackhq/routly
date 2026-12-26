import { expect, it } from 'vitest';
import { camerasOf, onWallOf } from './wall';

const window = { x: 0, y: 0, w: 480, h: 300 };

it('leaves out only the window of a unit known to have no camera', () => {
  const boxes = { v1: window, v3: window };
  const v1 = { id: 'v1', cameraChannels: 2 };
  expect(onWallOf(boxes, [v1, { id: 'v3', cameraChannels: null }])).toEqual(['v1']);
  expect(onWallOf(boxes, [v1, { id: 'v3', cameraChannels: 2 }])).toEqual(['v1', 'v3']);
  expect(onWallOf(boxes, [v1])).toEqual(['v1', 'v3']);
  expect(onWallOf(boxes, null)).toEqual(['v1', 'v3']);
});

it('reads a saved layout back as windows, each camera once and at the widest span', () => {
  const tile = (vehicleId: string, channel: number, span: 1 | 2) => ({
    id: '',
    vehicleId,
    channel,
    span,
  });
  const windows = camerasOf([
    tile('v1', 1, 1),
    tile('v2', 1, 1),
    tile('v1', 2, 2),
    tile('v1', 1, 1),
  ]);
  expect([...windows]).toEqual([
    ['v1', { channels: [1, 2], span: 2 }],
    ['v2', { channels: [1], span: 1 }],
  ]);
});
