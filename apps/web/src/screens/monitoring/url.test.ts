import { expect, it } from 'vitest';
import type { Me } from '@/api';
import { unit } from '@/mock/fixtures/units';
import { rowsCodec } from './rows';
import { keepTab } from './url';

const owner = { role: 'owner' } as Me;
const van = unit('v1', 'Van 1', 'AB 1', 'moving', {});
const tracker = unit('v3', 'Tracker 3', 'AB 3', 'moving', { cameraChannels: null, channels: [] });
const rows = rowsCodec.decode('');

it('names the open tab for a unit whose first tab is another', () => {
  expect(keepTab('video', van, rows, owner, false)).toEqual({ module: 'video' });
});

it('names no module where the open tab opens by itself', () => {
  expect(keepTab('info', van, rows, owner, false)).toEqual({ module: null, video: null });
});

it('does not keep a tab the unit lacks, or none', () => {
  expect(keepTab('video', tracker, rows, owner, false)).toEqual({
    module: null,
    video: null,
  });
  expect(keepTab(null, van, rows, owner, false)).toEqual({
    module: null,
    video: null,
  });
});

it('does not keep a module that is no tab', () => {
  expect(keepTab('trips', van, rows, owner, false)).toEqual({
    module: null,
    video: null,
  });
});

it('does not keep a hidden tab', () => {
  const hidden = rowsCodec.decode('info:1,video:0,timeline:1,commands:1');
  expect(keepTab('video', van, hidden, owner, false)).toEqual({
    module: null,
    video: null,
  });
});

it('drops Live pressed on the last unit where Video opens by itself, and keeps its other pages', () => {
  const first = rowsCodec.decode('video:1,info:1,timeline:1,commands:1');
  expect(keepTab('video', van, first, owner, true)).toEqual({ module: null, video: null });
  expect(keepTab('video', van, first, owner, false)).toEqual({ module: null });
  expect(keepTab(null, van, first, owner, false)).toEqual({ module: null });
  expect(keepTab('video', van, rows, owner, true)).toEqual({ module: 'video' });
});
