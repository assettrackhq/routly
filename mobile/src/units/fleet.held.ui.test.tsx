// The Fleet list row, selected card and compact grid tile share one wrapper, so its accessible
// name carries the row's plate, status, camera warning and last-seen figure rather than only
// the unit name.
import { createElement, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureUnit } from '@/api/navigation.fixture';
import type { Measurement, Unit } from '@/api/schema';
import { UnitTile } from '@/media/tile';
import { UnitRow } from '@/ui/unit';
import { Held } from './FleetUnitLink';
import { SelectedUnitCard } from './SelectedUnitCard';

vi.mock('react-native', () => ({
  Pressable: ({
    accessibilityLabel,
    accessibilityRole,
    onPress,
    children,
  }: {
    accessibilityLabel?: string;
    accessibilityRole?: string;
    onPress?: () => void;
    children?: ReactNode | ((state: { pressed: boolean }) => ReactNode);
  }) =>
    createElement(
      'button',
      {
        type: 'button',
        'data-pressable': 'true',
        'aria-label': accessibilityLabel,
        role: accessibilityRole,
        onClick: onPress,
      },
      typeof children === 'function' ? children({ pressed: false }) : (children ?? null),
    ),
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('@/theme', () => ({
  FIXED: { ink: '#000', inkDim: '#888' },
  GUTTER: 16,
  LIFT: {},
  RADIUS: { md: 12, lg: 16 },
  SPACE: { xs: 4, sm: 8, md: 12, lg: 16, xxl: 32 },
  TOUCH: 44,
  useTheme: () => ({ c: { card: '#fff', subtle: '#eee' }, mode: 'light' }),
}));
vi.mock('@/ui/base', () => ({
  Card: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  Divider: () => createElement('hr'),
  Row: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  Txt: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('@/ui/icon', () => ({
  BADGE: 32,
  Badge: () => null,
  Chevron: () => null,
  Icon: () => null,
}));
vi.mock('@/flows/go', () => ({ go: () => () => undefined }));
vi.mock('@/media/live', () => ({
  LiveView: ({ idle }: { idle?: ReactNode }) => createElement('div', null, idle),
}));
vi.mock('@/ui', async () => {
  const unit = await import('@/ui/unit');
  return {
    Glass: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
    Icon: () => null,
    MenuLink: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
    Tap: ({
      label,
      onPress,
      children,
    }: {
      label?: string;
      onPress?: () => void;
      children?: ReactNode;
    }) =>
      createElement(
        'button',
        { type: 'button', 'aria-label': label, onClick: onPress },
        children ?? null,
      ),
    Txt: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
    UnitRow: unit.UnitRow,
    unitNow: unit.unitNow,
  };
});

const measurement: Measurement = { distance: 'km', speed: 'kmh', volume: 'l', temperature: 'c' };
const warned = (): Unit => ({
  ...fixtureUnit(2),
  id: 'u2',
  name: 'Truck 2',
  plate: 'CI-2',
  status: 'offline',
  connected: false,
  fix: false,
  openEvents: 0,
  lastSeenAt: '2026-12-25T05:59:00.000Z',
  cameraHealth: {
    status: 'attention',
    reasons: [{ code: 'lens_covered', since: null, channel: null }],
  },
});
const offline = (): Unit => ({
  ...fixtureUnit(2),
  id: 'u2',
  name: 'Truck 2',
  plate: 'CI-2',
  status: 'offline',
  connected: false,
  fix: true,
  openEvents: 0,
  lastSeenAt: '2026-12-25T05:59:00.000Z',
});

const textOf = (node: unknown): string => {
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(textOf).join(' ');
  if (node && typeof node === 'object') {
    return textOf((node as { children?: unknown }).children);
  }
  return '';
};
const heldButton = (widget: ReactTestRenderer) =>
  widget.root.find((node) => node.type === 'button' && node.props['data-pressable'] === 'true');
/** React Native announces an explicit label instead of the text of the child nodes. */
const accessibleName = (widget: ReactTestRenderer): string => {
  const label = heldButton(widget).props['aria-label'];
  return typeof label === 'string' && label.length > 0 ? label : textOf(widget.toJSON());
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-25T07:59:00.000Z'));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('Fleet unit wrapper accessibility', () => {
  it('keeps plate, camera warning, no-position status and last-seen time in the list row', async () => {
    const unit = warned();
    const onSelect = vi.fn();
    let widget: ReactTestRenderer | undefined;
    await act(async () => {
      widget = create(
        <Held unit={unit} onSelect={onSelect}>
          <UnitRow unit={unit} units={measurement} />
        </Held>,
      );
    });
    const name = accessibleName(widget as ReactTestRenderer);
    expect(name).toContain('Truck 2 · CI-2');
    expect(name).toContain('Lens covered');
    expect(name).toContain('No position');
    expect(name).toContain('2 h ago');
    const button = heldButton(widget as ReactTestRenderer);
    expect(button.props.onClick).toBeTypeOf('function');
    await act(async () => button.props.onClick?.());
    expect(onSelect).toHaveBeenCalledWith('u2');
    await act(async () => widget?.unmount());
  });

  it('keeps the same detail on the selected card and its follow tap separate', async () => {
    const unit = warned();
    const onSelect = vi.fn();
    const onToggleFollow = vi.fn();
    let widget: ReactTestRenderer | undefined;
    await act(async () => {
      widget = create(
        <SelectedUnitCard
          unit={unit}
          measurement={measurement}
          following={false}
          onSelect={onSelect}
          onToggleFollow={onToggleFollow}
        />,
      );
    });
    const name = accessibleName(widget as ReactTestRenderer);
    expect(name).toContain('Truck 2 · CI-2');
    expect(name).toContain('Lens covered');
    expect(name).toContain('No position');
    expect(name).toContain('2 h ago');
    const follow = (widget as ReactTestRenderer).root.find(
      (node) => node.type === 'button' && node.props['aria-label'] === 'Follow Truck 2',
    );
    await act(async () => follow.props.onClick?.());
    expect(onToggleFollow).toHaveBeenCalledOnce();
    expect(onSelect).not.toHaveBeenCalled();
    await act(async () => widget?.unmount());
  });

  it('keeps the unit name and status together on a compact grid tile', async () => {
    const unit = offline();
    const onSelect = vi.fn();
    let widget: ReactTestRenderer | undefined;
    await act(async () => {
      widget = create(
        <Held unit={unit} onSelect={onSelect}>
          <UnitTile unit={unit} units={measurement} live={false} />
        </Held>,
      );
    });
    const name = accessibleName(widget as ReactTestRenderer);
    expect(name).toContain('Truck 2');
    expect(name).toContain('Offline · 2 h ago');
    await act(async () => heldButton(widget as ReactTestRenderer).props.onClick?.());
    expect(onSelect).toHaveBeenCalledWith('u2');
    await act(async () => widget?.unmount());
  });
});
