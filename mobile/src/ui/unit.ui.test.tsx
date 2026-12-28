// Fleet unit rows keep an offline unit's last-seen time and tell a unit without a position apart.
import { createElement, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureUnit } from '@/api/navigation.fixture';
import type { Measurement, Unit } from '@/api/schema';
import { UnitRow, unitNow } from './unit';

vi.mock('react-native', () => ({
  Pressable: ({
    accessibilityRole,
    accessibilityLabel,
    onPress,
    children,
  }: {
    accessibilityRole?: string;
    accessibilityLabel?: string;
    onPress?: () => void;
    children: (state: { pressed: boolean }) => ReactNode;
  }) =>
    createElement(
      'button',
      { type: 'button', accessibilityRole, accessibilityLabel, onClick: onPress },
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
vi.mock('./icon', () => ({
  BADGE: 32,
  Badge: () => null,
  Chevron: () => null,
  Icon: () => null,
}));

const units: Measurement = { distance: 'km', speed: 'kmh', volume: 'l', temperature: 'c' };
const offline = (): Unit => ({
  ...fixtureUnit(2),
  id: 'u2',
  name: 'Truck 2',
  plate: 'CI-2',
  status: 'offline',
  connected: false,
  fix: true,
  lastSeenAt: '2026-12-25T05:59:00.000Z',
});
const noPosition = (): Unit => ({
  ...fixtureUnit(3),
  id: 'u3',
  name: 'Van 3',
  plate: 'CI-3',
  status: 'stopped',
  connected: false,
  fix: false,
  lastSeenAt: '2026-12-25T05:59:00.000Z',
  position: { ...fixtureUnit(3).position, latitude: 57.7, longitude: 12 },
});
const offlineNoPosition = (): Unit => ({
  ...offline(),
  id: 'u4',
  name: 'Truck 4',
  plate: 'CI-4',
  fix: false,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-25T07:59:00.000Z'));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('Fleet unit row time and position text', () => {
  it('shows how long ago an offline unit was last seen', async () => {
    let widget: ReactTestRenderer | undefined;
    await act(async () => {
      widget = create(<UnitRow unit={offline()} units={units} onPress={() => undefined} />);
    });
    const text = JSON.stringify(widget?.toJSON());
    expect(unitNow(offline(), units)).toContain('Offline · 2 h ago');
    expect(text).toContain('Offline');
    expect(text).toContain('2 h ago');
    expect(widget?.root.findByType('button').props.accessibilityLabel).toBeUndefined();
    await act(async () => widget?.unmount());
  });

  it('keeps an offline last-seen time when that unit has no position', async () => {
    let widget: ReactTestRenderer | undefined;
    await act(async () => {
      widget = create(
        <UnitRow unit={offlineNoPosition()} units={units} onPress={() => undefined} />,
      );
    });
    const text = JSON.stringify(widget?.toJSON());
    expect(unitNow(offlineNoPosition(), units)).toBe('Offline · 2 h ago · No position');
    expect(unitNow(offlineNoPosition(), units, true)).toBe('Offline · 2 h ago · No position');
    expect(text).toContain('Offline · 2 h ago · No position');
    expect(widget?.root.findByType('button').props.accessibilityLabel).toBeUndefined();
    await act(async () => widget?.unmount());
  });

  it('marks a unit without a position as No position instead of a stale location', async () => {
    let widget: ReactTestRenderer | undefined;
    await act(async () => {
      widget = create(<UnitRow unit={noPosition()} units={units} onPress={() => undefined} />);
    });
    const text = JSON.stringify(widget?.toJSON());
    expect(unitNow(noPosition(), units)).toBe('Parked · 2 h ago · No position');
    expect(text).toContain('Parked · 2 h ago · No position');
    await act(async () => widget?.unmount());
  });

  it('keeps the camera warning and last-seen figure in the accessible row text', async () => {
    const warned: Unit = {
      ...offline(),
      cameraHealth: {
        status: 'attention',
        reasons: [{ code: 'lens_covered', since: null, channel: null }],
      },
    };
    let widget: ReactTestRenderer | undefined;
    await act(async () => {
      widget = create(<UnitRow unit={warned} units={units} onPress={() => undefined} />);
    });
    const text = JSON.stringify(widget?.toJSON());
    expect(text).toContain('Truck 2 · CI-2');
    expect(text).toContain('Lens covered');
    expect(text).toContain('2 h ago');
    expect(widget?.root.findByType('button').props.accessibilityLabel).toBeUndefined();
    await act(async () => widget?.unmount());
  });
});
