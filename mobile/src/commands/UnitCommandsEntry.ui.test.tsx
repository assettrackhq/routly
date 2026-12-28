// The unit screen's way into command history, present for an offline unit and one without a camera.
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Unit } from '@/api/schema';
import { fixtureUnit } from '@/api/unit.fixture';
import UnitScreen from '../../app/(app)/(fleet)/unit/[id]/index';

vi.hoisted(() => Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true }));

const probe = vi.hoisted(() => ({
  id: 'fixture-1',
  unit: null as Unit | null,
  href: vi.fn(),
}));

type Children = { children?: ReactNode };

vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ id: probe.id }),
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/api/hooks', () => ({
  usePoll: (path: string) => ({
    data:
      path === '/v1/vehicles/{id}'
        ? probe.unit
        : path === '/v1/unit-views'
          ? { views: [], deleted: [] }
          : path === '/v1/unit-groups'
            ? { groups: [] }
            : { sensors: [] },
    error: null,
    pending: false,
    loading: false,
  }),
  useSend: () => ({ send: vi.fn(async () => null) }),
}));

vi.mock('@/api/session', () => ({
  useSession: () => ({
    readerTimezone: 'Europe/Berlin',
    measurement: { speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' },
  }),
}));

vi.mock('@/flows/go', () => ({ go: (href: unknown) => () => probe.href(href) }));
vi.mock('@/map', () => ({ FleetMap: () => null }));
vi.mock('@/media', () => ({ LiveView: () => null }));
vi.mock('@/provenance/UnitSensorSources', () => ({ UnitSensorSources: () => null }));
vi.mock('@/unitViews/useNativeReach', () => ({ useNativeReach: () => null }));
vi.mock('react-native', () => ({
  StyleSheet: { hairlineWidth: 1 },
  View: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock('@/ui', () => ({
  Busy: () => null,
  Button: () => null,
  Group: ({ children, title, note }: Children & { title?: string; note?: string }) => (
    <section>
      {title}
      {children}
      {note}
    </section>
  ),
  Icon: () => null,
  Inset: ({ children }: Children) => <div>{children}</div>,
  ListRow: ({ title, onPress }: { title: string; onPress?: () => void }) => (
    <button type="button" onClick={onPress}>
      {title}
    </button>
  ),
  Page: ({ children }: Children) => <main>{children}</main>,
  Pill: () => null,
  Chips: ({ choices }: { choices: { value: string; label: string }[] }) => (
    <select>
      {choices.map((option) => (
        <option key={option.value}>{option.label}</option>
      ))}
    </select>
  ),
  Refusal: ({ children }: Children) => <aside>{children}</aside>,
  Row: ({ children }: Children) => <div>{children}</div>,
  Tap: ({ children }: Children) => <div>{children}</div>,
  TownsCredit: () => null,
  Txt: ({ children }: Children) => <span>{children}</span>,
}));

const offlineNoCamera = (): Unit => ({
  ...fixtureUnit(1),
  id: 'fixture-offline',
  status: 'offline',
  connected: false,
  channels: [],
  cameraChannels: null,
  cameraHealth: { status: 'no_data', reasons: [] },
  lastSeenAt: null,
  lastActiveAt: null,
});

const noCamera = (): Unit => ({
  ...fixtureUnit(1),
  id: 'fixture-no-camera',
  channels: [],
  cameraChannels: null,
  cameraHealth: { status: 'no_data', reasons: [] },
});

beforeEach(() => {
  probe.href.mockClear();
});

describe('unit command history entry', () => {
  it.each([
    ['an offline unit without a camera', offlineNoCamera()],
    ['a unit without a camera', noCamera()],
  ])('opens command history from %s', async (_label, unit) => {
    probe.id = unit.id;
    probe.unit = unit;
    const markup = renderToStaticMarkup(<UnitScreen />);
    expect(markup).toContain('Command history');
    expect(markup).toContain('What was sent to this unit and what it answered.');
    expect(markup).toContain('current condition.');
    let screen: ReturnType<typeof create> | undefined;
    await act(async () => {
      screen = create(<UnitScreen />);
    });
    await act(async () => screen?.root.findByProps({ title: 'Command history' }).props.onPress());
    expect(probe.href).toHaveBeenCalledWith({
      pathname: '/unit/[id]/commands',
      params: { id: unit.id },
    });
    await act(async () => screen?.unmount());
  });
});
