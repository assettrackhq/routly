import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCESS_ERROR } from '@/api/access';
import { createFixtureTransport, FIXTURE_ORIGIN } from '@/api/navigation.fixture';
import type { TachoDue, TachoFile, TachoSyncState } from '@/api/schema';
import { TACHO_COMPLIANCE } from '@/api/tachoCompliance.fixture';
import { TACHO_FILES, tachoFileDetailOf } from '@/api/tachoFiles.fixture';
import {
  TACHO_SYNC_FAILING,
  TACHO_SYNC_LINKED,
  TACHO_SYNC_UNLINKED,
} from '@/api/tachoSync.fixture';
import { LIMITS } from '@/config/limits';
import { TACHO_COMPLETENESS, TACHO_SEVERITY, TACHO_SIGNATURE } from '@/domain/meta';
import { bytes, dateTime } from '@/lib/format';
import { ThemeProvider } from '@/theme';
import FleetTacho from '../../app/(app)/(fleet)/tacho';
import More from '../../app/(app)/(more)/more/index';
import TachoListScreen from '../../app/(app)/(more)/more/tacho';
import TachoComplianceScreen from '../../app/(app)/(more)/more/tacho-compliance/[id]';
import TachoDueScreen from '../../app/(app)/(more)/more/tacho-due/[subject]/[id]';
import TachoFileScreen from '../../app/(app)/(more)/more/tacho-file/[id]';
import TachoFilesScreen from '../../app/(app)/(more)/more/tacho-files';
import TachoSyncScreen from '../../app/(app)/(more)/more/tacho-sync';
import {
  COMPLETENESS_NOTE,
  COMPLIANCE_PERIODS,
  calendarDay,
  complianceBasisText,
  complianceGapsText,
  complianceWindow,
  DEFAULT_COMPLIANCE_PERIOD,
  dayTotalsText,
  fileTitle,
  gapNote,
  gapText,
  INDICATIVE_NOTE,
  identityText,
  importedText,
  linkedText,
  measuredText,
  ownerText,
  periodText,
  RULE_LABEL,
  SIGNATURE_NOTE,
} from './labels';
import { Resolved } from './TachoDueDetail';

type RowProps = {
  title?: string;
  subtitle?: string;
  value?: string;
  trailing?: ReactNode;
  onPress?: () => void;
  chevron?: boolean;
  selected?: boolean;
  untruncated?: boolean;
};
type ChipProps = {
  label?: string;
  choices: Array<{ value: string; label: string }>;
  chosen: string | null;
  onChoose: (value: string | null) => void;
};
type SegmentProps = {
  label?: string;
  choices: Array<{ value: string; label: string }>;
  chosen: string;
  onChoose: (value: string) => void;
};
type ButtonProps = { label: string; onPress?: () => void };

const probe = vi.hoisted(() => ({
  rows: [] as RowProps[],
  groups: [] as Array<{ title?: string; note?: string }>,
  chips: [] as ChipProps[],
  segments: [] as SegmentProps[],
  buttons: [] as ButtonProps[],
  flat: null as { onEndReached?: () => void; key?: string; data?: unknown[] } | null,
  flatMounts: 0,
  search: [] as Array<{
    value: string;
    onChangeText: (value: string) => void;
    placeholder?: string;
  }>,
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
  ask: vi.fn(),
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

// Each read keeps the answer it got for the options it asked with, so a screen with several polls
// (filters, pickers, the list itself) does not rebuild every answer on each render, while a
// change of options reads again. Tests set `probe.pollKey = ''` before a new mount to read again.
const pollAnswers = vi.hoisted(() => new Map<string, { key: string; answer: unknown }>());
vi.mock('@/api/hooks', () => ({
  useLoad: (...args: unknown[]) => probe.load(...args),
  usePoll: (path: string, options?: { query?: Record<string, string>; skip?: boolean }) => {
    if (options?.skip) return reading();
    if (probe.pollKey === '') pollAnswers.clear();
    const key = JSON.stringify(options);
    const held = pollAnswers.get(path);
    if (!held || held.key !== key) {
      const answer = probe.poll(path, options);
      pollAnswers.set(path, { key, answer });
      probe.pollKey = key;
      return answer;
    }
    return held.answer;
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
vi.mock('expo-file-system', () => ({ File: vi.fn(), Directory: vi.fn(), Paths: { cache: {} } }));
vi.mock('expo-sharing', () => ({ isAvailableAsync: vi.fn(), shareAsync: vi.fn() }));
vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ subject: probe.subject, id: probe.id }),
  useCanGoBack: () => true,
  router: { push: probe.push, replace: probe.replace, back: probe.back },
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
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
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? <div>{children}</div> : null,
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
    Button: (props: ButtonProps) => {
      probe.buttons.push(props);
      return <button type="button">{props.label}</button>;
    },
    Chips: (props: ChipProps) => {
      probe.chips.push(props);
      return <div>{props.choices.map((choice) => choice.label).join(' ')}</div>;
    },
    Search: (props: {
      value: string;
      onChangeText: (value: string) => void;
      placeholder?: string;
    }) => {
      probe.search.push(props);
      return <input value={props.value} readOnly />;
    },
    Segments: (props: SegmentProps) => {
      probe.segments.push(props);
      return <div>{props.choices.map((choice) => choice.label).join(' ')}</div>;
    },
    ask: (title: string, picks: unknown, then: unknown) => probe.ask(title, picks, then),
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
  probe.segments.length = 0;
  probe.buttons.length = 0;
  probe.flat = null;
  probe.flatMounts = 0;
  probe.search.length = 0;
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
  probe.ask.mockReset();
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

  it('opens driver compliance from a driver due item and not from a unit', () => {
    probe.subject = 'driver';
    probe.id = 'd1';
    let markup = show(<TachoDueScreen />);
    expect(markup).toContain('Tachograph compliance');
    rowOf('Tachograph compliance')?.onPress?.();
    expectPush('/more/tacho-compliance/[id]', { id: 'd1' });
    probe.rows.length = 0;
    probe.push.mockClear();
    probe.subject = 'vehicle';
    probe.id = 'v1';
    markup = show(<TachoDueScreen />);
    expect(markup).not.toContain('Tachograph compliance');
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

describe('Tachograph files list and detail', () => {
  const UNITS = {
    vehicles: [
      { id: 'fixture-1', name: 'Evidence vehicle 1' },
      { id: 'fixture-2', name: 'Evidence vehicle 2' },
    ],
  };
  const DRIVER_ROWS = {
    drivers: [
      { driver: { id: 'fixture-driver-1', name: 'Evidence driver 1' } },
      { driver: { id: 'fixture-driver-2', name: 'Evidence driver 2' } },
    ],
    total: 2,
    page: 1,
    pageSize: LIMITS.pageSize,
  };
  const DRIVER_DENIED = 'Opening the driver screen needs drivers.read.';
  const filesFor = (query: Record<string, string | undefined>) =>
    TACHO_FILES.filter(
      (file) =>
        (!query.kind || file.kind === query.kind) &&
        (!query.matched || String(Boolean(file.vehicle ?? file.driver)) === query.matched) &&
        (!query.vehicleId || file.vehicle?.id === query.vehicleId) &&
        (!query.driverId || file.driver?.id === query.driverId),
    );
  const filesPoll = () =>
    probe.poll.mockImplementation(
      (
        path: string,
        options?: {
          query?: Record<string, string>;
          params?: Record<string, string>;
          skip?: boolean;
        },
      ) => {
        if (path === '/v1/vehicles') return reading(UNITS);
        if (path === '/v1/drivers') return reading(DRIVER_ROWS);
        if (path === '/v1/tacho/files/{id}') {
          const detail = tachoFileDetailOf(options?.params?.id ?? '');
          return detail ? reading(detail) : reading(null, { error: 'Not found' });
        }
        if (path === '/v1/tacho/files') {
          const query = options?.query ?? {};
          const files = filesFor(query);
          return reading({
            files,
            total: files.length,
            page: Number(query.page ?? '1'),
            pageSize: LIMITS.pageSize,
          });
        }
        return reading();
      },
    );
  const filesQuery = (extra: Record<string, string | undefined> = {}) => ({
    kind: undefined,
    matched: undefined,
    vehicleId: undefined,
    driverId: undefined,
    page: '1',
    pageSize: String(LIMITS.pageSize),
    ...extra,
  });
  const lastFilesQuery = (query: Record<string, string | undefined>) =>
    expect(probe.poll).toHaveBeenLastCalledWith('/v1/tacho/files', {
      query,
      resetOnKeyChange: true,
      dropOnRefusal: true,
    });

  it('hides the files entry without tacho.read and explains a direct link', () => {
    probe.allowed = ['drivers.read'];
    let markup = show(<More />);
    expect(markup).not.toContain('Tachograph files');
    markup = show(<TachoFilesScreen />);
    expect(markup).toContain('This screen needs tacho.read');
    expect(markup).toContain('does not allow');
    markup = show(<TachoFileScreen />);
    expect(markup).toContain('This screen needs tacho.read');
    expect(probe.poll).not.toHaveBeenCalled();
    probe.allowed = ['tacho.read'];
    markup = show(<More />);
    expect(markup).toContain('Tachograph files');
    rowOf('Tachograph files')?.onPress?.();
    expect(probe.push).toHaveBeenCalledWith({ pathname: '/more/tacho-files' });
  });

  it('lists every fixture file with its owner, identity, period, size and states', async () => {
    probe.allowed = ['tacho.read'];
    filesPoll();
    await mounted(<TachoFilesScreen />, async ({ json }) => {
      expect(probe.poll).toHaveBeenCalledWith('/v1/tacho/files', {
        query: filesQuery(),
        resetOnKeyChange: true,
        dropOnRefusal: true,
      });
      expect([...new Set(probe.chips.map((chip) => chip.label))]).toEqual(['Kind', 'Owner']);
      expect(choiceValues('Kind')).toEqual(['vu', 'card']);
      expect(choiceValues('Owner')).toEqual(['true', 'false']);
      const text = json();
      for (const file of TACHO_FILES) {
        const row = rowOf(fileTitle(file));
        const unmatched = !file.vehicle && !file.driver;
        expect(row?.subtitle).toBe(
          [
            unmatched ? 'Unmatched · waiting for an owner' : ownerText(file),
            identityText(file),
            periodText(file, 'UTC'),
            bytes(file.size),
          ].join(' · '),
        );
        expect(text).toContain(TACHO_COMPLETENESS[file.completeness].label);
        expect(text).toContain(TACHO_SIGNATURE[file.signature].label);
        await act(async () => row?.onPress?.());
        expectPush('/more/tacho-file/[id]', { id: file.id });
        probe.push.mockClear();
      }
    });
  });

  it('filters by kind and matched, resets paging and tells an empty filter from an empty install', async () => {
    probe.allowed = ['tacho.read'];
    filesPoll();
    await mounted(<TachoFilesScreen />, async ({ json }) => {
      const kind = chipOf('Kind');
      const owner = chipOf('Owner');
      await act(async () => kind?.onChoose('card'));
      lastFilesQuery(filesQuery({ kind: 'card' }));
      await act(async () => owner?.onChoose('false'));
      lastFilesQuery(filesQuery({ kind: 'card', matched: 'false' }));
      expect(json()).toContain('evidence-card-overview.ddd');
      expect(json()).not.toContain('evidence-vu-full.ddd');
      await act(async () => kind?.onChoose(null));
      lastFilesQuery(filesQuery({ matched: 'false' }));
      expect(json()).toContain('Vehicle unit file');
      await act(async () => owner?.onChoose(null));
      lastFilesQuery(filesQuery());
      expect(json()).not.toContain('No tachograph files match these filters.');
    });
    probe.poll.mockImplementation(() =>
      reading({ files: [], total: 0, page: 1, pageSize: LIMITS.pageSize }),
    );
    probe.pollKey = '';
    await mounted(<TachoFilesScreen />, async ({ json }) => {
      expect(json()).toContain('No tachograph files yet.');
      expect(json()).not.toContain('No tachograph files match these filters.');
    });
  });

  it('picks a vehicle through the ask sheet and a driver only with drivers.read through the picker', async () => {
    probe.allowed = ['tacho.read'];
    filesPoll();
    await mounted(<TachoFilesScreen />, async () => {
      expect(probe.poll.mock.calls.some(([path]) => path === '/v1/vehicles')).toBe(true);
      expect(probe.poll).not.toHaveBeenCalledWith('/v1/drivers', expect.anything());
      expect(rowOf('Driver')).toBeUndefined();
      expect(rowOf('Vehicle')?.value).toBe('Any vehicle');
      rowOf('Vehicle')?.onPress?.();
      const [title, picks, then] = probe.ask.mock.calls.at(-1) as [
        string,
        { label: string }[],
        (at: number | null) => void,
      ];
      expect(title).toBe('Vehicle');
      expect(picks.map((pick) => pick.label)).toEqual([
        'Any vehicle',
        'Evidence vehicle 1',
        'Evidence vehicle 2',
      ]);
      await act(async () => then(1));
      lastFilesQuery(filesQuery({ vehicleId: 'fixture-1' }));
      expect(rowOf('Vehicle')?.value).toBe('Evidence vehicle 1');
      // probe.rows keeps every render's rows, so the list data is what shows what is on screen.
      expect((probe.flat?.data as TachoFile[] | undefined)?.map(fileTitle)).toEqual([
        'evidence-vu-full.ddd',
      ]);
      rowOf('Vehicle')?.onPress?.();
      const [, , clear] = probe.ask.mock.calls.at(-1) as [
        string,
        { label: string }[],
        (at: number | null) => void,
      ];
      await act(async () => clear(0));
      lastFilesQuery(filesQuery());
      expect(rowOf('Vehicle')?.value).toBe('Any vehicle');
    });
    probe.allowed = ['tacho.read', 'drivers.read'];
    probe.pollKey = '';
    filesPoll();
    await mounted(<TachoFilesScreen />, async () => {
      expect(probe.poll).not.toHaveBeenCalledWith('/v1/drivers', expect.anything());
      expect(rowOf('Driver')).toBeDefined();
      await act(async () => rowOf('Driver')?.onPress?.());
      expect(probe.poll).toHaveBeenCalledWith('/v1/drivers', {
        query: { page: '1', pageSize: String(LIMITS.pageSize) },
        skip: false,
        resetOnKeyChange: true,
        dropOnRefusal: true,
      });
      expect(probe.search.at(-1)?.placeholder).toBe('Search drivers');
      await act(async () => rowOf('Evidence driver 2')?.onPress?.());
      lastFilesQuery(filesQuery({ driverId: 'fixture-driver-2' }));
      expect(rowOf('Driver')?.value).toBe('Evidence driver 2');
      expect((probe.flat?.data as TachoFile[] | undefined)?.map(fileTitle)).toEqual([
        'evidence-card-damaged.ddd',
      ]);
    });
  });

  it('pages and searches drivers beyond the first page in the picker', async () => {
    vi.useFakeTimers();
    probe.allowed = ['tacho.read', 'drivers.read'];
    const driverRow = (index: number) => ({
      driver: {
        id: `fixture-driver-${index}`,
        name: `Evidence driver ${index}`,
        employeeNumber: `E${index}`,
        status: 'active' as const,
        trackingSince: null,
        erasedAt: null,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    });
    probe.poll.mockImplementation(
      (
        path: string,
        options?: { query?: Record<string, string>; params?: Record<string, string> },
      ) => {
        if (path === '/v1/vehicles') return reading(UNITS);
        if (path === '/v1/drivers') {
          const page = Number(options?.query?.page ?? '1');
          const q = (options?.query?.q ?? '').toLowerCase();
          const matched = Array.from({ length: 26 }, (_, at) => driverRow(at + 1)).filter((row) =>
            row.driver.name.toLowerCase().includes(q),
          );
          const start = (page - 1) * LIMITS.pageSize;
          return reading({
            drivers: matched.slice(start, start + LIMITS.pageSize),
            total: matched.length,
            page,
            pageSize: LIMITS.pageSize,
          });
        }
        if (path === '/v1/tacho/files') {
          const query = options?.query ?? {};
          const files = filesFor(query);
          return reading({
            files,
            total: files.length,
            page: Number(query.page ?? '1'),
            pageSize: LIMITS.pageSize,
          });
        }
        return reading();
      },
    );
    await mounted(<TachoFilesScreen />, async () => {
      await act(async () => rowOf('Driver')?.onPress?.());
      expect(probe.poll).toHaveBeenLastCalledWith('/v1/drivers', {
        query: { page: '1', pageSize: String(LIMITS.pageSize) },
        skip: false,
        resetOnKeyChange: true,
        dropOnRefusal: true,
      });
      expect(rowOf('Evidence driver 26')).toBeUndefined();
      const more = probe.buttons.findLast((button) => button.label === 'Load more drivers');
      expect(more).toBeDefined();
      await act(async () => more?.onPress?.());
      expect(probe.poll).toHaveBeenLastCalledWith('/v1/drivers', {
        query: { page: '2', pageSize: String(LIMITS.pageSize) },
        skip: false,
        resetOnKeyChange: true,
        dropOnRefusal: true,
      });
      expect(rowOf('Evidence driver 26')?.onPress).toBeDefined();
      const search = probe.search.at(-1);
      expect(search).toBeDefined();
      await act(async () => search?.onChangeText('driver 26'));
      await act(async () => {
        vi.advanceTimersByTime(LIMITS.searchPauseMs);
      });
      expect(probe.poll).toHaveBeenLastCalledWith('/v1/drivers', {
        query: { q: 'driver 26', page: '1', pageSize: String(LIMITS.pageSize) },
        skip: false,
        resetOnKeyChange: true,
        dropOnRefusal: true,
      });
      await act(async () => rowOf('Evidence driver 26')?.onPress?.());
      lastFilesQuery(filesQuery({ driverId: 'fixture-driver-26' }));
    });
  });

  it('advances pages and restarts at page one when a filter changes', async () => {
    probe.allowed = ['tacho.read'];
    probe.poll.mockImplementation((path: string, options?: { query?: Record<string, string> }) => {
      if (path === '/v1/vehicles') return reading(UNITS);
      if (path === '/v1/tacho/files') {
        const page = Number(options?.query?.page ?? '1');
        return reading({
          files: page === 1 ? [TACHO_FILES[0]] : [TACHO_FILES[1]],
          total: 30,
          page,
          pageSize: LIMITS.pageSize,
        });
      }
      return reading();
    });
    await mounted(<TachoFilesScreen />, async () => {
      await act(async () => probe.flat?.onEndReached?.());
      lastFilesQuery(filesQuery({ page: '2' }));
      expect(rowOf('evidence-card-damaged.ddd')).toBeDefined();
      const kind = chipOf('Kind');
      await act(async () => kind?.onChoose('vu'));
      lastFilesQuery(filesQuery({ kind: 'vu' }));
      expect(chipOf('Kind')?.chosen).toBe('vu');
    });
  });

  it('keeps the list and its accumulated rows while the next page is loading', async () => {
    probe.allowed = ['tacho.read'];
    probe.poll.mockImplementation((path: string, options?: { query?: Record<string, string> }) => {
      if (path === '/v1/vehicles') return reading(UNITS);
      if (path === '/v1/tacho/files') {
        const page = Number(options?.query?.page ?? '1');
        if (page === 2) return reading(null, { loading: true, pending: true });
        return reading({
          files: [TACHO_FILES[0]],
          total: 30,
          page,
          pageSize: LIMITS.pageSize,
        });
      }
      return reading();
    });
    await mounted(<TachoFilesScreen />, async () => {
      expect(probe.flatMounts).toBe(1);
      expect(rowOf('evidence-vu-full.ddd')).toBeDefined();
      await act(async () => probe.flat?.onEndReached?.());
      lastFilesQuery(filesQuery({ page: '2' }));
      expect(probe.flatMounts).toBe(1);
      expect(rowOf('evidence-vu-full.ddd')).toBeDefined();
    });
  });

  it('shows a damaged file as recorded metadata without promising the original downloads', () => {
    probe.allowed = ['tacho.read'];
    probe.id = 'fixture-file-2';
    filesPoll();
    const file = TACHO_FILES[1] as TachoFile;
    const detail = tachoFileDetailOf(file.id)!;
    const markup = show(<TachoFileScreen />);
    expect(rowOf(detail.warnings[0]!)?.untruncated).toBe(true);
    expect(probe.poll).toHaveBeenCalledWith('/v1/tacho/files/{id}', {
      params: { id: file.id },
      resetOnKeyChange: true,
      dropOnRefusal: true,
    });
    for (const text of [
      fileTitle(file),
      bytes(file.size),
      identityText(file),
      periodText(file, 'UTC'),
      'Uploaded',
      detail.warnings[0]!,
      detail.verifier,
      'Completeness',
      'Damaged',
      COMPLETENESS_NOTE.damaged,
      'records damage and retention metadata, not that the original can still be downloaded',
      'not that the original file can still be downloaded',
      'Signature',
      'Invalid',
      SIGNATURE_NOTE.invalid,
    ])
      expect(markup).toContain(text);
    expect(markup).not.toContain('kept byte for byte');
    expect(markup).not.toContain('kept, not missing');
    expect(rowOf('Completeness')?.value).toBe(TACHO_COMPLETENESS.damaged.label);
    expect(rowOf('Signature')?.value).toBe(TACHO_SIGNATURE.invalid.label);
    expect(rowOf('Kind')?.value).toBe('Driver card');
    expect(rowOf('File name')?.value).toBe(file.fileName);
    expect(rowOf('Size')?.value).toBe(bytes(file.size));
    expect(rowOf('Received')?.value).toBe(dateTime(file.receivedAt, 'Pacific/Honolulu'));
    expect(rowOf('Downloaded')?.value).toBe('Not recorded');
    expect(rowOf('Activity period')?.value).toBe(periodText(file, 'UTC'));
    expect(rowOf('Source')?.value).toBe('Uploaded');
    expect(rowOf('SHA-256')?.subtitle).toBe(file.sha256);
    expect(rowOf('Card number')?.value).toBe('D1234567 (ESP)');
    expect(rowOf('Card type')?.value).toBe('Driver card');
    expect(rowOf('VIN')).toBeUndefined();
    expect(rowOf('Generation')).toBeUndefined();
  });

  it('shows an unmatched file waiting for an owner instead of a vehicle or driver', () => {
    probe.allowed = ['tacho.read'];
    probe.id = 'fixture-file-3';
    filesPoll();
    const file = TACHO_FILES[2] as TachoFile;
    const detail = tachoFileDetailOf(file.id)!;
    const markup = show(<TachoFileScreen />);
    expect(rowOf('Unmatched')?.subtitle).toBe('Waiting for an owner');
    expect(noteOf('Belongs to')).toBe(
      'No vehicle or driver claimed this file yet. Assign it here or in the console.',
    );
    expect(rowOf('evidence-vu-full.ddd')).toBeUndefined();
    expect(markup).not.toContain('Evidence vehicle 1');
    for (const text of [
      'Vehicle unit',
      'TachoSync',
      'Partial',
      COMPLETENESS_NOTE.partial,
      'Chain incomplete',
      SIGNATURE_NOTE.chain_incomplete,
      detail.warnings[0]!,
      'VINFIXTUREUNKNOWN',
      'UN-42 (PRT)',
      periodText(file, 'UTC'),
      bytes(file.size),
    ])
      expect(markup).toContain(text);
    expect(rowOf('VIN')?.value).toBe(file.identity.vin);
    expect(rowOf('Plate')?.value).toBe('UN-42 (PRT)');
    expect(rowOf('Completeness')?.value).toBe(TACHO_COMPLETENESS.partial.label);
    expect(rowOf('Signature')?.value).toBe(TACHO_SIGNATURE.chain_incomplete.label);
  });

  it('opens the unit of a matched VU file and a driver only with drivers.read', () => {
    probe.allowed = ['tacho.read'];
    probe.id = 'fixture-file-1';
    filesPoll();
    let markup = show(<TachoFileScreen />);
    rowOf('Evidence vehicle 1')?.onPress?.();
    expectPush('/unit/[id]', { id: 'fixture-1' });
    expect(rowOf('Generation')?.value).toBe('Generation 2 v2');
    expect(rowOf('Warnings')).toBeUndefined();
    expect(markup).toContain('Nothing to warn about');

    probe.allowed = ['tacho.read'];
    probe.id = 'fixture-file-2';
    probe.pollKey = '';
    filesPoll();
    markup = show(<TachoFileScreen />);
    expect(noteOf('Belongs to')).toBe(DRIVER_DENIED);
    expect(rowOf('Evidence driver 2')?.onPress).toBeUndefined();
    expect(rowOf('Evidence driver 2')?.chevron).toBe(false);
    expect(markup).toContain(DRIVER_DENIED);

    probe.allowed = ['tacho.read', 'drivers.read'];
    probe.pollKey = '';
    filesPoll();
    show(<TachoFileScreen />);
    expect(noteOf('Belongs to')).toBeUndefined();
    rowOf('Evidence driver 2')?.onPress?.();
    expectPush('/more/driver/[id]', { id: 'fixture-driver-2' });
  });

  it('reports a missing file with a way back instead of an empty detail', () => {
    probe.allowed = ['tacho.read'];
    probe.id = 'fixture-missing';
    filesPoll();
    const markup = show(<TachoFileScreen />);
    expect(markup).toContain('The install could not be reached. Try again.');
    expect(markup).toContain('Back');
    expect(markup).not.toContain('Completeness');
  });
});

describe('Tachograph compliance', () => {
  const compliancePoll = () =>
    probe.poll.mockImplementation(
      (
        path: string,
        options?: {
          params?: Record<string, string>;
          query?: Record<string, string>;
        },
      ) => {
        if (path !== '/v1/tacho/drivers/{id}/compliance') return reading();
        if (options?.params?.id !== TACHO_COMPLIANCE.driverId) {
          return reading(null, { error: 'Not found' });
        }
        return reading({
          ...TACHO_COMPLIANCE,
          from: options.query?.from ?? TACHO_COMPLIANCE.from,
          to: options.query?.to ?? TACHO_COMPLIANCE.to,
        });
      },
    );
  const complianceQuery = (from: string, to: string) => ({
    params: { id: TACHO_COMPLIANCE.driverId },
    query: { from, to },
    resetOnKeyChange: true,
    dropOnRefusal: true,
  });

  it('hides TachoSync without tacho.read and explains direct compliance and sync links', () => {
    probe.allowed = ['drivers.read'];
    let markup = show(<More />);
    expect(markup).not.toContain('TachoSync');
    markup = show(<TachoComplianceScreen />);
    expect(markup).toContain('This screen needs tacho.read');
    expect(markup).toContain('does not allow');
    markup = show(<TachoSyncScreen />);
    expect(markup).toContain('This screen needs tacho.read');
    expect(probe.poll).not.toHaveBeenCalled();
    expect(probe.load).not.toHaveBeenCalled();
    probe.allowed = ['tacho.read'];
    markup = show(<More />);
    expect(markup).toContain('TachoSync');
    rowOf('TachoSync')?.onPress?.();
    expect(probe.push).toHaveBeenCalledWith({ pathname: '/more/tacho-sync' });
  });

  it('shows the fixture reading with server figures, gaps never a rest, and asks each period', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-28T12:00:00.000Z'));
    probe.allowed = ['tacho.read'];
    probe.organizationTimezone = 'UTC';
    probe.id = TACHO_COMPLIANCE.driverId;
    expect(complianceWindow(DEFAULT_COMPLIANCE_PERIOD, 'UTC', '2026-12-28')).toEqual({
      from: '2026-12-01',
      to: '2026-12-28',
    });
    compliancePoll();
    await mounted(<TachoComplianceScreen />, async ({ json }) => {
      expect(probe.poll).toHaveBeenLastCalledWith(
        '/v1/tacho/drivers/{id}/compliance',
        complianceQuery('2026-12-01', '2026-12-28'),
      );
      expect(probe.segments).toHaveLength(1);
      expect(probe.segments[0]?.label).toBe('Period');
      expect(probe.segments[0]?.chosen).toBe(DEFAULT_COMPLIANCE_PERIOD);
      expect(probe.segments[0]?.choices).toEqual(COMPLIANCE_PERIODS);
      const zone = TACHO_COMPLIANCE.timeZone;
      expect(rowOf('Period')?.value).toBe(
        `${calendarDay(TACHO_COMPLIANCE.from, zone)} – ${calendarDay(TACHO_COMPLIANCE.to, zone)}`,
      );
      expect(rowOf('Card files read')?.value).toBe(String(TACHO_COMPLIANCE.files));
      expect(rowOf('Days counted in')?.value).toBe(zone);
      expect(rowOf('Basis')?.subtitle).toBe(complianceBasisText(TACHO_COMPLIANCE.files, zone));
      expect(noteOf('Reading')).toBe(INDICATIVE_NOTE);
      expect(noteOf('Days without a file')).toBe(complianceGapsText(TACHO_COMPLIANCE.gaps, zone));
      const text = json();
      for (const infringement of TACHO_COMPLIANCE.infringements) {
        const row = rowOf(RULE_LABEL[infringement.rule]);
        expect(row?.subtitle).toBe(`${measuredText(infringement)} · ${infringement.message}`);
        expect((row?.trailing as { props?: { label?: string } } | undefined)?.props?.label).toBe(
          TACHO_SEVERITY[infringement.severity].label,
        );
        expect(row?.untruncated).toBe(true);
      }
      expect(text).toContain('4 h 45 min of 4 h 30 min');
      expect(text).toContain('12 h 15 min of 9 h');
      expect(text).toContain('9 h of 11 h');
      for (const day of TACHO_COMPLIANCE.days) {
        expect(rowOf(calendarDay(day.date, zone))?.subtitle).toBe(dayTotalsText(day));
        expect(rowOf(calendarDay(day.date, zone))?.untruncated).toBe(true);
      }
      expect(rowOf(calendarDay('2026-12-10', zone))?.subtitle).toBe(
        'Driving 7 h 45 min · Work 30 min · Availability 15 min · Rest 9 h · Unknown 6 h 30 min',
      );
      for (const gap of TACHO_COMPLIANCE.gaps) {
        expect(rowOf(gapText(gap, zone))?.subtitle).toBe(gapNote(gap));
      }
      expect(rowOf(gapText(TACHO_COMPLIANCE.gaps[0]!, zone))?.subtitle).toBe(
        'No card file covers this day; it is not counted as rest.',
      );
      expect(rowOf(gapText(TACHO_COMPLIANCE.gaps[1]!, zone))?.subtitle).toBe(
        'No card file covers these days; they are not counted as rest.',
      );
      for (const gap of TACHO_COMPLIANCE.gaps) {
        expect(
          probe.rows.some(
            (row) =>
              row.title === calendarDay(gap.from, zone) && row.subtitle?.startsWith('Driving '),
          ),
        ).toBe(false);
      }
      await act(async () => probe.segments[0]?.onChoose('7'));
      expect(probe.poll).toHaveBeenLastCalledWith(
        '/v1/tacho/drivers/{id}/compliance',
        complianceQuery('2026-12-22', '2026-12-28'),
      );
      expect(rowOf('Period')?.value).toBe(
        `${calendarDay('2026-12-22', zone)} – ${calendarDay('2026-12-28', zone)}`,
      );
    });
  });

  it('recomputes the period window when the install day passes midnight while focused', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-28T23:59:00.000Z'));
    probe.allowed = ['tacho.read'];
    probe.organizationTimezone = 'UTC';
    probe.id = TACHO_COMPLIANCE.driverId;
    compliancePoll();
    await mounted(<TachoComplianceScreen />, async () => {
      expect(probe.poll).toHaveBeenLastCalledWith(
        '/v1/tacho/drivers/{id}/compliance',
        complianceQuery('2026-12-01', '2026-12-28'),
      );
      await act(async () => {
        vi.advanceTimersByTime(60_000);
      });
      expect(probe.poll).toHaveBeenLastCalledWith(
        '/v1/tacho/drivers/{id}/compliance',
        complianceQuery('2026-12-02', '2026-12-29'),
      );
    });
  });

  it('answers the compliance read from the fixture for its window and refuses unknown drivers', async () => {
    const fixture = createFixtureTransport();
    const url = new URL(
      `/v1/tacho/drivers/${TACHO_COMPLIANCE.driverId}/compliance`,
      FIXTURE_ORIGIN,
    );
    url.searchParams.set('from', TACHO_COMPLIANCE.from);
    url.searchParams.set('to', TACHO_COMPLIANCE.to);
    const reply = await fixture.fetch(url);
    expect(reply.status).toBe(200);
    expect(await reply.json()).toEqual(TACHO_COMPLIANCE);
    const windowAnswer = async (from: string, to: string) => {
      const requested = new URL(
        `/v1/tacho/drivers/${TACHO_COMPLIANCE.driverId}/compliance`,
        FIXTURE_ORIGIN,
      );
      requested.searchParams.set('from', from);
      requested.searchParams.set('to', to);
      const answer = await fixture.fetch(requested);
      expect(answer.status).toBe(200);
      return (await answer.json()) as typeof TACHO_COMPLIANCE;
    };
    expect(await windowAnswer('2026-12-22', '2026-12-28')).toMatchObject({
      driverId: TACHO_COMPLIANCE.driverId,
      from: '2026-12-22',
      to: '2026-12-28',
      files: TACHO_COMPLIANCE.files,
      days: [],
      infringements: [],
      gaps: [{ from: '2026-12-22', to: '2026-12-22' }],
    });
    const acrossMidnight = await windowAnswer('2026-12-15', '2026-12-15');
    expect(acrossMidnight.infringements.map((infringement) => infringement.rule)).toEqual([
      'daily_rest',
    ]);
    expect(acrossMidnight.days).toEqual([]);
    expect(acrossMidnight.gaps).toEqual([]);
    const missing = await fixture.fetch(
      new URL(
        '/v1/tacho/drivers/fixture-missing/compliance?from=2026-12-01&to=2026-12-28',
        FIXTURE_ORIGIN,
      ),
    );
    expect(missing.status).toBe(404);
    const invalid = await fixture.fetch(
      new URL(
        `/v1/tacho/drivers/${TACHO_COMPLIANCE.driverId}/compliance?from=2026-12-28&to=2026-12-01`,
        FIXTURE_ORIGIN,
      ),
    );
    expect(invalid.status).toBe(400);
  });
});

describe('TachoSync status', () => {
  const syncReading = (state: TachoSyncState) =>
    probe.load.mockImplementation(() => reading(state));

  it('reads every field of the linked status and offers no link, unlink or import control', async () => {
    probe.allowed = ['tacho.read'];
    const reload = vi.fn();
    probe.load.mockImplementation(() => ({ ...reading(TACHO_SYNC_LINKED), reload }));
    const company = TACHO_SYNC_LINKED.company!;
    await mounted(<TachoSyncScreen />, async ({ json }) => {
      expect(probe.load).toHaveBeenCalledWith('/v1/tacho/sync', { dropOnRefusal: true });
      expect(probe.poll).not.toHaveBeenCalled();
      expect(rowOf(linkedText(company.name))?.subtitle).toBe('Recorded company link');
      expect(noteOf('Link')).toContain('recorded stored link');
      expect(noteOf('Link')).toContain('no claim');
      expect(noteOf('Link')).toContain('enabled or healthy');
      expect(noteOf('Link')).toContain('TachoSync is enabled');
      expect(noteOf('Link')).not.toContain('imported every hour');
      expect(noteOf('Import')).toContain('recorded past progress');
      expect(noteOf('Import')).toContain('No enabled or healthy importer is claimed');
      expect(noteOf('Import')).toContain('requires TachoSync enabled');
      expect(rowOf('Last run')?.value).toBe(
        dateTime(TACHO_SYNC_LINKED.lastRunAt!, 'Pacific/Honolulu'),
      );
      expect(rowOf('Last error')?.value).toBe('None');
      expect(rowOf('Imported')?.value).toBe(importedText(TACHO_SYNC_LINKED.imported));
      expect(rowOf('Imported through')?.value).toBe(
        dateTime(TACHO_SYNC_LINKED.checkpoint!, 'Pacific/Honolulu'),
      );
      const text = json();
      for (const control of ['Link company', 'Unlink', 'Run import', 'Enter key', 'Save']) {
        expect(text).not.toContain(control);
      }
      expect(text).toContain('Check again');
      expect(probe.buttons.map((button) => button.label)).toEqual(['Check again']);
      await act(async () => probe.buttons[0]?.onPress?.());
      expect(reload).toHaveBeenCalledTimes(1);
      expect(probe.load).toHaveBeenCalledTimes(1);
      expect(probe.poll).not.toHaveBeenCalled();
    });
  });

  it('shows the last import error and a not-linked install without any control to change it', () => {
    probe.allowed = ['tacho.read'];
    syncReading(TACHO_SYNC_FAILING);
    let markup = show(<TachoSyncScreen />);
    expect(rowOf('Last error')?.subtitle).toBe(TACHO_SYNC_FAILING.lastError);
    expect(rowOf('Last error')?.value).toBeUndefined();
    expect(markup).toContain('vu files: timed out');
    probe.rows.length = 0;
    probe.groups.length = 0;
    syncReading(TACHO_SYNC_UNLINKED);
    markup = show(<TachoSyncScreen />);
    expect(markup).toContain('Not linked');
    expect(rowOf('Not linked')?.subtitle).toContain('console');
    expect(markup).toContain('Set FS_SECRET_KEY on this install to store a TachoSync key.');
    expect(rowOf('Last run')?.value).toBe('Not run yet');
    expect(rowOf('Last error')?.value).toBe('None');
    expect(rowOf('Imported')?.value).toBe(importedText(0));
    expect(rowOf('Imported through')?.value).toBe('Nothing imported yet');
    for (const control of ['Link company', 'Unlink', 'Run import', 'Enter key', 'Save']) {
      expect(markup).not.toContain(control);
    }
  });

  it('answers the sync read from the fixture journal and refuses every sync write', async () => {
    const fixture = createFixtureTransport();
    const headers = { Cookie: 'fs_session=fixture-session' };
    const reply = await fixture.fetch(`${FIXTURE_ORIGIN}/v1/tacho/sync`, { headers });
    expect(reply.status).toBe(200);
    expect(await reply.json()).toEqual(TACHO_SYNC_LINKED);
    for (const [method, path] of [
      ['POST', '/v1/tacho/sync/run'],
      ['POST', '/v1/tacho/sync/companies'],
      ['PUT', '/v1/tacho/sync'],
      ['DELETE', '/v1/tacho/sync'],
    ] as const) {
      const refused = await fixture.fetch(`${FIXTURE_ORIGIN}${path}`, { method, headers });
      expect(refused.status, `${method} ${path}`).toBe(405);
    }
    const [first, ...writes] = fixture.requests;
    expect(first).toEqual({ method: 'GET', path: '/v1/tacho/sync', query: [], status: 200 });
    expect(writes).toHaveLength(4);
    expect(writes.every((request) => request.status === 405 && request.method !== 'GET')).toBe(
      true,
    );
  });
});
