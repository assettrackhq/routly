import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TachoFile, TachoFileList } from '@/api/schema';
import { TACHO_FILES } from '@/api/tachoFiles.fixture';
import { fixtureUnit } from '@/api/unit.fixture';
import { scanTachoFiles, uploadTachoFile } from './files';
import { pickTachoFile } from './picker';
import { TachoFilesList } from './TachoFilesList';
import { UPLOAD_DUPLICATE } from './TachoUpload';

vi.hoisted(() => Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true }));

type RowProps = { title?: string; subtitle?: string; onPress?: () => void };
const probe = vi.hoisted(() => ({
  rows: [] as RowProps[],
  flat: null as { onEndReached?: () => void } | null,
  push: vi.fn(),
  poll: vi.fn(),
  allowed: [] as string[],
}));
const pollAnswers = vi.hoisted(() => new Map<string, unknown>());

vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  router: { push: probe.push, replace: vi.fn(), back: vi.fn() },
  useCanGoBack: () => true,
}));
vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  FlatList: (props: {
    data?: unknown[];
    renderItem?: (input: { item: unknown; index: number }) => ReactNode;
    ListHeaderComponent?: ReactNode;
    ListEmptyComponent?: ReactNode;
    ListFooterComponent?: ReactNode;
    onEndReached?: () => void;
  }) => {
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
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: 'https://fleet.test',
    lost: vi.fn(),
    organizationTimezone: 'UTC',
  }),
}));
vi.mock('@/api/access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/access')>();
  return {
    ...actual,
    useAccess: () => ({
      loading: false,
      error: null,
      answer: { role: 'viewer', actions: [], allowed: probe.allowed },
      can: (action: string) => probe.allowed.includes(action),
      reload: vi.fn(),
    }),
  };
});
vi.mock('@/api/hooks', () => ({
  usePoll: (path: string, options?: { query?: Record<string, string | undefined> }) => {
    if (path === '/v1/vehicles') {
      return {
        data: { vehicles: [fixtureUnit(1)] },
        error: null,
        cause: null,
        loading: false,
        pending: false,
        reload: vi.fn(),
      };
    }
    probe.poll(path, options);
    const key = `${path}?${JSON.stringify(options?.query ?? {})}`;
    let answer = pollAnswers.get(key) as
      | {
          data: TachoFileList;
          error: null;
          cause: null;
          loading: boolean;
          pending: boolean;
          reload: () => void;
        }
      | undefined;
    if (answer === undefined) {
      const page = Number(options?.query?.page ?? '1');
      answer = {
        data: {
          files: [page === 2 ? (TACHO_FILES[1] as TachoFile) : (TACHO_FILES[0] as TachoFile)],
          total: 30,
          page,
          pageSize: 25,
        } satisfies TachoFileList,
        error: null,
        cause: null,
        loading: false,
        pending: false,
        reload: vi.fn(),
      };
      pollAnswers.set(key, answer);
    }
    return answer;
  },
}));
vi.mock('@/lib/feel', () => ({
  feel: { select: vi.fn(), tap: vi.fn(), done: vi.fn(), refused: vi.fn() },
}));
vi.mock('@/theme', () => ({
  GUTTER: 16,
  SPACE: { md: 12, xxl: 32 },
  useTheme: () => ({ c: { card: '#fff', background: '#fff' } }),
}));
vi.mock('@/ui', () => {
  const box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Busy: ({ label }: { label?: string }) => <span>{label}</span>,
    Chips: () => null,
    Empty: box,
    Group: box,
    ListRow: (props: RowProps) => {
      probe.rows.push(props);
      return (
        <button type="button" onClick={props.onPress}>
          {props.title}
          {props.subtitle}
        </button>
      );
    },
    Pill: () => null,
    Refusal: box,
    RowDivider: () => null,
    ask: vi.fn(),
  };
});
vi.mock('./DriverPicker', () => ({ DriverPicker: () => null }));
vi.mock('expo-file-system', () => ({ File: vi.fn() }));
vi.mock('./picker', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./picker')>();
  return { ...actual, pickTachoFile: vi.fn() };
});
vi.mock('./files', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./files')>();
  return { ...actual, uploadTachoFile: vi.fn(), scanTachoFiles: vi.fn() };
});

const file = TACHO_FILES[0] as TachoFile;
const picking = { name: 'picked-vu.ddd', bytes: new Uint8Array([0x44, 0x44, 0x44, 1, 2, 3]) };
const stored = { ...file, id: 'stored-now', fileName: picking.name, size: 3 };

const row = (title: string) => probe.rows.findLast((entry) => entry.title === title);
const text = (screen: ReactTestRenderer) => JSON.stringify(screen.toJSON());

async function settle(): Promise<void> {
  await act(async () => {
    for (let step = 0; step < 6; step += 1) await Promise.resolve();
  });
}

async function mount(): Promise<ReactTestRenderer> {
  let screen: ReactTestRenderer | undefined;
  await act(async () => {
    screen = create(<TachoFilesList />);
  });
  await settle();
  return screen!;
}

async function press(_screen: ReactTestRenderer, title: string): Promise<void> {
  const found = row(title);
  expect(found?.onPress, title).toBeTypeOf('function');
  await act(async () => {
    found?.onPress?.();
  });
  await settle();
}

beforeEach(() => {
  vi.clearAllMocks();
  probe.rows.length = 0;
  probe.flat = null;
  probe.allowed = ['tacho.read', 'tacho.upload'];
  pollAnswers.clear();
  vi.mocked(scanTachoFiles).mockResolvedValue({ files: [], total: 0, complete: true });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('tachograph files screen upload', () => {
  it('opens the stored detail after a 201 upload', async () => {
    vi.mocked(pickTachoFile).mockResolvedValue(picking);
    vi.mocked(uploadTachoFile).mockResolvedValue({ status: 201, file: stored });
    const screen = await mount();
    await press(screen, 'Upload tachograph file');
    expect(probe.push).toHaveBeenCalledWith({
      pathname: '/more/tacho-file/[id]',
      params: { id: stored.id },
    });
    await act(async () => screen.unmount());
  });

  it('restarts pagination from page one when a duplicate reloads the list from page two', async () => {
    vi.mocked(pickTachoFile).mockResolvedValue(picking);
    vi.mocked(uploadTachoFile).mockResolvedValue({ status: 200, file: stored });
    const screen = await mount();
    await act(async () => probe.flat?.onEndReached?.());
    await settle();
    const pageTwo = probe.poll.mock.calls
      .filter(([path]) => path === '/v1/tacho/files')
      .map(([, options]) => options?.query?.page);
    expect(pageTwo).toContain('2');
    probe.poll.mockClear();
    await press(screen, 'Upload tachograph file');
    expect(probe.poll).toHaveBeenLastCalledWith(
      '/v1/tacho/files',
      expect.objectContaining({ query: expect.objectContaining({ page: '1' }) }),
    );
    expect(text(screen)).toContain(UPLOAD_DUPLICATE);
    expect(probe.push).not.toHaveBeenCalled();
    await act(async () => screen.unmount());
  });
});
