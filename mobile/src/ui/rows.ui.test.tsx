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
  Txt: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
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
