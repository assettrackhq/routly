// Native touch-to-seek must resolve locationX against the chart itself, even when the tap lands
// on a drawn segment, dot or axis label. This walks the rendered view tree with React Native's
// hit-testing rules: pointerEvents="none" removes a node and its subtree as touch targets, the
// deepest remaining target owns locationX, and the responder maps that x to the replay moment.
import type { ReactNode } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { atFraction, type ReplayWindow } from './replay';
import { TripSensorChart } from './TripSensorChart';

type Children = { children?: ReactNode };

vi.mock('react-native', () => ({
  View: (props: Children & Record<string, unknown>) => <div {...props} />,
}));
vi.mock('@/theme', () => ({
  RADIUS: { pill: 999 },
  SPACE: { xs: 4 },
  toneColor: () => 'blue',
  useTheme: () => ({ c: { foreground: '#000000' } }),
}));
vi.mock('@/ui', () => ({
  Txt: ({ children }: Children) => <span>{children}</span>,
}));

interface HostNode {
  type: string;
  props: Record<string, unknown>;
  children: HostNode[];
}

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Placed {
  node: HostNode;
  rect: Rect;
  touchable: boolean;
  children: Placed[];
}

const hosts = (instance: ReactTestInstance | string): HostNode[] => {
  if (typeof instance === 'string') return [];
  if (typeof instance.type === 'string') {
    return [
      {
        type: instance.type,
        props: instance.props as Record<string, unknown>,
        children: instance.children.flatMap(hosts),
      },
    ];
  }
  return instance.children.flatMap(hosts);
};

const findHost = (nodes: HostNode[], predicate: (node: HostNode) => boolean): HostNode | null => {
  for (const node of nodes) {
    if (predicate(node)) return node;
    const found = findHost(node.children, predicate);
    if (found) return found;
  }
  return null;
};

const allHosts = (nodes: HostNode[], predicate: (node: HostNode) => boolean): HostNode[] =>
  nodes.flatMap((node) => [
    ...(predicate(node) ? [node] : []),
    ...allHosts(node.children, predicate),
  ]);

const styleOf = (node: HostNode): Record<string, unknown> =>
  (node.props.style as Record<string, unknown> | undefined) ?? {};

const length = (value: unknown, base: number): number | null => {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.endsWith('%'))
    return (Number.parseFloat(value) / 100) * base;
  return null;
};

// A column layout with absolute children is enough for the chart's fixed-height drawing area.
function place(node: HostNode, rect: Rect, inheritedNone = false): Placed {
  const none = inheritedNone || node.props.pointerEvents === 'none';
  const children: Placed[] = [];
  let flowTop = 0;
  for (const child of node.children) {
    const style = styleOf(child);
    const absolute = style.position === 'absolute';
    const width = length(style.width, rect.width) ?? (absolute ? 0 : rect.width);
    const height = length(style.height, rect.height) ?? (absolute ? 0 : 16);
    const left = absolute ? rect.left + (length(style.left, rect.width) ?? 0) : rect.left;
    const top = absolute ? rect.top + (length(style.top, rect.height) ?? 0) : rect.top + flowTop;
    children.push(place(child, { left, top, width, height }, none));
    if (!absolute) flowTop += height;
  }
  return { node, rect, touchable: !none, children };
}

function hitTest(node: Placed, x: number, y: number): Placed | null {
  if (!node.touchable) return null;
  for (let index = node.children.length - 1; index >= 0; index -= 1) {
    const hit = hitTest(node.children[index] as Placed, x, y);
    if (hit) return hit;
  }
  const { left, top, width, height } = node.rect;
  return x >= left && x <= left + width && y >= top && y <= top + height ? node : null;
}

const touchableDescendants = (node: Placed): Placed[] => {
  if (!node.touchable) return [];
  return node.children.flatMap((child) => [
    ...(child.touchable ? [child] : []),
    ...touchableDescendants(child),
  ]);
};

const WINDOW: ReplayWindow = {
  from: Date.parse('2026-03-28T22:45:00.000Z'),
  to: Date.parse('2026-03-28T23:15:00.000Z'),
};
const SAMPLES = [
  { at: '2026-03-28T22:45:00.000Z', value: 0 },
  { at: '2026-03-28T23:00:00.000Z', value: 10 },
  { at: '2026-03-28T23:15:00.000Z', value: 0 },
];

function renderChart() {
  let widget!: ReactTestRenderer;
  const onSeek = vi.fn();
  act(() => {
    widget = create(
      <TripSensorChart
        sensorKey="fuel"
        label="Tank"
        unit="L"
        digital={false}
        samples={SAMPLES}
        window={WINDOW}
        at={WINDOW.from}
        onSeek={onSeek}
      />,
    );
  });
  const hostTree = () => hosts(widget.root);
  const chart = () =>
    findHost(hostTree(), (node) => node.props.testID === 'trip-sensor-chart-fuel') as HostNode;
  act(() => {
    (chart().props.onLayout as (event: { nativeEvent: { layout: { width: number } } }) => void)({
      nativeEvent: { layout: { width: 200 } },
    });
  });
  const placed = () => place(chart(), { left: 0, top: 0, width: 200, height: 400 }, false);
  const screen = hostTree();
  return { screen, chart, placed, onSeek };
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

describe('trip sensor chart touch seeking', () => {
  it('allocates locationX against the chart for background, segment, dot and label taps', () => {
    const { screen, chart, placed, onSeek } = renderChart();
    const tree = placed();
    expect(touchableDescendants(tree)).toEqual([]);

    const dot = allHosts(screen, (node) => node.props.testID === 'trip-sensor-fuel-point').sort(
      (left, right) => Number(styleOf(left).top) - Number(styleOf(right).top),
    )[0] as HostNode;
    const dotStyle = styleOf(dot);
    const dotTap = {
      x: Number(dotStyle.left) + Number(dotStyle.width) / 2,
      y: Number(dotStyle.top) + Number(dotStyle.height) / 2,
    };

    const segment = allHosts(
      screen,
      (node) => node.props.testID === 'trip-sensor-fuel-line',
    )[0] as HostNode;
    const segmentStyle = styleOf(segment);
    const segmentTap = {
      x: Number(segmentStyle.left) + Number(segmentStyle.width) / 2,
      y: Number(segmentStyle.top) + Number(segmentStyle.height) / 2,
    };

    const taps = [
      { name: 'background', x: 25, y: 100 },
      { name: 'segment', ...segmentTap },
      { name: 'dot', ...dotTap },
      { name: 'labels', x: 190, y: 128 },
    ];
    for (const tap of taps) {
      const target = hitTest(tree, tap.x, tap.y);
      expect(target?.node.props.testID, `${tap.name} target`).toBe('trip-sensor-chart-fuel');
      act(() => {
        (chart().props.onResponderGrant as (event: { nativeEvent: { locationX: number } }) => void)(
          {
            nativeEvent: { locationX: tap.x - (target as Placed).rect.left },
          },
        );
      });
      expect(onSeek, tap.name).toHaveBeenLastCalledWith(atFraction(WINDOW, tap.x / 200));
    }
  });
});
