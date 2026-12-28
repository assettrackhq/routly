import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIMITS } from '@/config/limits';
import { PICKED_TOO_LARGE, PickedFileTooLarge, pickTachoFile } from './picker';

const pickFileAsync = vi.hoisted(() => vi.fn());
vi.mock('expo-file-system', () => ({ File: { pickFileAsync } }));

const picked = (name: string, size: number, bytes = new Uint8Array([1, 2, 3])) => {
  const read = vi.fn(async () => bytes);
  pickFileAsync.mockResolvedValue({
    canceled: false,
    result: { name, size, bytes: read },
  });
  return read;
};

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('tachograph file picker', () => {
  it('returns null when the system picker is cancelled', async () => {
    pickFileAsync.mockResolvedValue({ canceled: true, result: null });
    await expect(pickTachoFile()).resolves.toBeNull();
  });

  it('reads the picked bytes and returns the name', async () => {
    const read = picked('vu.ddd', 3);
    await expect(pickTachoFile()).resolves.toEqual({
      name: 'vu.ddd',
      bytes: new Uint8Array([1, 2, 3]),
    });
    expect(read).toHaveBeenCalledOnce();
  });

  it('keeps an empty picked file for the empty-file message', async () => {
    picked('empty.ddd', 0, new Uint8Array());
    await expect(pickTachoFile()).resolves.toEqual({
      name: 'empty.ddd',
      bytes: new Uint8Array(),
    });
  });

  it('refuses a file over the limit before reading its bytes', async () => {
    const read = picked('huge.ddd', LIMITS.tachoUploadBytes + 1);
    const reason = await pickTachoFile().catch((failure: unknown) => failure);
    expect(reason).toBeInstanceOf(PickedFileTooLarge);
    expect(reason).toMatchObject({ message: PICKED_TOO_LARGE });
    expect(read).not.toHaveBeenCalled();
  });

  it('allows a file exactly at the limit', async () => {
    const read = picked('limit.ddd', LIMITS.tachoUploadBytes);
    await expect(pickTachoFile()).resolves.toMatchObject({ name: 'limit.ddd' });
    expect(read).toHaveBeenCalledOnce();
  });
});
