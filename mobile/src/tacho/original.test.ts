import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import type { TachoFile } from '@/api/schema';
import { TACHO_FILES } from '@/api/tachoFiles.fixture';
import { ORIGINAL_GONE, originalFailure, prepareOriginal } from './original';

interface FakeFile {
  uri: string;
  bytes: number[];
  deleted: boolean;
  size: number;
  write: (chunk: Uint8Array, options?: { append?: boolean }) => void;
  digest: (algorithm: string) => Promise<string>;
}

const state = vi.hoisted(() => ({
  files: [] as FakeFile[],
  handoffs: [] as unknown[][],
  removed: [] as string[],
  download: [] as Array<{ path: string; params: unknown }>,
  chunks: [] as Uint8Array[],
  received: null as number | null,
  digest: '',
  fail: null as unknown,
  controller: null as AbortController | null,
  abortAfterChunks: false,
}));

vi.mock('@/media/handoff', () => {
  class HandoffError extends Error {
    name = 'HandoffError';
  }
  return {
    HandoffError,
    createHandoffFile: () => {
      const file: FakeFile = {
        uri: `file:///cache/routly-shared/routly-${state.files.length + 1}.ddd`,
        bytes: [],
        deleted: false,
        get size() {
          return file.bytes.length;
        },
        write(chunk) {
          file.bytes.push(...chunk);
        },
        digest: async () => state.digest,
      };
      state.files.push(file);
      return file;
    },
    handoffFile: async (...args: unknown[]) => {
      state.handoffs.push(args);
    },
    removeHandoffFile: (file: FakeFile) => {
      file.deleted = true;
      state.removed.push(file.uri);
    },
  };
});

vi.mock('@/api/download', () => ({
  download: async (
    _base: string,
    path: string,
    options: {
      params: { id: string };
      write: (chunk: Uint8Array) => void | Promise<void>;
      progress?: (received: number, total: number | null) => void;
    },
  ) => {
    state.download.push({ path, params: options.params });
    if (state.fail) throw state.fail;
    let received = 0;
    for (const chunk of state.chunks) {
      await options.write(chunk);
      received += chunk.byteLength;
      options.progress?.(received, null);
    }
    if (state.abortAfterChunks) state.controller?.abort();
    return { received: state.received ?? received, total: null };
  },
}));

const content = new Uint8Array([0x44, 0x44, 0x44, 0x01, 0x02, 0x03]);
const sha256 = createHash('sha256').update(content).digest('hex');
const file: TachoFile = {
  ...(TACHO_FILES[0] as TachoFile),
  fileName: 'vu-gen1.ddd',
  size: content.byteLength,
  sha256,
};

beforeEach(() => {
  vi.clearAllMocks();
  state.files.length = 0;
  state.handoffs.length = 0;
  state.removed.length = 0;
  state.download.length = 0;
  state.chunks = [content];
  state.received = null;
  state.digest = sha256;
  state.fail = null;
  state.controller = null;
  state.abortAfterChunks = false;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('tachograph original download', () => {
  it('downloads the whole original, matches the recorded sha256, then opens the system sheet', async () => {
    const result = await prepareOriginal('https://fleet.test', file);
    expect(result).toBe(content.byteLength);
    expect(state.download).toEqual([
      { path: '/v1/tacho/files/{id}/original', params: { id: file.id } },
    ]);
    expect(state.files[0]?.bytes).toEqual([...content]);
    expect(state.handoffs).toHaveLength(1);
    expect(state.handoffs[0]?.[0]).toBe(state.files[0]);
    expect(state.handoffs[0]?.[1]).toBe('application/octet-stream');
    expect(state.handoffs[0]?.[2]).toBeUndefined();
    expect(state.removed).toEqual([]);
  });

  it('refuses to hand off a file whose downloaded bytes do not match the recorded sha256', async () => {
    state.digest = createHash('sha256')
      .update(new Uint8Array([9, 9, 9]))
      .digest('hex');
    const reason = await prepareOriginal('https://fleet.test', file).catch(
      (failure: unknown) => failure,
    );
    expect(reason).toBeInstanceOf(Error);
    expect((reason as Error).message).toContain('does not match the checksum');
    expect(state.handoffs).toEqual([]);
    expect(state.removed).toEqual([state.files[0]?.uri]);
    expect(state.files[0]?.deleted).toBe(true);
  });

  it('removes the temporary copy when the whole original did not arrive', async () => {
    state.received = content.byteLength - 1;
    const reason = await prepareOriginal('https://fleet.test', file).catch(
      (failure: unknown) => failure,
    );
    expect((reason as Error).message).toContain('The whole original did not arrive');
    expect(state.handoffs).toEqual([]);
    expect(state.files[0]?.deleted).toBe(true);
  });

  it('removes the temporary copy and claims nothing when cancelled', async () => {
    const controller = new AbortController();
    state.controller = controller;
    state.abortAfterChunks = true;
    const reason = await prepareOriginal('https://fleet.test', file, controller.signal).catch(
      (failure: unknown) => failure,
    );
    expect(reason).toMatchObject({ cancelled: true });
    expect(state.handoffs).toEqual([]);
    expect(state.files[0]?.deleted).toBe(true);
  });

  it('turns a missing original (410) into a final message without any retry wording', () => {
    expect(originalFailure(new ApiError(410, 'gone'))).toBe(ORIGINAL_GONE);
    expect(ORIGINAL_GONE).toContain('no longer on the server’s disk');
    expect(ORIGINAL_GONE).not.toContain('Try again');
  });

  it('keeps file name, contents and card number out of console output', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {}),
    );
    await prepareOriginal('https://fleet.test', file);
    const logged = JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
    expect(logged).not.toContain('DDD');
    expect(logged).not.toContain('vu-gen1.ddd');
    expect(logged).not.toContain(sha256);
  });
});
