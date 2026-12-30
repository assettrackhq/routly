// A role withdrawn while a tachograph screen is open must take the previously shown protected rows
// with it; ordinary read failures keep them.
import type { ReactElement, ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import { usePoll } from '@/api/hooks';
import type { DriverList, DriverRow, TachoFileList, TachoSyncState } from '@/api/schema';
import { TACHO_COMPLIANCE } from '@/api/tachoCompliance.fixture';
import { TACHO_FILES, tachoFileDetailOf } from '@/api/tachoFiles.fixture';
import { TACHO_SYNC_LINKED } from '@/api/tachoSync.fixture';
import { LIMITS } from '@/config/limits';
import { DriverPicker } from './DriverPicker';
import { TachoCompliance } from './TachoCompliance';
import { TachoFileDetail } from './TachoFileDetail';
import { TachoFilesList } from './TachoFilesList';
import { TachoSyncStatus } from './TachoSyncStatus';

vi.hoisted(() => Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }));

let raceSeen: { data: unknown; error: string | null; withdrawn: number } | null = null;

function RefusalRaceHarness() {
  const read = usePoll('/v1/tacho/sync', { dropOnRefusal: true });
  raceSeen = { data: read.data, error: read.error, withdrawn: read.withdrawn };
  return <div>{read.data ? 'Nordic Freight protected state' : 'No protected state'}</div>;
}

const calls = vi.hoisted(() => ({
  handle: vi.fn(),
  lost: vi.fn(),
  buttons: [] as Array<{ label?: string; onPress?: () => void }>,
  scrolls: [] as { contentContainerStyle?: Record<string, unknown> }[],
  safeBottom: 0,
  flat: null as { onEndReached?: () => void } | null,
  pull: null as (() => void) | null,
}));

type Children = { children?: ReactNode };

vi.mock('expo-file-system', () => ({ File: vi.fn(), Directory: vi.fn(), Paths: { cache: {} } }));
vi.mock('expo-sharing', () => ({ isAvailableAsync: vi.fn(), shareAsync: vi.fn() }));
vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ id: 'fixture-file-1' }),
  useFocusEffect: () => {},
  useCanGoBack: () => true,
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn() },
}));
vi.mock('react-native', async () => {
  const { useEffect } = await import('react');
  return {
    View: ({ children }: Children) => <div>{children}</div>,
    Text: ({ children }: Children) => <span>{children}</span>,
    ScrollView: (props: {
      children?: ReactNode;
      contentContainerStyle?: Record<string, unknown>;
    }) => {
      calls.scrolls.push(props);
      return <div>{props.children}</div>;
    },
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? <div>{children}</div> : null,
    Pressable: ({ children }: Children) => <div>{children}</div>,
    ActivityIndicator: () => <progress />,
    StyleSheet: { hairlineWidth: 0.5 },
    Platform: { OS: 'ios', select: ({ ios }: { ios: unknown }) => ios },
    useColorScheme: () => 'light',
    AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
    FlatList: (props: {
      data?: unknown[];
      renderItem?: (input: { item: unknown; index: number }) => ReactNode;
      ListHeaderComponent?: ReactNode;
      ListEmptyComponent?: ReactNode;
      ListFooterComponent?: ReactNode;
      refreshControl?: ReactNode;
      onEndReached?: () => void;
    }) => {
      useEffect(() => {}, []);
      calls.flat = props;
      return (
        <div>
          {props.ListHeaderComponent}
          {props.data && props.data.length > 0
            ? props.data.map((item, index) => (
                <div key={JSON.stringify(item)}>{props.renderItem?.({ item, index })}</div>
              ))
            : props.ListEmptyComponent}
          {props.ListFooterComponent}
          {props.refreshControl}
        </div>
      );
    },
    RefreshControl: ({ onRefresh }: { onRefresh?: () => void }) => {
      calls.pull = onRefresh ?? null;
      return null;
    },
  };
});
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, call: (...args: unknown[]) => calls.handle(...args) };
});
vi.mock('@/api/access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/access')>()),
  useAccess: () => ({
    loading: false,
    error: null,
    answer: {
      role: 'viewer',
      actions: ['tacho.read', 'drivers.read'],
      allowed: ['tacho.read', 'drivers.read'],
    },
    can: () => true,
    reload: vi.fn(),
  }),
}));
const session = vi.hoisted(() => ({
  base: 'https://fleet.test',
  measurement: { distance: 'km', speed: 'kmh', volume: 'l', temperature: 'c' },
  readerTimezone: 'UTC',
  organizationTimezone: 'UTC',
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({ ...session, lost: calls.lost }),
}));
vi.mock('@/lib/feel', () => ({
  feel: { select: vi.fn(), tap: vi.fn(), done: vi.fn(), refused: vi.fn() },
}));
vi.mock('@/theme', () => ({
  GUTTER: 16,
  SPACE: { md: 12, xxl: 32 },
  useTheme: () => ({ c: { card: '#fff', background: '#fff' } }),
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: calls.safeBottom, left: 0 }),
}));
vi.mock('@/ui', () => {
  const box = ({ children }: Children) => <div>{children}</div>;
  return {
    Page: box,
    Inset: box,
    Card: box,
    Row: box,
    Missing: box,
    Refusal: ({ children }: Children) => <div>{children}</div>,
    Empty: ({ children }: Children) => <div>{children}</div>,
    Txt: ({ children }: Children) => <span>{children}</span>,
    RowDivider: () => null,
    Icon: () => null,
    Busy: ({ label }: { label?: string }) => <span>{label}</span>,
    Pill: ({ label }: { label?: string }) => <span>{label}</span>,
    Group: ({ title, note, children }: Children & { title?: string; note?: string }) => (
      <section>
        {title}
        {note}
        {children}
      </section>
    ),
    ListRow: (props: {
      title?: string;
      subtitle?: string;
      value?: string;
      trailing?: ReactNode;
    }) => (
      <div>
        {props.title}
        {props.subtitle}
        {props.value}
        {props.trailing}
      </div>
    ),
    Button: (props: { label?: string; onPress?: () => void }) => {
      calls.buttons.push(props);
      return <button type="button">{props.label}</button>;
    },
    Chips: ({ choices = [] }: { choices?: Array<{ label: string }> }) => (
      <div>{choices.map((choice) => choice.label).join(' ')}</div>
    ),
    Search: () => <input readOnly />,
    Segments: ({ choices = [] }: { choices?: Array<{ label: string }> }) => (
      <div>{choices.map((choice) => choice.label).join(' ')}</div>
    ),
    ask: vi.fn(),
  };
});

function jsonOf(screen: ReactTestRenderer): string {
  return JSON.stringify(screen.toJSON());
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function mount(child: ReactElement): Promise<ReactTestRenderer> {
  let screen: ReactTestRenderer | undefined;
  await act(async () => {
    screen = create(child);
  });
  await settle();
  return screen!;
}

async function advancePoll(): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(LIMITS.pollMs);
  });
  await settle();
}

function serve(entries: Record<string, Array<{ status?: number; body?: unknown }>>): void {
  const seen = new Map<string, number>();
  calls.handle.mockImplementation((_base: string, _method: string, path: string) => {
    const list = entries[path] ?? [{ status: 404, body: { error: 'not found' } }];
    const at = seen.get(path) ?? 0;
    seen.set(path, at + 1);
    const step = list[Math.min(at, list.length - 1)]!;
    return step.status
      ? Promise.reject(new ApiError(step.status, 'Refused for this test.'))
      : Promise.resolve(step.body);
  });
}

const vehicleList = { vehicles: [], total: 0, page: 1, pageSize: LIMITS.pageSize };
const filesAnswer: TachoFileList = {
  files: [TACHO_FILES[0]!],
  total: 1,
  page: 1,
  pageSize: LIMITS.pageSize,
};
const driverRow: DriverRow = {
  driver: {
    id: 'driver-1',
    name: 'Evidence driver 1',
    employeeNumber: 'E1',
    status: 'active',
    trackingSince: null,
    erasedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  current: null,
  groups: [],
};
const driversAnswer: DriverList = {
  drivers: [driverRow],
  total: 1,
  page: 1,
  pageSize: LIMITS.pageSize,
};
const complianceAnswer = { ...TACHO_COMPLIANCE, files: 987_654 };
const syncAnswer: TachoSyncState = TACHO_SYNC_LINKED;

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
  vi.setSystemTime(new Date('2026-12-28T12:00:00.000Z'));
  vi.clearAllMocks();
  calls.buttons.length = 0;
  calls.scrolls.length = 0;
  calls.safeBottom = 0;
  calls.flat = null;
  calls.pull = null;
  raceSeen = null;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('tachograph reads after permission is withdrawn', () => {
  it('removes the files list and its accumulated pages after a same-key 403', async () => {
    serve({
      '/v1/vehicles': [{ body: vehicleList }],
      '/v1/tacho/files': [
        { body: { ...filesAnswer, total: 2 } },
        { body: { ...filesAnswer, files: [TACHO_FILES[1]!], page: 2, total: 2 } },
        { status: 403 },
      ],
    });
    const screen = await mount(<TachoFilesList />);
    const first = TACHO_FILES[0]!.fileName!;
    const second = TACHO_FILES[1]!.fileName!;
    expect(jsonOf(screen)).toContain(first);
    await act(async () => calls.flat?.onEndReached?.());
    await settle();
    expect(jsonOf(screen)).toContain(first);
    expect(jsonOf(screen)).toContain(second);
    await advancePoll();
    expect(jsonOf(screen)).toContain('Refused for this test.');
    expect(jsonOf(screen)).not.toContain(first);
    expect(jsonOf(screen)).not.toContain(second);
    await act(async () => screen.unmount());
  });

  it('removes page one rows when the next page is refused with a 403', async () => {
    serve({
      '/v1/vehicles': [{ body: vehicleList }],
      '/v1/tacho/files': [{ body: { ...filesAnswer, total: 2 } }, { status: 403 }],
    });
    const screen = await mount(<TachoFilesList />);
    const first = TACHO_FILES[0]!.fileName!;
    expect(jsonOf(screen)).toContain(first);
    await act(async () => calls.flat?.onEndReached?.());
    await settle();
    expect(jsonOf(screen)).toContain('Refused for this test.');
    expect(jsonOf(screen)).not.toContain(first);
    await act(async () => screen.unmount());
  });

  it('removes page two rows when a restart to page one is refused with a 403', async () => {
    serve({
      '/v1/vehicles': [{ body: vehicleList }],
      '/v1/tacho/files': [
        { body: { ...filesAnswer, total: 2 } },
        { body: { ...filesAnswer, files: [TACHO_FILES[1]!], page: 2, total: 2 } },
        { status: 403 },
      ],
    });
    const screen = await mount(<TachoFilesList />);
    const first = TACHO_FILES[0]!.fileName!;
    const second = TACHO_FILES[1]!.fileName!;
    expect(jsonOf(screen)).toContain(first);
    await act(async () => calls.flat?.onEndReached?.());
    await settle();
    expect(jsonOf(screen)).toContain(first);
    expect(jsonOf(screen)).toContain(second);
    await act(async () => calls.pull?.());
    await settle();
    expect(jsonOf(screen)).toContain('Refused for this test.');
    expect(jsonOf(screen)).not.toContain(first);
    expect(jsonOf(screen)).not.toContain(second);
    await act(async () => screen.unmount());
  });

  it('clears a successful answer refused before it renders in the same batch', async () => {
    const pending: Array<{ resolve: (body: unknown) => void; reject: (reason: unknown) => void }> =
      [];
    calls.handle.mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          pending.push({ resolve, reject });
        }),
    );
    let screen: ReactTestRenderer | undefined;
    await act(async () => {
      screen = create(<RefusalRaceHarness />);
    });
    expect(pending).toHaveLength(1);
    expect(raceSeen?.data).toBeNull();
    await act(async () => {
      pending[0]!.resolve(syncAnswer);
      await Promise.resolve();
      await Promise.resolve();
      vi.advanceTimersByTime(LIMITS.pollMs);
      await Promise.resolve();
      expect(pending).toHaveLength(2);
      pending[1]!.reject(new ApiError(403, 'Refused for this test.'));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(raceSeen).toMatchObject({
      data: null,
      error: 'Refused for this test.',
      withdrawn: 1,
    });
    expect(jsonOf(screen!)).toContain('No protected state');
    expect(jsonOf(screen!)).not.toContain('Nordic Freight');
    await act(async () => screen?.unmount());
  });

  it('removes the detail record after a same-key 403', async () => {
    const detail = tachoFileDetailOf('fixture-file-1')!;
    serve({
      '/v1/tacho/files/{id}': [{ body: detail }, { status: 403 }],
    });
    const screen = await mount(<TachoFileDetail id="fixture-file-1" />);
    expect(jsonOf(screen)).toContain(detail.file.fileName!);
    await advancePoll();
    expect(jsonOf(screen)).toContain('Your role does not allow this record.');
    expect(jsonOf(screen)).not.toContain(detail.file.fileName!);
    await act(async () => screen.unmount());
  });

  it('removes the compliance reading after a same-key 403', async () => {
    serve({
      '/v1/tacho/drivers/{id}/compliance': [{ body: complianceAnswer }, { status: 403 }],
    });
    const screen = await mount(<TachoCompliance id={TACHO_COMPLIANCE.driverId} />);
    expect(jsonOf(screen)).toContain('987654');
    await advancePoll();
    expect(jsonOf(screen)).toContain('Your role does not allow this record.');
    expect(jsonOf(screen)).not.toContain('987654');
    await act(async () => screen.unmount());
  });

  it('removes the TachoSync reading after Check again receives a 403', async () => {
    serve({ '/v1/tacho/sync': [{ body: syncAnswer }, { status: 403 }] });
    const screen = await mount(<TachoSyncStatus />);
    expect(jsonOf(screen)).toContain('Nordic Freight');
    const again = calls.buttons.find((button) => button.label === 'Check again');
    expect(again).toBeDefined();
    await act(async () => again?.onPress?.());
    await settle();
    expect(jsonOf(screen)).toContain('Your role does not allow this record.');
    expect(jsonOf(screen)).not.toContain('Nordic Freight');
    await act(async () => screen.unmount());
  });

  it('keeps the driver picker buttons above a three-button navigation bar', async () => {
    calls.safeBottom = 48;
    serve({ '/v1/drivers': [{ body: driversAnswer }] });
    const screen = await mount(
      <DriverPicker visible chosenId={null} onClose={() => {}} onChoose={() => {}} />,
    );
    const sheet = calls.scrolls.find((props) => props.contentContainerStyle !== undefined);
    expect(sheet?.contentContainerStyle?.paddingBottom).toBe(32 + 48);
    await act(async () => screen.unmount());
  });

  it('removes the driver picker rows after a same-key 403', async () => {
    serve({
      '/v1/drivers': [{ body: driversAnswer }, { status: 403 }],
    });
    const screen = await mount(
      <DriverPicker visible chosenId={null} onClose={() => {}} onChoose={() => {}} />,
    );
    expect(jsonOf(screen)).toContain('Evidence driver 1');
    await advancePoll();
    expect(jsonOf(screen)).toContain('Refused for this test.');
    expect(jsonOf(screen)).not.toContain('Evidence driver 1');
    await act(async () => screen.unmount());
  });

  it('removes accumulated driver picker rows when the next page is refused', async () => {
    serve({
      '/v1/drivers': [{ body: { ...driversAnswer, total: LIMITS.pageSize + 1 } }, { status: 403 }],
    });
    const screen = await mount(
      <DriverPicker visible chosenId={null} onClose={() => {}} onChoose={() => {}} />,
    );
    expect(jsonOf(screen)).toContain('Evidence driver 1');
    const more = calls.buttons.find((button) => button.label === 'Load more drivers');
    expect(more).toBeDefined();
    await act(async () => more?.onPress?.());
    await settle();
    expect(jsonOf(screen)).toContain('Refused for this test.');
    expect(jsonOf(screen)).not.toContain('Evidence driver 1');
    await act(async () => screen.unmount());
  });

  it('keeps a loaded file list under an ordinary read failure', async () => {
    serve({
      '/v1/vehicles': [{ body: vehicleList }],
      '/v1/tacho/files': [{ body: filesAnswer }, { status: 500 }],
    });
    const screen = await mount(<TachoFilesList />);
    const name = TACHO_FILES[0]!.fileName!;
    expect(jsonOf(screen)).toContain(name);
    await advancePoll();
    expect(jsonOf(screen)).toContain(name);
    expect(jsonOf(screen)).toContain('Refused for this test.');
    await act(async () => screen.unmount());
  });
});
