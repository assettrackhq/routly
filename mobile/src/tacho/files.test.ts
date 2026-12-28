import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, cancelRequests, holdCookie } from '@/api/client';
import type { TachoFile, TachoFileList } from '@/api/schema';
import { TACHO_FILES } from '@/api/tachoFiles.fixture';
import { LIMITS } from '@/config/limits';
import { arrivedIn, assignTachoFile, listTachoFiles, uploadTachoFile } from './files';

const BASE = 'https://fleet.example.com';
const fetched = vi.fn<typeof fetch>();
const file = TACHO_FILES[0] as TachoFile;
const list: TachoFileList = {
  files: [TACHO_FILES[0] as TachoFile, TACHO_FILES[2] as TachoFile],
  total: 2,
  page: 1,
  pageSize: LIMITS.pageSize,
};

beforeEach(() => {
  fetched.mockReset();
  vi.stubGlobal('fetch', fetched);
  holdCookie('fs_session=not-for-a-file');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  holdCookie(null);
  cancelRequests();
});

describe('tachograph file upload transport', () => {
  it('posts the picked bytes unchanged as octet-stream and returns the 201 stored file', async () => {
    const bytes = new Uint8Array([0x00, 0x01, 0xfe, 0x10, 0x20]);
    fetched.mockResolvedValue(Response.json(file, { status: 201 }));
    await expect(uploadTachoFile(BASE, { name: 'vu-gen1.ddd', bytes })).resolves.toEqual({
      status: 201,
      file,
    });
    expect(fetched).toHaveBeenCalledOnce();
    const [url, init] = fetched.mock.calls[0] ?? [];
    expect(String(url)).toBe(`${BASE}/v1/tacho/files?name=vu-gen1.ddd`);
    expect(init?.method).toBe('POST');
    expect(init?.headers).toMatchObject({
      'Content-Type': 'application/octet-stream',
      Cookie: 'fs_session=not-for-a-file',
    });
    expect(init?.body).toBe(bytes);
  });

  it('reports a 200 duplicate separately from a 201 new file', async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    fetched.mockResolvedValue(Response.json(file, { status: 200 }));
    await expect(uploadTachoFile(BASE, { name: 'vu-gen1.ddd', bytes })).resolves.toEqual({
      status: 200,
      file,
    });
  });

  it.each([
    { status: 400, error: 'file is empty', expected: 'File is empty' },
    { status: 413, error: 'file too large', expected: 'File too large' },
    {
      status: 403,
      error: 'your role does not allow tacho.upload',
      expected: 'Your role does not allow tacho.upload',
    },
    { status: 500, error: 'reader failed', expected: 'Reader failed' },
  ])('surfaces $status as a refusal without retrying', async ({ status, error, expected }) => {
    fetched.mockResolvedValue(Response.json({ error }, { status }));
    const reason = await uploadTachoFile(BASE, {
      name: 'vu-gen1.ddd',
      bytes: new Uint8Array([1]),
    }).catch((failure: unknown) => failure);
    expect(reason).toBeInstanceOf(ApiError);
    expect(reason).toMatchObject({ status, message: expected });
    expect(fetched).toHaveBeenCalledOnce();
  });

  it('rejects as cancelled without retrying when the owner cancelled before sending', async () => {
    const owner = new AbortController();
    owner.abort();
    fetched.mockResolvedValue(Response.json(file, { status: 201 }));
    await expect(
      uploadTachoFile(BASE, { name: 'vu-gen1.ddd', bytes: new Uint8Array([1]) }, owner.signal),
    ).rejects.toMatchObject({ cancelled: true });
    expect(fetched).toHaveBeenCalledOnce();
  });

  it('keeps file name, contents and card number out of console output', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {}),
    );
    const bytes = new Uint8Array([0x44, 0x44, 0x44, 0x31, 0x32, 0x33]);
    fetched.mockResolvedValue(Response.json(file, { status: 201 }));
    await uploadTachoFile(BASE, { name: 'evidence-card-damaged.ddd', bytes });
    const logged = JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
    expect(logged).not.toContain('DDD123');
    expect(logged).not.toContain('evidence-card-damaged.ddd');
    expect(logged).not.toContain('D1234567');
  });
});

describe('tachograph assignment and list reads', () => {
  it('patches a vehicle or driver assignment with the exact body', async () => {
    const assigned = { ...file, vehicle: { id: 'unit-1', name: 'Van 1' } };
    fetched.mockResolvedValue(Response.json(assigned));
    await expect(assignTachoFile(BASE, file.id, { vehicleId: 'unit-1' })).resolves.toEqual(
      assigned,
    );
    const [url, init] = fetched.mock.calls[0] ?? [];
    expect(String(url)).toBe(`${BASE}/v1/tacho/files/${file.id}`);
    expect(init?.method).toBe('PATCH');
    expect(init?.headers).toMatchObject({ 'Content-Type': 'application/json' });
    expect(JSON.parse(String(init?.body))).toEqual({ vehicleId: 'unit-1' });
    expect(fetched).toHaveBeenCalledOnce();
  });

  it('re-reads the first list page and finds a file by its name and size', async () => {
    fetched.mockResolvedValue(Response.json(list));
    await expect(listTachoFiles(BASE)).resolves.toEqual(list);
    const [url] = fetched.mock.calls[0] ?? [];
    expect(String(url)).toBe(`${BASE}/v1/tacho/files?page=1&pageSize=${LIMITS.pageSize}`);
    const stored = TACHO_FILES[0] as TachoFile;
    expect(arrivedIn(list, { name: stored.fileName!, size: stored.size })).toEqual(stored);
    expect(arrivedIn(list, { name: stored.fileName!, size: stored.size + 1 })).toBeNull();
    expect(arrivedIn(list, { name: 'other.ddd', size: stored.size })).toBeNull();
  });
});
