import { type ReactNode, useState } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import type { TachoFileDetail as TachoDetail, TachoFile } from '@/api/schema';
import { TACHO_FILES, tachoFileDetailOf } from '@/api/tachoFiles.fixture';
import { assignTachoFile, scanTachoFiles, type TachoListScan, uploadTachoFile } from './files';
import { PICKED_TOO_LARGE, PickedFileTooLarge, pickTachoFile } from './picker';
import { TachoFileDetail } from './TachoFileDetail';
import {
  TachoUpload,
  UPLOAD_ABSENT_CANCELLED,
  UPLOAD_ABSENT_LOST,
  UPLOAD_ARRIVED,
  UPLOAD_CHECK_FAILED,
  UPLOAD_DUPLICATE,
  UPLOAD_EMPTY,
  UPLOAD_FORBIDDEN,
  UPLOAD_READ_FAILED,
  UPLOAD_SERVER_ERROR,
  UPLOAD_SESSION_ENDED,
  UPLOAD_TOO_LARGE,
  UPLOAD_UNCONFIRMED,
} from './TachoUpload';

vi.hoisted(() => Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true }));

type RowProps = {
  title?: string;
  subtitle?: string;
  value?: string;
  onPress?: () => void;
  chevron?: boolean;
};

const ui = vi.hoisted(() => ({ rows: [] as RowProps[] }));
const lost = vi.hoisted(() => vi.fn());
const allowed = vi.hoisted(() => ['drivers.read'] as string[]);
const detailProbe = vi.hoisted(() => ({
  detail: null as TachoDetail | null,
  error: null as string | null,
  reload: (() => {}) as () => void,
}));

vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: 'https://fleet.test',
    lost,
    readerTimezone: 'UTC',
    organizationTimezone: 'UTC',
  }),
}));
vi.mock('@/api/hooks', () => ({
  usePoll: (path: string) => {
    if (path === '/v1/vehicles') {
      return {
        data: { vehicles: [{ id: 'unit-1', name: 'Van 1' }] },
        error: null,
        cause: null,
        loading: false,
        pending: false,
        reload: vi.fn(),
      };
    }
    return {
      data: detailProbe.detail,
      error: detailProbe.error,
      cause: null,
      loading: false,
      pending: false,
      reload: detailProbe.reload,
    };
  },
}));
vi.mock('@/api/access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/access')>();
  return {
    ...actual,
    useAccess: () => ({
      loading: false,
      error: null,
      answer: {
        role: 'viewer',
        actions: allowed,
        allowed,
      },
      can: (action: string) => allowed.includes(action),
      reload: vi.fn(),
    }),
  };
});
vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn() },
  useCanGoBack: () => true,
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  ScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
    visible ? <div>{children}</div> : null,
  Pressable: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  ActivityIndicator: () => <progress />,
  StyleSheet: { hairlineWidth: 0.5 },
  Platform: { OS: 'ios', select: ({ ios }: { ios: unknown }) => ios },
  useColorScheme: () => 'light',
}));
vi.mock('@/lib/feel', () => ({
  feel: { select: vi.fn(), tap: vi.fn(), done: vi.fn(), refused: vi.fn() },
}));
vi.mock('./TachoOriginal', () => ({ TachoOriginal: () => null }));
vi.mock('@/theme', () => ({
  GUTTER: 16,
  SPACE: { md: 12, xxl: 32 },
  useTheme: () => ({ c: { card: '#fff', background: '#fff' } }),
}));
vi.mock('@/ui', () => {
  const box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Page: box,
    Group: box,
    Empty: box,
    Busy: ({ label }: { label?: string }) => <span>{label}</span>,
    Button: ({ label, onPress }: { label?: string; onPress?: () => void }) => (
      <button type="button" onClick={onPress}>
        {label}
      </button>
    ),
    Refusal: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    ListRow: (props: RowProps) => {
      ui.rows.push(props);
      return (
        <button type="button" onClick={props.onPress}>
          {props.title}
          {props.value}
          {props.subtitle}
        </button>
      );
    },
  };
});
vi.mock('expo-file-system', () => ({ File: vi.fn() }));
vi.mock('./picker', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./picker')>();
  return { ...actual, pickTachoFile: vi.fn() };
});
vi.mock('./files', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./files')>();
  return {
    ...actual,
    assignTachoFile: vi.fn(),
    uploadTachoFile: vi.fn(),
    scanTachoFiles: vi.fn(),
  };
});

const file = TACHO_FILES[0] as TachoFile;
const picking = { name: file.fileName!, bytes: new Uint8Array([0x44, 0x44, 0x44, 1, 2, 3]) };
const uploaded = { ...file, size: picking.bytes.byteLength, id: 'this-attempt' };

const scanned = (files: TachoFile[], complete = true): TachoListScan => ({
  files,
  total: files.length,
  complete,
});

const scans = (...states: TachoListScan[]) => {
  let at = 0;
  vi.mocked(scanTachoFiles).mockImplementation(async () => {
    const state = states[Math.min(at, states.length - 1)]!;
    at += 1;
    return state;
  });
};

const row = (title: string) => ui.rows.find((entry) => entry.title === title);
const text = (screen: ReactTestRenderer) => JSON.stringify(screen.toJSON());

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function mount(
  props: { onReload?: () => void; onOpen?: (stored: TachoFile) => void } = {},
): Promise<ReactTestRenderer> {
  let screen: ReactTestRenderer | undefined;
  const onReload = props.onReload ?? vi.fn();
  const onOpen = props.onOpen ?? vi.fn();
  await act(async () => {
    screen = create(<TachoUpload onReload={onReload} onOpen={onOpen} />);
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

function UploadThenDetail() {
  const [opened, setOpened] = useState<string | null>(null);
  return (
    <>
      <TachoUpload onReload={() => {}} onOpen={(stored) => setOpened(stored.id)} />
      {opened ? <TachoFileDetail id={opened} /> : null}
    </>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  ui.rows.length = 0;
  allowed.splice(0, allowed.length, 'drivers.read');
  detailProbe.detail = null;
  detailProbe.error = null;
  detailProbe.reload = vi.fn();
  vi.mocked(scanTachoFiles).mockResolvedValue(scanned([]));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('tachograph file upload screen', () => {
  it('snapshots the list before sending, then opens the stored file on 201 and reloads', async () => {
    vi.mocked(pickTachoFile).mockResolvedValue(picking);
    vi.mocked(uploadTachoFile).mockResolvedValue({ status: 201, file });
    const onReload = vi.fn();
    const onOpen = vi.fn();
    const screen = await mount({ onReload, onOpen });
    await press(screen, 'Upload tachograph file');
    expect(scanTachoFiles).toHaveBeenCalledOnce();
    expect(vi.mocked(scanTachoFiles).mock.invocationCallOrder[0]!).toBeLessThan(
      vi.mocked(uploadTachoFile).mock.invocationCallOrder[0]!,
    );
    expect(uploadTachoFile).toHaveBeenCalledWith(
      'https://fleet.test',
      picking,
      expect.any(AbortSignal),
    );
    expect(onReload).toHaveBeenCalledOnce();
    expect(onOpen).toHaveBeenCalledWith(file);
    expect(text(screen)).not.toContain(UPLOAD_DUPLICATE);
    await act(async () => screen.unmount());
  });

  it('says the install already had the file on 200 without opening it', async () => {
    vi.mocked(pickTachoFile).mockResolvedValue(picking);
    vi.mocked(uploadTachoFile).mockResolvedValue({ status: 200, file });
    const onReload = vi.fn();
    const onOpen = vi.fn();
    const screen = await mount({ onReload, onOpen });
    await press(screen, 'Upload tachograph file');
    expect(text(screen)).toContain(UPLOAD_DUPLICATE);
    expect(text(screen)).toContain(file.fileName!);
    expect(onReload).toHaveBeenCalledOnce();
    expect(onOpen).not.toHaveBeenCalled();
    await act(async () => screen.unmount());
  });

  it('shows the assigned owner at once when the reload after PATCH fails', async () => {
    const unmatched = TACHO_FILES[2] as TachoFile;
    detailProbe.detail = tachoFileDetailOf(unmatched.id)!;
    detailProbe.reload = vi.fn(() => {
      detailProbe.error = 'The install could not be reached. Try again.';
    });
    allowed.push('tacho.upload');
    const assigned = { ...unmatched, vehicle: { id: 'unit-1', name: 'Van 1' } } as TachoFile;
    vi.mocked(assignTachoFile).mockResolvedValue(assigned);
    let screen: ReactTestRenderer | undefined;
    await act(async () => {
      screen = create(<TachoFileDetail id={unmatched.id} />);
    });
    await settle();
    await press(screen!, 'Assign to vehicle');
    await press(screen!, 'Van 1');
    expect(assignTachoFile).toHaveBeenCalledWith(
      'https://fleet.test',
      unmatched.id,
      { vehicleId: 'unit-1' },
      expect.any(AbortSignal),
    );
    expect(detailProbe.reload).toHaveBeenCalledOnce();
    // The reload's failure lands on the detail screen with the old unmatched answer still held.
    await act(async () => {
      screen!.update(<TachoFileDetail id={unmatched.id} />);
    });
    await settle();
    expect(text(screen!)).toContain('The install could not be reached. Try again.');
    expect(text(screen!)).toContain('Van 1');
    expect(text(screen!)).toContain('Vehicle unit');
    expect(text(screen!)).not.toContain('Assign to vehicle');
    expect(text(screen!)).not.toContain('Waiting for an owner');
    await act(async () => screen?.unmount());
  });

  it('shows a server-unreadable file as kept and damaged with its returned warnings', async () => {
    const damaged = TACHO_FILES[1] as TachoFile;
    const detail = tachoFileDetailOf(damaged.id)!;
    detailProbe.detail = detail;
    vi.mocked(pickTachoFile).mockResolvedValue({
      name: damaged.fileName!,
      bytes: new Uint8Array([1, 2, 3]),
    });
    vi.mocked(uploadTachoFile).mockResolvedValue({ status: 201, file: damaged });
    let screen: ReactTestRenderer | undefined;
    await act(async () => {
      screen = create(<UploadThenDetail />);
    });
    await settle();
    await press(screen!, 'Upload tachograph file');
    expect(text(screen!)).toContain(detail.warnings[0]!);
    expect(text(screen!)).toContain('Damaged');
    expect(text(screen!)).toContain(
      'records damage and retention metadata, not that the original can still be downloaded',
    );
    await act(async () => screen?.unmount());
  });

  it('does nothing when the file picker is dismissed', async () => {
    vi.mocked(pickTachoFile).mockResolvedValue(null);
    const screen = await mount();
    await press(screen, 'Upload tachograph file');
    expect(scanTachoFiles).not.toHaveBeenCalled();
    expect(uploadTachoFile).not.toHaveBeenCalled();
    expect(text(screen)).not.toContain(UPLOAD_EMPTY);
    await act(async () => screen.unmount());
  });

  it('shows the empty-file message without sending anything', async () => {
    vi.mocked(pickTachoFile).mockResolvedValue({ name: 'empty.ddd', bytes: new Uint8Array() });
    const screen = await mount();
    await press(screen, 'Upload tachograph file');
    expect(uploadTachoFile).not.toHaveBeenCalled();
    expect(text(screen)).toContain(UPLOAD_EMPTY);
    await act(async () => screen.unmount());
  });

  it('shows a read failure when the picked file cannot be read', async () => {
    vi.mocked(pickTachoFile).mockRejectedValue(new Error('unreadable'));
    const screen = await mount();
    await press(screen, 'Upload tachograph file');
    expect(text(screen)).toContain(UPLOAD_READ_FAILED);
    await act(async () => screen.unmount());
  });

  it('refuses an oversized pick before reading its bytes or uploading', async () => {
    vi.mocked(pickTachoFile).mockRejectedValue(new PickedFileTooLarge(20 * 1024 * 1024));
    const screen = await mount();
    await press(screen, 'Upload tachograph file');
    expect(text(screen)).toContain(PICKED_TOO_LARGE);
    expect(scanTachoFiles).not.toHaveBeenCalled();
    expect(uploadTachoFile).not.toHaveBeenCalled();
    await act(async () => screen.unmount());
  });

  it('starts nothing when the screen unmounts while the picker is open', async () => {
    let resolvePick!: (value: { name: string; bytes: Uint8Array }) => void;
    vi.mocked(pickTachoFile).mockReturnValue(
      new Promise((resolve) => {
        resolvePick = resolve;
      }),
    );
    const screen = await mount();
    await press(screen, 'Upload tachograph file');
    await act(async () => screen.unmount());
    await act(async () => {
      resolvePick(picking);
    });
    await settle();
    expect(scanTachoFiles).not.toHaveBeenCalled();
    expect(uploadTachoFile).not.toHaveBeenCalled();
  });

  it.each([
    { status: 413, message: 'too large', shown: UPLOAD_TOO_LARGE },
    { status: 403, message: 'forbidden', shown: UPLOAD_FORBIDDEN },
    { status: 500, message: 'boom', shown: UPLOAD_SERVER_ERROR },
  ])('shows its own text for $status', async ({ status, message, shown }) => {
    vi.mocked(pickTachoFile).mockResolvedValue(picking);
    vi.mocked(uploadTachoFile).mockRejectedValue(new ApiError(status, message));
    const onReload = vi.fn();
    const screen = await mount({ onReload });
    await press(screen, 'Upload tachograph file');
    expect(text(screen)).toContain(shown);
    expect(onReload).not.toHaveBeenCalled();
    await act(async () => screen.unmount());
  });

  it('ends the session on 401 and shows the session-ended upload text', async () => {
    vi.mocked(pickTachoFile).mockResolvedValue(picking);
    vi.mocked(uploadTachoFile).mockRejectedValue(new ApiError(401, 'not signed in'));
    const screen = await mount();
    await press(screen, 'Upload tachograph file');
    expect(lost).toHaveBeenCalledOnce();
    expect(text(screen)).toContain(UPLOAD_SESSION_ENDED);
    await act(async () => screen.unmount());
  });

  it('on cancellation claims neither result until the re-read list shows the file arrived', async () => {
    let rejectUpload!: (reason: unknown) => void;
    vi.mocked(pickTachoFile).mockResolvedValue(picking);
    vi.mocked(uploadTachoFile).mockImplementation(
      (_base, _input, signal) =>
        new Promise((_, reject) => {
          rejectUpload = reject;
          signal?.addEventListener('abort', () => reject(new ApiError(0, '', true)));
        }),
    );
    let releaseList!: (value: TachoListScan) => void;
    vi.mocked(scanTachoFiles)
      .mockResolvedValueOnce(scanned([]))
      .mockReturnValueOnce(
        new Promise<TachoListScan>((resolve) => {
          releaseList = resolve;
        }),
      );
    const onReload = vi.fn();
    const screen = await mount({ onReload });
    await press(screen, 'Upload tachograph file');
    expect(text(screen)).toContain('Uploading tachograph file…');
    await press(screen, 'Cancel upload');
    // While the list re-read is pending, neither "arrived" nor "did not arrive" is claimed.
    expect(text(screen)).toContain('Re-reading the file list');
    expect(text(screen)).not.toContain(UPLOAD_ARRIVED);
    expect(text(screen)).not.toContain(UPLOAD_ABSENT_CANCELLED);
    expect(text(screen)).not.toContain(UPLOAD_DUPLICATE);
    expect(rejectUpload).toBeTypeOf('function');
    await act(async () => {
      releaseList(scanned([uploaded]));
    });
    await settle();
    expect(text(screen)).toContain(UPLOAD_ARRIVED);
    expect(onReload).toHaveBeenCalledOnce();
    await act(async () => screen.unmount());
  });

  it('on cancellation says the file did not arrive when the re-read list omits it', async () => {
    vi.mocked(pickTachoFile).mockResolvedValue(picking);
    vi.mocked(uploadTachoFile).mockImplementation(
      (_base, _input, signal) =>
        new Promise((_, reject) => {
          signal?.addEventListener('abort', () => reject(new ApiError(0, '', true)));
        }),
    );
    scans(scanned([]), scanned([]));
    const screen = await mount();
    await press(screen, 'Upload tachograph file');
    await press(screen, 'Cancel upload');
    expect(text(screen)).toContain(UPLOAD_ABSENT_CANCELLED);
    await act(async () => screen.unmount());
  });

  it('re-reads the list after a lost answer and shows the file arrived', async () => {
    vi.mocked(pickTachoFile).mockResolvedValue(picking);
    vi.mocked(uploadTachoFile).mockRejectedValue(new ApiError(0, 'Cannot reach the install.'));
    scans(scanned([]), scanned([uploaded]));
    const screen = await mount();
    await press(screen, 'Upload tachograph file');
    expect(text(screen)).toContain(UPLOAD_ARRIVED);
    expect(text(screen)).not.toContain(UPLOAD_DUPLICATE);
    await act(async () => screen.unmount());
  });

  it('does not credit an older same-name/same-size file when the upload fails', async () => {
    const older = { ...uploaded, id: 'older-copy', sha256: 'older-content' };
    vi.mocked(pickTachoFile).mockResolvedValue(picking);
    vi.mocked(uploadTachoFile).mockRejectedValue(new ApiError(0, 'Cannot reach the install.'));
    scans(scanned([older]), scanned([older]));
    const onReload = vi.fn();
    const onOpen = vi.fn();
    const screen = await mount({ onReload, onOpen });
    await press(screen, 'Upload tachograph file');
    expect(text(screen)).toContain(UPLOAD_ABSENT_LOST);
    expect(text(screen)).not.toContain(UPLOAD_ARRIVED);
    expect(text(screen)).not.toContain(UPLOAD_DUPLICATE);
    expect(onOpen).not.toHaveBeenCalled();
    expect(onReload).toHaveBeenCalledOnce();
    await act(async () => screen.unmount());
  });

  it('finds an arrival beyond the first page among more than a hundred retained rows', async () => {
    const base = TACHO_FILES[0] as TachoFile;
    const older = Array.from({ length: 119 }, (_, index) => ({
      ...base,
      id: `older-${index}`,
      fileName: `older-${index}.ddd`,
      size: 2000 + index,
    }));
    const arrived = { ...uploaded, id: 'this-attempt' };
    vi.mocked(pickTachoFile).mockResolvedValue(picking);
    vi.mocked(uploadTachoFile).mockRejectedValue(new ApiError(0, 'Cannot reach the install.'));
    scans(scanned(older), scanned([...older, arrived]));
    const screen = await mount();
    await press(screen, 'Upload tachograph file');
    expect(text(screen)).toContain(UPLOAD_ARRIVED);
    expect(text(screen)).not.toContain(UPLOAD_ABSENT_LOST);
    await act(async () => screen.unmount());
  });

  it('stays undecided rather than claiming either side when the list scan hit its cap', async () => {
    const older = { ...uploaded, id: 'older-copy', sha256: 'older-content' };
    vi.mocked(pickTachoFile).mockResolvedValue(picking);
    vi.mocked(uploadTachoFile).mockRejectedValue(new ApiError(0, 'Cannot reach the install.'));
    scans(scanned([older], false), scanned([older, uploaded]));
    const onOpen = vi.fn();
    const screen = await mount({ onOpen });
    await press(screen, 'Upload tachograph file');
    expect(text(screen)).toContain(UPLOAD_UNCONFIRMED);
    expect(text(screen)).not.toContain(UPLOAD_ARRIVED);
    expect(text(screen)).not.toContain(UPLOAD_ABSENT_LOST);
    expect(onOpen).not.toHaveBeenCalled();
    await act(async () => screen.unmount());
  });

  it('says a lost answer left the file absent, and a failed re-read asks for a reload', async () => {
    vi.mocked(pickTachoFile).mockResolvedValue(picking);
    vi.mocked(uploadTachoFile).mockRejectedValue(new ApiError(0, 'Cannot reach the install.'));
    vi.mocked(scanTachoFiles)
      .mockResolvedValueOnce(scanned([]))
      .mockRejectedValueOnce(new ApiError(0, 'Cannot reach the install.'));
    const onReload = vi.fn();
    const screen = await mount({ onReload });
    await press(screen, 'Upload tachograph file');
    expect(text(screen)).toContain(UPLOAD_CHECK_FAILED);
    expect(onReload).toHaveBeenCalledOnce();
    await act(async () => screen.unmount());
  });
});
