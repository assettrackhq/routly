import { createElement, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { expect, it, vi } from 'vitest';
import { ListRow } from './rows';

vi.mock('react-native', () => ({
  Pressable: ({
    accessibilityRole,
    accessibilityState,
    onPress,
    children,
  }: {
    accessibilityRole?: string;
    accessibilityState?: unknown;
    onPress?: () => void;
    children: (state: { pressed: boolean }) => ReactNode;
  }) =>
    createElement(
      'button',
      { type: 'button', accessibilityRole, accessibilityState, onClick: onPress },
      children({ pressed: false }),
    ),
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('@/theme', () => ({
  GUTTER: 16,
  SPACE: { xs: 4, sm: 8, md: 12 },
  TOUCH: 44,
  useTheme: () => ({ c: { card: '#fff', subtle: '#eee' } }),
}));
vi.mock('./base', () => ({
  Card: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  Divider: () => createElement('hr'),
  Row: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  Txt: ({ children, numberOfLines }: { children?: ReactNode; numberOfLines?: number }) =>
    createElement(
      'span',
      { 'data-lines': numberOfLines === undefined ? 'none' : String(numberOfLines) },
      children,
    ),
}));
vi.mock('./icon', () => ({ BADGE: 32, Badge: () => null, Chevron: () => null }));

it('exposes a selected row to accessibility services', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let widget: ReactTestRenderer | undefined;
  await act(async () => {
    widget = create(
      <ListRow title="Every type" selected onPress={() => undefined} chevron={false} />,
    );
  });
  expect(widget?.root.findByType('button').props.accessibilityState).toEqual({ selected: true });
  await act(async () => {
    widget?.update(
      <ListRow title="Speed" selected={false} onPress={() => undefined} chevron={false} />,
    );
  });
  expect(widget?.root.findByType('button').props.accessibilityState).toEqual({ selected: false });
  await act(async () => widget?.unmount());
});

it('wraps the complete value of an untruncated row', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let widget: ReactTestRenderer | undefined;
  await act(async () => {
    widget = create(<ListRow title="Formula" value="adc * 10000" untruncated chevron={false} />);
  });
  expect(widget?.root.findAllByType('span').map((span) => span.props['data-lines'])).toEqual([
    'none',
    'none',
  ]);
  await act(async () => widget?.unmount());
});

it('wraps both the title and subtitle of an untruncated row', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let widget: ReactTestRenderer | undefined;
  await act(async () => {
    widget = create(
      <ListRow title="Long title" subtitle="Long subtitle" untruncated chevron={false} />,
    );
  });
  const lines = () => widget?.root.findAllByType('span').map((span) => span.props['data-lines']);
  expect(lines()).toEqual(['none', 'none']);
  await act(async () => {
    widget?.update(<ListRow title="Long title" subtitle="Long subtitle" chevron={false} />);
  });
  expect(lines()).toEqual(['1', '2']);
  await act(async () => widget?.unmount());
});
