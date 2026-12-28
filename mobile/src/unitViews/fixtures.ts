import type { UnitCard } from '@/api/schema';

const layout = { w: 4, h: 3 };
export const mapCard = (key = 'map'): UnitCard => ({
  key,
  ...layout,
  config: { show: 'map', data: 'info', fields: ['position'], only: {} },
});
export const reportCard = (key = 'report'): UnitCard => ({
  key,
  ...layout,
  config: {
    show: 'line',
    data: 'report',
    fields: ['distance'],
    only: {},
    title: 'Seven-day trips',
    widget: {
      id: 'report',
      title: 'Seven-day trips',
      layout: { x: 0, y: 0, w: 4, h: 3 },
      view: { kind: 'table' },
      query: { source: 'trips', columns: ['distance'], window: { from: '', to: '' } },
    },
  },
});
export const noteCard = (key = 'note'): UnitCard => ({
  key,
  ...layout,
  config: { show: 'note', data: 'note', fields: [], only: {}, text: 'Park at the north gate.' },
});
export const infoCard = (key = 'info'): UnitCard => ({
  key,
  ...layout,
  config: { show: 'list', data: 'info', fields: ['status'], only: {} },
});
export const videoCard = (key = 'video'): UnitCard => ({
  key,
  ...layout,
  config: { show: 'live', data: 'video', fields: [], only: {} },
});
export const sensorCard = (key = 'sensor', query = false): UnitCard => ({
  key,
  ...layout,
  config: {
    show: 'line',
    data: 'sensors',
    fields: ['voltage'],
    only: {},
    title: 'Sensor voltage',
    ...(query ? { widget: reportCard().config.widget! } : {}),
  },
});
export const unsupportedCard = (key = 'stream'): UnitCard => ({
  key,
  ...layout,
  config: { show: 'video', data: 'stream', fields: [], only: {}, title: 'Control-room stream' },
});
