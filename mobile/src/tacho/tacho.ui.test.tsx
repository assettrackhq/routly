import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCESS_ERROR } from '@/api/access';
import { createFixtureTransport, FIXTURE_ORIGIN } from '@/api/navigation.fixture';
import type { TachoDue } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { ThemeProvider } from '@/theme';
import FleetTacho from '../../app/(app)/(fleet)/tacho';
import More from '../../app/(app)/(more)/more/index';
import TachoListScreen from '../../app/(app)/(more)/more/tacho';
import TachoDueScreen from '../../app/(app)/(more)/more/tacho-due/[subject]/[id]';
import { calendarDay } from './labels';
import { Resolved } from './TachoDueDetail';

type RowProps = {
  title?: string;
  subtitle?: string;
  value?: string;
  trailing?: ReactNode;
  onPress?: () => void;
  chevron?: boolean;
};
type ChipProps = {
  label?: string;
  choices: Array<{ value: string; label: string }>;
  chosen: string | null;
  onChoose: (value: string | null) => void;
};

const probe = vi.hoisted(() => ({
  rows: [] as RowProps[],
  groups: [] as Array<{ title?: string; note?: string }>,
  chips: [] as ChipProps[],
  flat: null as { onEndReached?: () => void; key?: string; data?: unknown[] } | null,
  flatMounts: 0,
  allowed: [] as string[],
  accessMode: 'live' as 'live' | 'loading' | 'unavailable',
  accessError: 'Access could not be read. Permission controls are unavailable.',
  organizationTimezone: 'UTC',
  subject: 'vehicle',
  id: 'v1',
  due: [] as TachoDue[],
  total: 0,
  failure: null as { message: string; cause?: unknown } | null,
  poll: vi.fn(),
  pollKey: '',
  pollData: null as unknown,
  load: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  back: vi.fn(),
}));

const reading = (
  data: unknown = null,
  extra: Partial<{ pending: boolean; loading: boolean; error: string | null; cause: unknown }> = {},
) => ({
  data,
  error: probe.failure?.message ?? null,
  cause: probe.failure?.cause ?? null,
  loading: false,
  pending: false,
  reload: vi.fn(),
  ...extra,
});

type Children = { children?: ReactNode };

vi.mock('@/api/hooks', () => ({
  useLoad: (...args: unknown[]) => probe.load(...args),
  usePoll: (path: string, options?: { query?: Record<string, string> }) => {
    const key = `${path}|${JSON.stringify(options)}`;
    if (probe.pollKey !== key) {
      probe.pollKey = key;
      probe.pollData = probe.poll(path, options);
    }
    return probe.pollData;
  },
  useWatching: () => true,
  useSend: () => ({ send: vi.fn(), busy: false, error: null }),
}));
vi.mock('@/api/access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/access')>();
  const unavailable = (error: string | null, loading: boolean) => ({
    loading,
    error,
    answer: null,
    can: () => false,
    reload: vi.fn(),
  });
  return {
    ...actual,
    useAccess: () => {
      if (probe.accessMode === 'loading') return unavailable(null, true);
      if (probe.accessMode === 'unavailable') return unavailable(probe.accessError, false);
      return {
        loading: false,
        error: null,
        answer: { role: 'viewer', actions: probe.allowed, allowed: probe.allowed },
        can: (action: string) => probe.allowed.includes(action),
        reload: vi.fn(),
      };
    },
  };
});
vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: 'https://fleet.test',
    lost: vi.fn(),
    measurement: { distance: 'km', speed: 'kmh', volume: 'l', temperature: 'c' },
    readerTimezone: 'Pacific/Honolulu',
    organizationTimezone: probe.organizationTimezone,
  }),
}));
vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ subject: probe.subject, id: probe.id }),
  useCanGoBack: () => true,
  router: { push: probe.push, replace: probe.replace, back: probe.back },
}));
vi.mock('@/lib/feel', () => ({
  feel: { select: vi.fn(), tap: vi.fn(), done: vi.fn(), refused: vi.fn() },
}));
vi.mock('react-native', async () => {
  const { useEffect } = await import('react');
  return {
    View: ({ children }: Children) => <div>{children}</div>,
    Text: ({ children }: Children) => <span>{children}</span>,
    ScrollView: ({ children }: Children) => <div>{children}</div>,
    Pressable: ({ children }: Children) => <div>{children}</div>,
    ActivityIndicator: () => <progress />,
    StyleSheet: { hairlineWidth: 0.5 },
    Platform: { OS: 'ios', select: ({ ios }: { ios: unknown }) => ios },
    useColorScheme: () => 'light',
    FlatList: (props: {
      data?: unknown[];
      renderItem?: (input: { item: unknown; index: number }) => ReactNode;
      ListHeaderComponent?: ReactNode;
      ListEmptyComponent?: ReactNode;
      ListFooterComponent?: ReactNode;
      onEndReached?: () => void;
      key?: string;
    }) => {
      useEffect(() => {
        probe.flatMounts += 1;
        return () => {
          probe.flatMounts -= 1;
        };
      }, []);
      probe.flat = props;
      return (
        <div>
          {props.ListHeaderComponent}
          {props.data && props.data.length > 0
            ? props.data.map((item, index) => (
                <div key={JSON.stringify(item)}>{props.renderItem?.({ item, index })}</div>
              ))
            : props.ListEmptyComponent}
          {props.ListFooterComponent}
        </div>
      );
    },
    RefreshControl: () => null,
  };
});
vi.mock('@/ui', () => {
  const box = ({ children }: Children) => <div>{children}</div>;
  return {
    Page: box,
    Inset: box,
    Card: box,
    Row: box,
    Missing: box,
    Refusal: box,
    Empty: box,
    Txt: ({ children }: Children) => <span>{children}</span>,
    RowDivider: () => null,
    Icon: () => null,
    Busy: ({ label }: { label?: string }) => <span>{label}</span>,
    Pill: ({ label }: { label?: string }) => <span>{label}</span>,
    Group: ({ title, note, children }: Children & { title?: string; note?: string }) => {
      probe.groups.push({ title, note });
      return (
        <section>
          {title}
          {note}
          {children}
        </section>
      );
    },
    ListRow: (props: RowProps) => {
      probe.rows.push(props);
      return (
        <div>
          {props.title}
          {props.subtitle}
          {props.value}
          {props.trailing}
        </div>
      );
    },
    Button: (props: { label: string; onPress?: () => void }) => (
      <button type="button">{props.label}</button>
    ),
    Chips: (props: ChipProps) => {
      probe.chips.push(props);
      return <div>{props.choices.map((choice) => choice.label).join(' ')}</div>;
    },
  };
});

const themed = (child: ReactNode) => <ThemeProvider>{child}</ThemeProvider>;
const show = (child: ReactNode) => renderToStaticMarkup(themed(child));

type View = {
  json: () => string;
  update: (child: ReactNode) => Promise<void>;
};

// Renders under act and always unmounts and clears the act flag, so each async case owns one view.
async function mounted<T>(child: ReactNode, run: (view: View) => Promise<T> | T): Promise<T> {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let widget: ReactTestRenderer | undefined;
  await act(async () => {
    widget = create(themed(child));
  });
  const view: View = {
    json: () => JSON.stringify(widget?.toJSON()),
    update: (next: ReactNode) =>
      act(async () => {
        widget?.update(themed(next));
      }),
  };
  try {
    return await run(view);
  } finally {
    if (widget) await act(async () => widget?.unmount());
    vi.unstubAllGlobals();
  }
}

const vehicle: TachoDue = {
  subject: 'vehicle',
  id: 'v1',
  name: 'Van 7',
  trackedFrom: '2024-01-01',
  coveredThrough: '2024-06-30',
  dueOn: '2024-09-28',
  state: 'overdue',
  cardExpiresOn: null,
  cardExpired: false,
  lockGaps: [
    {
      lockIn: '2024-07-01T08:00:00.000Z',
      lockOut: '2024-07-02T09:30:00.000Z',
      companyName: 'Nordic Freight',
    },
    { lockIn: '2024-07-05T10:00:00.000Z', lockOut: null, companyName: 'Baltic Haulage' },
  ],
};
const driver: TachoDue = {
  subject: 'driver',
  id: 'd1',
  name: 'Ada Driver',
  trackedFrom: '2024-02-01',
  coveredThrough: null,
  dueOn: '2024-02-29',
  state: 'soon',
  cardExpiresOn: '2024-04-15',
  cardExpired: true,
  lockGaps: [],
};
const ok: TachoDue = {
  subject: 'driver',
  id: 'd2',
  name: 'Ben Driver',
  trackedFrom: '2024-01-01',
  coveredThrough: '2024-02-20',
  dueOn: '2024-03-20',
  state: 'ok',
  cardExpiresOn: '2027-01-01',
  cardExpired: false,
  lockGaps: [],
};

const rowOf = (title: string) => probe.rows.findLast((entry) => entry.title === title);
const chipOf = (label: string) => probe.chips.findLast((entry) => entry.label === label);
const choiceValues = (label: string) => chipOf(label)?.choices.map((choice) => choice.value);
const expectPush = (pathname: string, params: Record<string, string>) =>
  expect(probe.push).toHaveBeenCalledWith({ pathname, params });
const noteOf = (title: string) => probe.groups.findLast((group) => group.title === title)?.note;
const denialNote = 'Opening the driver screen needs drivers.read.';
const driverClosed = () => {
  expect(rowOf('Ada Driver')?.onPress).toBeUndefined();
  expect(rowOf('Ada Driver')?.chevron).toBe(false);
};
const denialShown = () => probe.groups.some((group) => group.note === denialNote);
const pageQuery = (subject: string, page: string) => ({
  subject,
  page,
  pageSize: String(LIMITS.pageSize),
});
const duePage = (due: TachoDue[], page = 1, total = 30) =>
  reading({ due, total, page, pageSize: LIMITS.pageSize });
const pagedPoll = (reply: (page: number) => unknown) =>
  probe.poll.mockImplementation((_path: string, options?: { query?: Record<string, string> }) =>
    reply(Number(options?.query?.page ?? '1')),
  );
const detailOnPages = (
  id: string,
  reply: (page: number) => unknown,
  check: (json: string) => void,
) => {
  probe.subject = 'driver';
  probe.id = id;
  pagedPoll(reply);
  return mounted(<TachoDueScreen />, ({ json }) => check(json()));
};
const calledPages = () => probe.poll.mock.calls.map(([, options]) => options?.query?.page);
const calledQueries = () => probe.poll.mock.calls.map(([, options]) => options?.query);
const lastQuery = (query: Record<string, string | undefined>) =>
  expect(probe.poll).toHaveBeenLastCalledWith('/v1/tacho/due', { query });
const resolved = (mode: typeof probe.accessMode, allowed = ['tacho.read', 'drivers.read']) => {
  probe.accessMode = mode;
  probe.allowed = allowed;
  return show(<Resolved due={driver} error={null} />);
};

beforeEach(() => {
  probe.rows.length = probe.groups.length = probe.chips.length = 0;
  probe.flat = null;
  probe.flatMounts = 0;
  probe.allowed = ['tacho.read'];
  probe.accessMode = 'live';
  probe.accessError = ACCESS_ERROR;
  probe.organizationTimezone = 'UTC';
  probe.subject = 'vehicle';
  probe.id = 'v1';
  probe.due = [vehicle, driver, ok];
  probe.total = 3;
  probe.failure = null;
  probe.pollKey = '';
  probe.pollData = null;
  vi.clearAllMocks();
  probe.poll.mockImplementation((_path: string, options?: { query?: Record<string, string> }) => {
    if (probe.failure) return reading();
    const query = options?.query ?? {};
    const due = probe.due.filter(
      (entry) =>
        (!query.subject || entry.subject === query.subject) &&
        (!query.state || entry.state === query.state),
    );
    return reading({
      due,
      total: probe.total,
      page: Number(query.page ?? '1'),
      pageSize: Number(query.pageSize ?? '25'),
    });
  });
  probe.load.mockImplementation(() => reading());
});

const originalTimezone = process.env.TZ;

afterEach(() => {
  vi.useRealTimers();
  if (originalTimezone === undefined) delete process.env.TZ;
  else process.env.TZ = originalTimezone;
  probe.organizationTimezone = 'UTC';
});

describe('Tachograph list and filters', () => {
  it('refuses a direct link without tacho.read and never polls', () => {
    probe.allowed = ['drivers.read'];
    const markup = show(<TachoListScreen />);
    expect(markup).toContain('This screen needs tacho.read');
    expect(markup).toContain('does not allow');
    expect(probe.poll).not.toHaveBeenCalled();
  });

  it('keeps the fleet alias on the same guarded screen', async () => {
    probe.allowed = [];
    expect(show(<FleetTacho />)).toContain('This screen needs tacho.read');
    expect(probe.poll).not.toHaveBeenCalled();
    probe.allowed = ['tacho.read'];
    await mounted(<FleetTacho />, ({ json }) => {
      expect(json()).toContain('Van 7');
      expect(json()).toContain('Ada Driver');
    });
  });

  it('loads GET /v1/tacho/due with subject, state and paging filters', async () => {
    await mounted(<TachoListScreen />, async ({ json }) => {
      expect(probe.poll).toHaveBeenCalledWith('/v1/tacho/due', {
        query: { subject: undefined, state: undefined, page: '1', pageSize: '25' },
      });
      expect([...new Set(probe.chips.map((chip) => chip.label))]).toEqual(['Subject', 'State']);
      expect(choiceValues('Subject')).toEqual(['vehicle', 'driver']);
      expect(choiceValues('State')).toEqual(['overdue', 'soon', 'ok']);
      const subject = chipOf('Subject');
      const state = chipOf('State');
      await act(async () => subject?.onChoose('driver'));
      await act(async () => state?.onChoose('overdue'));
      lastQuery({ subject: 'driver', state: 'overdue', page: '1', pageSize: '25' });
      expect(json()).toContain('No downloads match these filters.');
      await act(async () => {
        subject?.onChoose(null);
        state?.onChoose(null);
      });
      expect(json()).toContain('Van 7');
      lastQuery({ subject: undefined, state: undefined, page: '1', pageSize: '25' });
    });
  });

  it('distinguishes an unfiltered empty install from a filter with no matches', () => {
    probe.due = [];
    probe.total = 0;
    const unfiltered = show(<TachoListScreen />);
    expect(unfiltered).toContain('No vehicle unit or driver card is tracked yet.');
    expect(unfiltered).not.toContain('No downloads match these filters.');
  });

  it('opens both list subjects on the shared due detail route', async () => {
    await mounted(<TachoListScreen />, async () => {
      for (const [title, subject, id] of [
        ['Van 7', 'vehicle', 'v1'],
        ['Ada Driver', 'driver', 'd1'],
      ] as const) {
        const row = rowOf(title);
        expect(row?.onPress).toBeDefined();
        await act(async () => row?.onPress?.());
        expectPush('/more/tacho-due/[subject]/[id]', { subject, id });
        probe.push.mockClear();
      }
    });
  });

  it('advances pages and keeps filters when opening a row and returning', async () => {
    probe.total = 30;
    await mounted(<TachoListScreen />, async ({ update }) => {
      expect(probe.flatMounts).toBe(1);
      await act(async () => probe.flat?.onEndReached?.());
      expect(probe.flatMounts).toBe(1);
      lastQuery({ subject: undefined, state: undefined, page: '2', pageSize: '25' });
      const subject = chipOf('Subject');
      await act(async () => subject?.onChoose('driver'));
      expect(probe.flatMounts).toBe(1);
      lastQuery({ subject: 'driver', state: undefined, page: '1', pageSize: '25' });
      expect(chipOf('Subject')?.chosen).toBe('driver');
      const row = rowOf('Ada Driver');
      expect(row?.onPress).toBeDefined();
      await act(async () => row?.onPress?.());
      expectPush('/more/tacho-due/[subject]/[id]', { subject: 'driver', id: 'd1' });
      // A same-screen poll refreshes rows without unmounting the native list or restoring scroll.
      probe.pollData = reading({ due: [driver], total: 1, page: 1, pageSize: LIMITS.pageSize });
      await update(<TachoListScreen />);
      expect(probe.flatMounts).toBe(1);
      expect(chipOf('Subject')?.chosen).toBe('driver');
      expect(probe.rows.some((entry) => entry.title === 'Ada Driver')).toBe(true);
    });
  });

  it('offers Tachograph in More only with tacho.read', () => {
    probe.allowed = ['drivers.read'];
    let markup = show(<More />);
    expect(markup).not.toContain('Tachograph');
    probe.allowed = ['tacho.read'];
    markup = show(<More />);
    expect(markup).toContain('Tachograph');
    rowOf('Tachograph')?.onPress?.();
    expect(probe.push).toHaveBeenCalledWith({ pathname: '/more/tacho' });
  });
});

describe('Tachograph due detail', () => {
  it('shows tracking start, null covered-through, the estimate, card expiry and every lock gap', () => {
    probe.subject = 'driver';
    probe.id = 'd1';
    probe.poll.mockImplementation(() =>
      reading({ due: [vehicle, driver, ok], total: 3, page: 1, pageSize: 25 }),
    );
    const markup = show(<TachoDueScreen />);
    expect(probe.poll).toHaveBeenCalledWith('/v1/tacho/due', {
      query: pageQuery('driver', '1'),
      resetOnKeyChange: true,
    });
    for (const text of [
      denialNote,
      'Tracked from',
      calendarDay(driver.trackedFrom),
      'Covered through',
      'No first download',
      'Estimated due date',
      calendarDay(driver.dueOn),
      'Card expiry',
      calendarDay(driver.cardExpiresOn ?? ''),
      'Expired',
    ])
      expect(markup).toContain(text);
  });

  it('lists every lock gap of a vehicle unit', () => {
    probe.subject = 'vehicle';
    probe.id = 'v1';
    const markup = show(<TachoDueScreen />);
    expect(probe.poll).toHaveBeenCalledWith('/v1/tacho/due', {
      query: pageQuery('vehicle', '1'),
      resetOnKeyChange: true,
    });
    for (const company of ['Nordic Freight', 'Baltic Haulage']) expect(markup).toContain(company);
    expect(probe.rows.filter((row) => row.title?.includes('Haulage'))).toHaveLength(1);
    expect(probe.groups.some((group) => group.title === 'Lock gaps')).toBe(true);
  });

  it('opens a vehicle unit even when drivers.read is also held', () => {
    probe.allowed = ['tacho.read', 'drivers.read'];
    show(<TachoDueScreen />);
    const row = rowOf('Van 7');
    expect(row?.onPress).toBeDefined();
    row?.onPress?.();
    expect(probe.push).toHaveBeenCalledTimes(1);
    expectPush('/unit/[id]', { id: 'v1' });
  });

  it('opens a driver screen only with drivers.read', () => {
    probe.subject = 'driver';
    probe.id = 'd1';
    probe.allowed = ['tacho.read'];
    show(<TachoDueScreen />);
    driverClosed();
    probe.rows.length = 0;
    probe.push.mockClear();
    probe.allowed = ['tacho.read', 'drivers.read'];
    show(<TachoDueScreen />);
    const row = rowOf('Ada Driver');
    expect(row?.onPress).toBeDefined();
    row?.onPress?.();
    expect(probe.push).toHaveBeenCalledTimes(1);
    expectPush('/more/driver/[id]', { id: 'd1' });
    expect(probe.push).not.toHaveBeenCalledWith(
      expect.objectContaining({ pathname: '/unit/[id]' }),
    );
  });

  it('opens a driver row from Resolved only when drivers.read is ready', () => {
    const markup = resolved('live');
    expect(noteOf('Driver card')).toBeUndefined();
    const row = rowOf('Ada Driver');
    expect(row?.onPress).toBeDefined();
    row?.onPress?.();
    expectPush('/more/driver/[id]', { id: 'd1' });
    expect(markup).not.toContain(denialNote);
  });

  it('does not flash a driver permission denial while access is loading', async () => {
    probe.allowed = ['tacho.read', 'drivers.read'];
    probe.accessMode = 'loading';
    await mounted(<Resolved due={driver} error={null} />, async ({ update }) => {
      driverClosed();
      expect(noteOf('Driver card')).toBeUndefined();
      expect(denialShown()).toBe(false);
      probe.accessMode = 'live';
      await update(<Resolved due={driver} error={null} />);
      expect(rowOf('Ada Driver')?.onPress).toBeDefined();
      expect(denialShown()).toBe(false);
    });
  });

  it('keeps the exact driver denial note when drivers.read is denied', () => {
    const markup = resolved('live', ['tacho.read']);
    expect(noteOf('Driver card')).toBe(denialNote);
    expect(markup).toContain(denialNote);
    driverClosed();
  });

  it('shows the failed access message instead of a false drivers.read denial', () => {
    probe.accessError = `${ACCESS_ERROR} The install did not answer.`;
    const markup = resolved('unavailable');
    expect(noteOf('Driver card')).toBe(probe.accessError);
    expect(markup).toContain(probe.accessError);
    expect(markup).not.toContain(denialNote);
    expect(markup).not.toContain('does not allow');
    driverClosed();
  });

  it('refuses a direct detail link without tacho.read even when drivers.read is held', () => {
    probe.allowed = ['drivers.read'];
    const markup = show(<TachoDueScreen />);
    expect(markup).toContain('This screen needs tacho.read');
    expect(probe.poll).not.toHaveBeenCalled();
  });

  it('rejects an invalid subject before requesting any due page', () => {
    probe.subject = 'bogus';
    const markup = show(<TachoDueScreen />);
    expect(markup).toContain('This download is not tracked on this install.');
    expect(probe.poll).not.toHaveBeenCalled();
  });

  it('finds a target row beyond the first page of its subject', async () => {
    const reply = (page: number) => duePage(page === 2 ? [ok] : [driver], page);
    await detailOnPages('d2', reply, (json) => {
      expect(calledQueries()).toEqual([pageQuery('driver', '1'), pageQuery('driver', '2')]);
      expect(json).toContain('Ben Driver');
    });
  });

  it('keeps waiting instead of claiming missing while the next page is delayed', async () => {
    await detailOnPages(
      'd2',
      (page) => (page === 2 ? reading(null, { pending: true }) : duePage([driver], 1)),
      (json) => {
        expect(probe.poll).toHaveBeenLastCalledWith(
          '/v1/tacho/due',
          expect.objectContaining({ query: pageQuery('driver', '2') }),
        );
        expect(json).toContain('Asking the install when this download is due…');
        expect(json).not.toContain('This download is not tracked on this install.');
      },
    );
  });

  it('reports a record missing only after exhausting its subject pages', async () => {
    const reply = (page: number) => duePage(page === 2 ? [ok] : [driver], page);
    await detailOnPages('missing', reply, (json) => {
      expect(calledPages()).toEqual(['1', '2']);
      expect(json).toContain('This download is not tracked on this install.');
    });
  });

  it('shows a read refusal when the due list has no answer', () => {
    probe.failure = { message: 'Network down' };
    const markup = show(<TachoDueScreen />);
    expect(markup).toContain('The install could not be reached. Try again.');
  });

  it('shows the read refusal instead of missing when a later page fails', async () => {
    await detailOnPages(
      'd2',
      (page) => (page === 2 ? reading(null, { error: 'Network down' }) : duePage([driver], 1)),
      (json) => {
        expect(calledPages()).toEqual(['1', '2']);
        expect(json).toContain('The install could not be reached. Try again.');
        expect(json).not.toContain('This download is not tracked on this install.');
      },
    );
  });
});

describe('staged hosted Tachograph fixture', () => {
  it('turns the unfiltered list empty only after both populated detail flows', async () => {
    type Page = { due: Array<{ subject: string; id: string; state: string }>; total: number };
    const fixture = createFixtureTransport();
    const url = (query: Record<string, string>) => {
      const target = new URL('/v1/tacho/due', FIXTURE_ORIGIN);
      for (const [name, value] of Object.entries(query)) target.searchParams.set(name, value);
      return target;
    };
    const readPage = async (query: Record<string, string>) => {
      const response = await fixture.fetch(url(query));
      expect(response.status).toBe(200);
      return (await response.json()) as Page;
    };
    const page = { page: '1', pageSize: String(LIMITS.pageSize) };
    const driverQuery = { subject: 'driver', ...page };
    expect((await readPage(page)).due.map((entry) => entry.state)).toEqual([
      'overdue',
      'soon',
      'ok',
    ]);
    // Filtering driver cards in the hosted flow is not the later driver-card detail lookup.
    expect((await readPage(driverQuery)).total).toBe(2);
    expect((await readPage(page)).total).toBe(3);
    expect((await readPage({ ...driverQuery, state: 'overdue' })).due).toEqual([]);
    expect((await readPage(driverQuery)).total).toBe(2);
    expect((await readPage(page)).total).toBe(3);
    expect((await readPage({ subject: 'vehicle', ...page })).due).toMatchObject([
      { subject: 'vehicle', id: 'fixture-1' },
    ]);
    expect((await readPage(page)).total).toBe(3);
    expect((await readPage(driverQuery)).total).toBe(2);
    const empty = await readPage(page);
    expect(empty).toMatchObject({ due: [], total: 0 });
    expect((await readPage(driverQuery)).total).toBe(0);
    expect((await readPage({ subject: 'vehicle', ...page })).total).toBe(0);
    expect((await fixture.fetch(url({ ...driverQuery, state: 'soon' }))).status).toBe(400);
  });
});

describe('calendar days on due dates', () => {
  it('reads YYYY-MM-DD as the same calendar day in any phone timezone', () => {
    for (const zone of ['Pacific/Honolulu', 'Pacific/Kiritimati', 'UTC']) {
      process.env.TZ = zone;
      expect(calendarDay('2024-03-01')).toBe('Fri, Mar 1');
      expect(calendarDay('2023-12-31')).toBe('Sun, Dec 31');
      expect(calendarDay('2024-01-01')).toBe('Mon, Jan 1');
    }
  });

  it('anchors Today to the install zone near midnight without shifting dates', async () => {
    probe.organizationTimezone = 'America/New_York';
    process.env.TZ = 'Pacific/Honolulu';
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-12-26T00:00:00.000Z'));
    probe.total = 3;
    probe.due = [
      { ...vehicle, id: 'v2', name: 'Tomorrow Van', dueOn: '2025-12-26' },
      { ...vehicle, id: 'v3', name: 'Today Van', dueOn: '2025-12-25' },
      { ...vehicle, id: 'v4', name: 'Later Van', dueOn: '2025-12-31' },
    ];
    expect(calendarDay('2025-12-26', 'America/New_York')).not.toBe('Today');
    expect(calendarDay('2025-12-26', 'America/New_York')).toBe('Fri, Dec 26');
    expect(calendarDay('2025-12-25', 'America/New_York')).toBe('Today');
    expect(calendarDay('2025-12-25')).toBe('Yesterday');
    expect(calendarDay('2025-12-31')).toBe('Wed, Dec 31');
    await mounted(<TachoListScreen />, () => {
      const label = (title: string) => {
        const trailing = rowOf(title)?.trailing as { props?: { label?: string } } | undefined;
        return trailing?.props?.label;
      };
      expect(label('Tomorrow Van')).toBe('Overdue Fri, Dec 26');
      expect(label('Tomorrow Van')).not.toContain('Today');
      expect(label('Today Van')).toBe('Overdue Today');
      expect(label('Later Van')).toBe('Overdue Wed, Dec 31');
    });
  });
});
