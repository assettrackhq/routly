import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import type { TachoDue, Units } from '@/api/schema';
import { fixtureUnit } from '@/api/unit.fixture';
import { LIMITS } from '@/config/limits';
import { dayStamp } from '@/lib/format';
import { calendarDay } from './labels';
import { TachoTracking } from './TachoTracking';
import { trackingFailure } from './tracking';

vi.hoisted(() => Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }));

interface RowProps {
  title?: string;
  subtitle?: string;
  onPress?: () => void;
}
interface AskCall {
  title: string;
  picks: Array<{ label: string; destructive?: boolean }>;
  choose: (at: number | null) => void;
  message?: string;
}

const probe = vi.hoisted(() => ({
  allowed: ['tacho.upload', 'tacho.read', 'drivers.read'] as string[],
  vehicles: [] as Units['vehicles'],
  vehiclesError: null as string | null,
  rows: [] as RowProps[],
  ask: vi.fn(),
  trackedVehicles: vi.fn(),
  putTracking: vi.fn(),
  deleteTracking: vi.fn(),
  lost: vi.fn(),
}));

vi.mock('@/api/access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/access')>();
  return {
    ...actual,
    useAccess: () => ({
      loading: false,
      error: null,
      answer: { role: 'operator', actions: probe.allowed, allowed: probe.allowed },
      can: (action: string) => probe.allowed.includes(action),
      reload: vi.fn(),
    }),
  };
});
vi.mock('@/api/hooks', () => ({
  useLoad: () => ({
    data: probe.vehiclesError ? null : { vehicles: probe.vehicles },
    error: probe.vehiclesError,
    cause: probe.vehiclesError ? new ApiError(500, probe.vehiclesError) : null,
    loading: false,
    pending: false,
    reload: vi.fn(),
  }),
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: 'https://fleet.test',
    lost: probe.lost,
    organizationTimezone: 'UTC',
  }),
}));
vi.mock('@/lib/feel', () => ({
  feel: { select: vi.fn(), tap: vi.fn(), done: vi.fn(), refused: vi.fn() },
}));
vi.mock('@/theme', () => ({
  GUTTER: 16,
  SPACE: { xs: 2, sm: 4, md: 8, xl: 16 },
  useTheme: () => ({ c: { border: '#ddd' } }),
}));
vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  router: { push: vi.fn(), replace: vi.fn() },
}));
vi.mock('./tracking', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./tracking')>();
  return {
    ...actual,
    trackedVehicles: (...args: unknown[]) => probe.trackedVehicles(...args),
    putTracking: (...args: unknown[]) => probe.putTracking(...args),
    deleteTracking: (...args: unknown[]) => probe.deleteTracking(...args),
  };
});
vi.mock('@/ui', () => {
  const box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Page: box,
    Inset: box,
    Group: ({ title, children }: { title?: string; children?: ReactNode }) => (
      <section>
        {title}
        {children}
      </section>
    ),
    Refusal: ({ children }: { children?: ReactNode }) =>
      children ? <div role="alert">{children}</div> : null,
    Txt: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
    ListRow: (props: RowProps) => {
      probe.rows.push(props);
      return (
        <button type="button" onClick={props.onPress}>
          {props.title}
          {props.subtitle ? ` ${props.subtitle}` : ''}
        </button>
      );
    },
    ask: (title: string, picks: unknown, then: (at: number | null) => void, message?: string) =>
      probe.ask(title, picks, then, message),
    unitTitle: (unit: { name: string; plate?: string | null }) =>
      unit.plate ? `${unit.name} · ${unit.plate}` : unit.name,
  };
});

const vehicle = (id: string, name: string, plate: string): Units['vehicles'][number] => ({
  ...fixtureUnit(1),
  id,
  ident: id,
  name,
  plate,
});

const VAN_7 = vehicle('van-7', 'Van 7', 'AB-123');
const VAN_8 = vehicle('van-8', 'Van 8', 'AB-124');

const due = (id: string, name: string, trackedFrom: string): TachoDue => ({
  subject: 'vehicle',
  id,
  name,
  trackedFrom,
  coveredThrough: null,
  dueOn: '2027-03-01',
  state: 'ok',
  cardExpiresOn: null,
  cardExpired: false,
  lockGaps: [],
});

const mount = async (): Promise<ReactTestRenderer> => {
  let screen: ReactTestRenderer | undefined;
  await act(async () => {
    screen = create(<TachoTracking />);
  });
  return screen!;
};

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

const text = (screen: ReactTestRenderer) => JSON.stringify(screen.toJSON());
const rowWith = (title: string) => {
  const matches = probe.rows.filter((row) => row.title === title);
  return matches.at(-1);
};
const trackedRow = (title: string) => rowWith(title)?.subtitle?.startsWith('Tracked from') === true;
const untrackedRow = (title: string) => rowWith(title)?.subtitle === 'Not tracked';

const lastAsk = (): AskCall => {
  const call = probe.ask.mock.calls.at(-1);
  if (!call) throw new Error('No ask sheet opened');
  return { title: call[0], picks: call[1], choose: call[2], message: call[3] };
};

beforeEach(() => {
  vi.clearAllMocks();
  probe.allowed = ['tacho.upload', 'tacho.read', 'drivers.read'];
  probe.vehicles = [VAN_7, VAN_8];
  probe.vehiclesError = null;
  probe.rows.length = 0;
  probe.trackedVehicles.mockResolvedValue([]);
  probe.putTracking.mockResolvedValue({});
  probe.deleteTracking.mockResolvedValue({ ok: true });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('vehicle unit tracking screen', () => {
  it('reads tracked units from the due list and starts tracking by choosing a day', async () => {
    probe.trackedVehicles
      .mockResolvedValueOnce([due('van-7', 'Van 7', '2026-12-20')])
      .mockResolvedValueOnce([
        due('van-7', 'Van 7', '2026-12-20'),
        due('van-8', 'Van 8', dayStamp(0, 'UTC')),
      ]);
    const screen = await mount();
    await settle();
    expect(trackedRow('Van 7 · AB-123')).toBe(true);
    expect(
      probe.rows.some((row) => row.subtitle === `Tracked from ${calendarDay('2026-12-20', 'UTC')}`),
    ).toBe(true);
    expect(untrackedRow('Van 8 · AB-124')).toBe(true);

    await act(async () => {
      rowWith('Van 8 · AB-124')?.onPress?.();
    });
    const start = lastAsk();
    expect(start.title).toBe('Start tracking Van 8 · AB-124');
    expect(start.picks).toHaveLength(LIMITS.tachoTrackingDays);
    expect(start.picks[0]?.label).toBe('Today');

    probe.putTracking.mockResolvedValue({ vehicleId: 'van-8', trackedFrom: dayStamp(0, 'UTC') });
    await act(async () => start.choose(0));
    await settle();
    expect(probe.putTracking).toHaveBeenCalledWith(
      'https://fleet.test',
      'van-8',
      dayStamp(0, 'UTC'),
    );
    expect(probe.trackedVehicles).toHaveBeenCalledTimes(2);
    expect(trackedRow('Van 8 · AB-124')).toBe(true);
    expect(
      probe.rows.some(
        (row) => row.subtitle === `Tracked from ${calendarDay(dayStamp(0, 'UTC'), 'UTC')}`,
      ),
    ).toBe(true);
    expect(untrackedRow('Van 8 · AB-124')).toBe(false);
    await act(async () => screen.unmount());
  });

  it('moves a tracked unit to another start day', async () => {
    probe.trackedVehicles
      .mockResolvedValueOnce([due('van-7', 'Van 7', '2026-12-20')])
      .mockResolvedValueOnce([due('van-7', 'Van 7', dayStamp(1, 'UTC'))]);
    const screen = await mount();
    await settle();

    await act(async () => {
      rowWith('Van 7 · AB-123')?.onPress?.();
    });
    const menu = lastAsk();
    expect(menu.title).toBe('Van 7 · AB-123');
    expect(menu.picks.map((pick) => pick.label)).toEqual(['Move start day', 'Stop tracking']);
    await act(async () => menu.choose(0));

    const day = lastAsk();
    expect(day.title).toBe('Move start day for Van 7 · AB-123');
    expect(day.picks[0]?.label).toBe('Today');
    expect(day.picks[1]?.label).toBe('Yesterday');
    await act(async () => day.choose(1));
    await settle();

    expect(probe.putTracking).toHaveBeenCalledWith(
      'https://fleet.test',
      'van-7',
      dayStamp(1, 'UTC'),
    );
    expect(
      probe.rows.some(
        (row) =>
          row.title === 'Van 7 · AB-123' &&
          row.subtitle === `Tracked from ${calendarDay(dayStamp(1, 'UTC'), 'UTC')}`,
      ),
    ).toBe(true);
    await act(async () => screen.unmount());
  });

  it('asks before stopping and explains the files stay and the next file starts tracking', async () => {
    probe.trackedVehicles
      .mockResolvedValueOnce([due('van-7', 'Van 7', '2026-12-20')])
      .mockResolvedValueOnce([]);
    const screen = await mount();
    await settle();

    await act(async () => {
      rowWith('Van 7 · AB-123')?.onPress?.();
    });
    await act(async () => lastAsk().choose(1));
    const confirm = lastAsk();
    expect(confirm.title).toBe('Stop tracking Van 7 · AB-123');
    expect(confirm.picks).toEqual([{ label: 'Stop tracking', destructive: true }]);
    expect(confirm.message).toBe(
      'The files stay on the install. The next matched vehicle-unit file starts tracking again.',
    );
    expect(probe.deleteTracking).not.toHaveBeenCalled();

    await act(async () => confirm.choose(null));
    expect(probe.deleteTracking).not.toHaveBeenCalled();

    await act(async () => {
      rowWith('Van 7 · AB-123')?.onPress?.();
    });
    await act(async () => lastAsk().choose(1));
    const again = lastAsk();
    probe.deleteTracking.mockResolvedValue({ ok: true });
    await act(async () => again.choose(0));
    await settle();

    expect(probe.deleteTracking).toHaveBeenCalledWith('https://fleet.test', 'van-7');
    expect(probe.trackedVehicles).toHaveBeenCalledTimes(2);
    expect(trackedRow('Van 7 · AB-123')).toBe(false);
    expect(untrackedRow('Van 7 · AB-123')).toBe(true);
    await act(async () => screen.unmount());
  });

  it('does not change the screen until the server answers', async () => {
    let resolvePut!: (value: unknown) => void;
    const pending = new Promise((resolve) => {
      resolvePut = resolve;
    });
    probe.trackedVehicles
      .mockResolvedValueOnce([due('van-7', 'Van 7', '2026-12-20')])
      .mockResolvedValueOnce([
        due('van-7', 'Van 7', '2026-12-20'),
        due('van-8', 'Van 8', dayStamp(0, 'UTC')),
      ]);
    probe.putTracking.mockReturnValue(pending);
    const screen = await mount();
    await settle();

    await act(async () => {
      rowWith('Van 8 · AB-124')?.onPress?.();
    });
    await act(async () => lastAsk().choose(0));
    expect(untrackedRow('Van 8 · AB-124')).toBe(true);
    expect(trackedRow('Van 8 · AB-124')).toBe(false);
    expect(probe.trackedVehicles).toHaveBeenCalledTimes(1);
    expect(text(screen)).toContain('Sending the change to the install…');

    await act(async () => {
      resolvePut({ vehicleId: 'van-8', trackedFrom: dayStamp(0, 'UTC') });
      await Promise.resolve();
      await Promise.resolve();
    });
    await settle();
    expect(trackedRow('Van 8 · AB-124')).toBe(true);
    expect(untrackedRow('Van 8 · AB-124')).toBe(false);
    await act(async () => screen.unmount());
  });
});

const FAILURES: Array<{
  op: 'put' | 'delete';
  status: number;
  message: string;
}> = [
  { op: 'put', status: 400, message: 'TrackedFrom must be YYYY-MM-DD' },
  { op: 'put', status: 401, message: 'Not signed in' },
  { op: 'put', status: 403, message: 'Forbidden' },
  { op: 'put', status: 404, message: 'No such vehicle' },
  { op: 'put', status: 0, message: 'Cannot reach https://fleet.test. Network request failed' },
  { op: 'delete', status: 401, message: 'Not signed in' },
  { op: 'delete', status: 403, message: 'Forbidden' },
  { op: 'delete', status: 404, message: 'This vehicle is not tracked' },
  { op: 'delete', status: 0, message: 'Cannot reach https://fleet.test. Network request failed' },
];

describe('unit tracking failures keep the earlier state and show why', () => {
  it.each(FAILURES)(
    '$op with $status keeps the tracked list and shows the reason',
    async ({ op, status, message }) => {
      probe.trackedVehicles.mockResolvedValueOnce([due('van-7', 'Van 7', '2026-12-20')]);
      const failure = new ApiError(status, message);
      if (op === 'put') probe.putTracking.mockRejectedValue(failure);
      else probe.deleteTracking.mockRejectedValue(failure);
      const screen = await mount();
      await settle();

      if (op === 'put') {
        await act(async () => {
          rowWith('Van 8 · AB-124')?.onPress?.();
        });
        await act(async () => lastAsk().choose(0));
      } else {
        await act(async () => {
          rowWith('Van 7 · AB-123')?.onPress?.();
        });
        await act(async () => lastAsk().choose(1));
        await act(async () => lastAsk().choose(0));
      }
      await settle();

      expect(text(screen)).toContain(trackingFailure(failure));
      expect(rowWith('Van 7 · AB-123')?.subtitle).toBe(
        `Tracked from ${calendarDay('2026-12-20', 'UTC')}`,
      );
      expect(trackedRow('Van 7 · AB-123')).toBe(true);
      expect(untrackedRow('Van 8 · AB-124')).toBe(true);
      expect(probe.trackedVehicles).toHaveBeenCalledTimes(1);
      if (status === 401) expect(probe.lost).toHaveBeenCalledOnce();
      else expect(probe.lost).not.toHaveBeenCalled();
      await act(async () => screen.unmount());
    },
  );
});
