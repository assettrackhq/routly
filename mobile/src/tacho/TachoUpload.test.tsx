import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import type { TachoFile, TachoFileList } from '@/api/schema';
import { TACHO_FILES } from '@/api/tachoFiles.fixture';
import { LIMITS } from '@/config/limits';
import { listTachoFiles, uploadTachoFile } from './files';
import { pickTachoFile } from './picker';
import {
  TachoUpload,
  UPLOAD_ABSENT_CANCELLED,
  UPLOAD_ARRIVED,
  UPLOAD_CHECK_FAILED,
  UPLOAD_DUPLICATE,
  UPLOAD_EMPTY,
  UPLOAD_FORBIDDEN,
  UPLOAD_READ_FAILED,
  UPLOAD_SERVER_ERROR,
  UPLOAD_SESSION_ENDED,
  UPLOAD_TOO_LARGE,
} from './TachoUpload';

vi.hoisted(() => Object.assign(globalThis, { __DEV__: true }));

type RowProps = {
  title?: string;
  subtitle?: string;
  value?: string;
  onPress?: () => void;
  chevron?: boolean;
};

const ui = vi.hoisted(() => ({ rows: [] as RowProps[], texts: [] as string[] }));
const lost = vi.hoisted(() => vi.fn());

vi.mock('@/api/session', () => ({
  useSession: () => ({ base: 'https://fleet.test', lost }),
}));
vi.mock('@/ui', () => {
  const box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Group: box,
    Busy: ({ label }: { label?: string }) => <span>{label}</span>,
    Refusal: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    ListRow: (props: RowProps) => {
      ui.rows.push(props);
      return (
        <button type="button" onClick={props.onPress}>
          {props.title}
          {props.subtitle}
        </button>
      );
    },
  };
});
vi.mock('./picker', () => ({ pickTachoFile: vi.fn() }));
vi.mock('./files', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./files')>();
  return { ...actual, uploadTachoFile: vi.fn(), listTachoFiles: vi.fn() };
});

const file = TACHO_FILES[0] as TachoFile;
const picking = { name: file.fileName!, bytes: new Uint8Array([0x44, 0x44, 0x44, 1, 2, 3]) };
const uploaded = { ...file, size: picking.bytes.byteLength };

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

beforeEach(() => {
  vi.clearAllMocks();
  ui.rows.length = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('tachograph file upload screen', () => {
  it('opens the stored file on 201 and reloads the list', async () => {
    vi.mocked(pickTachoFile).mockResolvedValue(picking);
    vi.mocked(uploadTachoFile).mockResolvedValue({ status: 201, file });
    const onReload = vi.fn();
    const onOpen = vi.fn();
    const screen = await mount({ onReload, onOpen });
    await press(screen, 'Upload tachograph file');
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

  it('shows a server-unreadable file as kept and damaged and opens it', async () => {
    const damaged = TACHO_FILES[1] as TachoFile;
    vi.mocked(pickTachoFile).mockResolvedValue({
      name: damaged.fileName!,
      bytes: new Uint8Array([1, 2, 3]),
    });
    vi.mocked(uploadTachoFile).mockResolvedValue({ status: 201, file: damaged });
    const onOpen = vi.fn();
    const screen = await mount({ onOpen });
    await press(screen, 'Upload tachograph file');
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ completeness: 'damaged' }));
    await act(async () => screen.unmount());
  });

  it('does nothing when the file picker is dismissed', async () => {
    vi.mocked(pickTachoFile).mockResolvedValue(null);
    const screen = await mount();
    await press(screen, 'Upload tachograph file');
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
    let releaseList!: (value: TachoFileList) => void;
    vi.mocked(listTachoFiles).mockReturnValue(
      new Promise<TachoFileList>((resolve) => {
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
      releaseList({
        files: [uploaded],
        total: 1,
        page: 1,
        pageSize: LIMITS.pageSize,
      });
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
    vi.mocked(listTachoFiles).mockResolvedValue({
      files: [],
      total: 0,
      page: 1,
      pageSize: LIMITS.pageSize,
    });
    const screen = await mount();
    await press(screen, 'Upload tachograph file');
    await press(screen, 'Cancel upload');
    expect(text(screen)).toContain(UPLOAD_ABSENT_CANCELLED);
    await act(async () => screen.unmount());
  });

  it('re-reads the list after a lost answer and shows the file arrived', async () => {
    vi.mocked(pickTachoFile).mockResolvedValue(picking);
    vi.mocked(uploadTachoFile).mockRejectedValue(new ApiError(0, 'Cannot reach the install.'));
    vi.mocked(listTachoFiles).mockResolvedValue({
      files: [uploaded],
      total: 1,
      page: 1,
      pageSize: LIMITS.pageSize,
    });
    const screen = await mount();
    await press(screen, 'Upload tachograph file');
    expect(text(screen)).toContain(UPLOAD_ARRIVED);
    expect(text(screen)).not.toContain(UPLOAD_DUPLICATE);
    await act(async () => screen.unmount());
  });

  it('says a lost answer left the file absent, and a failed re-read asks for a reload', async () => {
    vi.mocked(pickTachoFile).mockResolvedValue(picking);
    vi.mocked(uploadTachoFile).mockRejectedValue(new ApiError(0, 'Cannot reach the install.'));
    vi.mocked(listTachoFiles).mockRejectedValue(new ApiError(0, 'Cannot reach the install.'));
    const onReload = vi.fn();
    const screen = await mount({ onReload });
    await press(screen, 'Upload tachograph file');
    expect(text(screen)).toContain(UPLOAD_CHECK_FAILED);
    expect(onReload).toHaveBeenCalledOnce();
    await act(async () => screen.unmount());
  });
});
