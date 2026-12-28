import type { ReactNode } from 'react';
import { act, create } from 'react-test-renderer';
import { expect, it, vi } from 'vitest';
import { dateTime, timeSeconds } from '@/lib/readerTime';
import { chartColumns } from './projection';
import { SensorChart } from './SensorChart';

vi.mock('react-native', () => ({ View: (props: Record<string, unknown>) => <div {...props} /> }));
vi.mock('@/theme', () => ({
  RADIUS: { sm: 8 },
  toneColor: () => '#0000ff',
  useTheme: () => ({ c: {} }),
}));
vi.mock('@/ui', () => ({
  Row: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Txt: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));

const window = { from: '2026-01-01T00:00:00.000Z', to: '2026-01-01T00:01:00.000Z' };
const extreme = [
  { at: window.from, value: -Number.MAX_VALUE },
  { at: '2026-01-01T00:00:15.000Z', value: Number.MAX_VALUE },
  { at: window.to, value: 0 },
];

it('uses finite heights for extreme finite values and timestamps rather than sample indexes', () => {
  const columns = chartColumns(extreme, 120, window);
  expect(columns.map((column) => column.left)).toEqual([0, 0.125, 0.625]);
  expect(columns.every((column) => Number.isFinite(column.height))).toBe(true);
  expect(columns.every((column) => column.height !== null && column.height <= 120)).toBe(true);
  const zeroWidth = chartColumns(
    [
      { at: window.from, value: 1 },
      { at: window.from, value: 2 },
      { at: '2026-01-01T00:00:30.000Z', value: 3 },
      { at: '2026-01-01T00:00:30.000Z', value: 4 },
      { at: '2026-01-01T00:00:30.000Z', value: 5 },
      { at: window.to, value: 6 },
      { at: window.to, value: null },
    ],
    120,
    window,
  );
  expect(
    zeroWidth.every(
      (column) =>
        Number.isFinite(column.left) && column.width > 0 && column.left + column.width <= 1,
    ),
  ).toBe(true);
  expect(zeroWidth[6]?.height).toBeNull();
  const irregular = chartColumns(
    [
      { at: window.from, value: 1 },
      { at: '2026-01-01T00:00:15.000Z', value: null },
      { at: window.to, value: 3 },
    ],
    120,
    window,
  );
  expect(irregular.map(({ left, width }) => [left, width])).toEqual([
    [0, 0.125],
    [0.125, 0.5],
    [0.625, 0.375],
  ]);
});

it('keeps a lower sample finite when its adjacent upper midpoint rounds down', () => {
  const from = '2026-01-01T00:00:00.000Z';
  const to = '2026-01-01T00:00:01.000Z';
  const columns = chartColumns(
    [
      { at: from, value: 1 },
      { at: to, value: 1.0000000000000002 },
    ],
    120,
    { from, to },
  );
  expect(columns.map((column) => column.height)).toEqual([2, 120]);
  expect(
    chartColumns(
      [from, to, from, to].map((at, index) => ({
        at,
        value: index * Number.MIN_VALUE - Number.MIN_VALUE,
      })),
      120,
      { from, to },
    ).map(({ height }) => height),
  ).toEqual([2, 40, 80, 120]);
});

it('keeps opposite-signed subnormal heights finite through the actual chart', async () => {
  const samples = [
    { at: window.from, value: -Number.MIN_VALUE },
    { at: window.to, value: Number.MIN_VALUE },
  ];
  expect(chartColumns(samples, 120, window).map(({ height }) => height)).toEqual([2, 120]);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let chart: ReturnType<typeof create> | undefined;
  await act(async () => {
    chart = create(<SensorChart label="Fuel" unit="L" samples={samples} window={window} />);
  });
  const heights =
    chart?.root
      .findAll((node) => typeof node.props.style?.backgroundColor === 'string')
      .map((node) => node.props.style.height)
      .filter((height) => height !== undefined) ?? [];
  expect(heights.every(Number.isFinite)).toBe(true);
  expect([...new Set(heights)]).toEqual([2, 120]);
  await act(async () => chart?.unmount());
});

it('bounds every dense column without discarding its sample', () => {
  const samples = Array.from({ length: 1000 }, (_, index) => ({
    at: new Date(Date.parse(window.from) + index * 1000).toISOString(),
    value: index % 3 === 0 ? null : index,
  }));
  const columns = chartColumns(samples, 120, { from: samples[0]!.at, to: samples.at(-1)!.at });
  expect(columns).toHaveLength(1000);
  expect(columns.every((column) => column.width > 0 && column.width <= 2 / 999)).toBe(true);
  expect(columns.every((column) => column.left >= 0 && column.left + column.width <= 1)).toBe(true);
});

it('passes finite, time-positioned styles and reader-zone bounds to the actual component', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let chart: ReturnType<typeof create> | undefined;
  await act(async () => {
    chart = create(
      <SensorChart
        label="Fuel"
        unit="L"
        samples={[
          extreme[0]!,
          { at: window.from, value: 1 },
          extreme[1]!,
          extreme[2]!,
          { at: window.to, value: 2 },
        ]}
        window={window}
        readerTimezone="Pacific/Auckland"
      />,
    );
  });
  if (!chart) throw new Error('Chart did not mount');
  const columns = chart.root.findAll(
    (node) =>
      typeof node.type === 'string' &&
      typeof node.props.style?.left === 'string' &&
      typeof node.props.style?.width === 'string',
  );
  expect(columns).toHaveLength(5);
  expect(columns.every((node) => Number.parseFloat(node.props.style.width) > 0)).toBe(true);
  expect(columns[0]?.props.style.left).toBe('0%');
  const heights = chart.root
    .findAll((node) => typeof node.props.style?.backgroundColor === 'string')
    .map((node) => node.props.style.height);
  expect(heights).not.toHaveLength(0);
  expect(heights.every(Number.isFinite)).toBe(true);
  const labels = JSON.stringify(chart.toJSON());
  expect(labels).toContain(
    `${dateTime(window.from, 'Pacific/Auckland')} ${timeSeconds(window.from, 'Pacific/Auckland')}`,
  );
  await act(async () => chart?.unmount());
});
