// The segmented control speaks each choice with its group, and stacks when words need the room.
import { createElement, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import { Segments } from './choices';

const probe = vi.hoisted(() => ({ fontScale: 1 }));
vi.mock('react-native', () => ({
  Pressable: ({
    accessibilityRole,
    accessibilityLabel,
    accessibilityState,
    onPress,
    children,
    style,
  }: {
    accessibilityRole?: string;
    accessibilityLabel?: string;
    accessibilityState?: unknown;
    onPress?: () => void;
    children?: ReactNode;
    style?: unknown;
  }) =>
    createElement(
      'button',
      {
        type: 'button',
        accessibilityRole,
        accessibilityLabel,
        accessibilityState,
        onClick: onPress,
        style:
          typeof style === 'function'
            ? (style as (state: { pressed: boolean }) => unknown)({ pressed: false })
            : style,
      },
      children,
    ),
  View: ({
    children,
    style,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    style?: unknown;
    accessibilityLabel?: string;
  }) => createElement('div', { style, accessibilityLabel }, children),
  ScrollView: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  Text: ({ children, numberOfLines }: { children?: ReactNode; numberOfLines?: number }) =>
    createElement(
      'span',
      { 'data-lines': numberOfLines === undefined ? 'none' : String(numberOfLines) },
      children,
    ),
  useWindowDimensions: () => ({ fontScale: probe.fontScale, width: 390, height: 844 }),
}));
vi.mock('@/theme', () => ({
  ACCESSIBLE_SCALE: 1.6,
  GUTTER: 16,
  RADIUS: { sm: 8, md: 8, pill: 8 },
  SPACE: { xs: 4, sm: 8, md: 12 },
  THUMB: {},
  TOUCH: 44,
  useTheme: () => ({
    c: {
      subtle: '#eee',
      thumb: '#fff',
      accent: '#06f',
      accentForeground: '#fff',
      foreground: '#000',
    },
  }),
}));
vi.mock('@/lib/feel', () => ({ feel: { select: vi.fn() } }));
vi.mock('./base', () => ({
  Txt: ({ children, numberOfLines }: { children?: ReactNode; numberOfLines?: number }) =>
    createElement(
      'span',
      { 'data-lines': numberOfLines === undefined ? 'none' : String(numberOfLines) },
      children,
    ),
}));

const choices = [
  { value: '5', label: '5m' },
  { value: '10', label: '10m' },
];
afterEach(() => {
  probe.fontScale = 1;
});

it('names each segment with its group so VoiceOver can tell two minute rows apart', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const onChoose = vi.fn();
  let widget: ReactTestRenderer | undefined;
  await act(async () => {
    widget = create(
      <Segments label="Minutes before" choices={choices} chosen="10" onChoose={onChoose} />,
    );
  });
  const buttons = widget!.root.findAllByType('button');
  expect(buttons.map((button) => button.props.accessibilityLabel)).toEqual([
    'Minutes before, 5m',
    'Minutes before, 10m',
  ]);
  expect(buttons.map((button) => button.props.accessibilityState)).toEqual([
    { selected: false },
    { selected: true },
  ]);
  buttons[0]?.props.onClick();
  expect(onChoose).toHaveBeenCalledWith('5');
  await act(async () => widget?.unmount());
});

it('keeps an unlabelled control to the choice word alone', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let widget: ReactTestRenderer | undefined;
  await act(async () => {
    widget = create(<Segments choices={choices} chosen="5" onChoose={() => undefined} />);
  });
  expect(
    widget!.root.findAllByType('button').map((button) => button.props.accessibilityLabel),
  ).toEqual([undefined, undefined]);
  await act(async () => widget?.unmount());
});

it('stacks the segments and lets their words wrap at the largest text size', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let widget: ReactTestRenderer | undefined;
  await act(async () => {
    widget = create(
      <Segments label="Radius in metres" choices={choices} chosen="5" onChoose={() => undefined} />,
    );
  });
  expect(widget!.root.findByType('div').props.style[0].flexDirection).toBe('row');
  expect(widget!.root.findAllByType('span').map((span) => span.props['data-lines'])).toEqual([
    '1',
    '1',
  ]);
  probe.fontScale = 2;
  await act(async () => {
    widget?.update(
      <Segments label="Radius in metres" choices={choices} chosen="5" onChoose={() => undefined} />,
    );
  });
  expect(widget!.root.findByType('div').props.style[0].flexDirection).toBe('column');
  expect(widget!.root.findAllByType('span').map((span) => span.props['data-lines'])).toEqual([
    '0',
    '0',
  ]);
  const segment = widget!.root.findAllByType('button')[0]?.props.style[0];
  expect(segment.flex).toBeUndefined();
  expect(segment.minHeight).toBe(44);
  await act(async () => widget?.unmount());
});
