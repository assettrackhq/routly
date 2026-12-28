import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import type { TachoFile } from '@/api/schema';
import { TACHO_FILES } from '@/api/tachoFiles.fixture';
import { ORIGINAL_GONE } from './original';
import { TachoOriginal } from './TachoOriginal';

vi.hoisted(() => Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }));

type RowProps = { title?: string; subtitle?: string; onPress?: () => void };
const rows = vi.hoisted(() => [] as RowProps[]);
const file = TACHO_FILES[0] as TachoFile;

vi.mock('@/media/handoff', () => ({
  HandoffError: class HandoffError extends Error {},
  createHandoffFile: () => ({
    uri: 'file:///cache/routly-shared/routly-1.ddd',
    bytes: [],
    deleted: false,
    size: 0,
    write: () => {},
    digest: async () => file.sha256,
  }),
  handoffFile: vi.fn(),
  removeHandoffFile: vi.fn(),
}));
vi.mock('@/api/download', () => ({
  download: async () => {
    throw new ApiError(410, 'the original is no longer on disk');
  },
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({ base: 'https://fleet.test', lost: vi.fn() }),
}));
vi.mock('@/lib/feel', () => ({
  feel: { select: vi.fn(), tap: vi.fn(), done: vi.fn(), refused: vi.fn() },
}));
vi.mock('@/theme', () => ({ GUTTER: 16 }));
vi.mock('@/ui', () => {
  const box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Group: box,
    Refusal: box,
    Txt: box,
    ListRow: (props: RowProps) => {
      rows.push(props);
      return (
        <button type="button" onClick={props.onPress}>
          {props.title}
          {props.subtitle}
        </button>
      );
    },
  };
});

const row = (title: string) => rows.find((entry) => entry.title === title);
const text = (screen: ReactTestRenderer) => JSON.stringify(screen.toJSON());

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  rows.length = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('tachograph original file', () => {
  it('says the original is gone after 410 and offers no retry', async () => {
    let screen: ReactTestRenderer | undefined;
    await act(async () => {
      screen = create(<TachoOriginal file={file} />);
    });
    await settle();
    const start = row('Download original');
    expect(start?.onPress).toBeTypeOf('function');
    rows.length = 0;
    await act(async () => start?.onPress?.());
    await settle();
    const gone = row('Original no longer on the server');
    expect(gone?.subtitle).toBe(ORIGINAL_GONE);
    expect(gone?.onPress).toBeUndefined();
    expect(text(screen!)).toContain(ORIGINAL_GONE);
    expect(row('Download original')).toBeUndefined();
    expect(row('Download original again')).toBeUndefined();
    await act(async () => screen?.unmount());
  });
});
