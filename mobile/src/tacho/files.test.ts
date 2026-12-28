import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, cancelRequests, holdCookie } from '@/api/client';
import type { TachoFile, TachoFileList } from '@/api/schema';
import { TACHO_FILES } from '@/api/tachoFiles.fixture';
import { LIMITS } from '@/config/limits';
import {
  assignTachoFile,
  listTachoFiles,
  scanTachoFiles,
  type TachoListScan,
  uploadOutcome,
  uploadTachoFile,
} from './files';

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

  it('reads a list page by number', async () => {
    fetched.mockResolvedValue(Response.json(list));
    await expect(listTachoFiles(BASE, 2)).resolves.toEqual(list);
    const [url] = fetched.mock.calls[0] ?? [];
    expect(String(url)).toBe(`${BASE}/v1/tacho/files?page=2&pageSize=${LIMITS.pageSize}`);
  });

  it('scans every page of more than a hundred retained rows and proves absence', async () => {
    const base = TACHO_FILES[0] as TachoFile;
    const rows = Array.from({ length: 120 }, (_, index) => ({
      ...base,
      id: `row-${index}`,
      fileName: `row-${index}.ddd`,
      size: 1000 + index,
    }));
    fetched.mockImplementation(async (input) => {
      const page = Number(new URL(String(input)).searchParams.get('page') ?? '1');
      const start = (page - 1) * LIMITS.pageSize;
      return Response.json({
        files: rows.slice(start, start + LIMITS.pageSize),
        total: rows.length,
        page,
        pageSize: LIMITS.pageSize,
      } satisfies TachoFileList);
    });
    const scan = await scanTachoFiles(BASE);
    expect(scan.complete).toBe(true);
    expect(scan.files).toHaveLength(120);
    expect(fetched).toHaveBeenCalledTimes(5);
  });

  it('leaves a scan past the page cap incomplete instead of claiming it saw everything', async () => {
    const base = TACHO_FILES[0] as TachoFile;
    const rows = Array.from(
      { length: LIMITS.tachoReconcilePages * LIMITS.pageSize + 10 },
      (_, index) => ({
        ...base,
        id: `row-${index}`,
        fileName: `row-${index}.ddd`,
        size: 1000 + index,
      }),
    );
    fetched.mockImplementation(async (input) => {
      const page = Number(new URL(String(input)).searchParams.get('page') ?? '1');
      const start = (page - 1) * LIMITS.pageSize;
      return Response.json({
        files: rows.slice(start, start + LIMITS.pageSize),
        total: rows.length,
        page,
        pageSize: LIMITS.pageSize,
      } satisfies TachoFileList);
    });
    const scan = await scanTachoFiles(BASE);
    expect(scan.complete).toBe(false);
    expect(fetched).toHaveBeenCalledTimes(LIMITS.tachoReconcilePages);
  });
});

describe('upload reconciliation outcome', () => {
  const stored = TACHO_FILES[0] as TachoFile;
  const input = { name: stored.fileName!, size: stored.size };
  const scan = (files: TachoFile[], complete = true): TachoListScan => ({
    files,
    total: files.length,
    complete,
  });

  it('credits only a same-name/same-size row whose id was absent from the before-snapshot', () => {
    const older = { ...stored, id: 'older' };
    const arrived = { ...stored, id: 'this-attempt' };
    expect(uploadOutcome(scan([older]), scan([older, arrived]), input)).toBe('arrived');
  });

  it('does not credit an older same-name/same-size row with different content', () => {
    const older = { ...stored, id: 'older', sha256: 'different-content' };
    expect(uploadOutcome(scan([older]), scan([older]), input)).toBe('absent');
    expect(uploadOutcome(null, scan([older]), input)).toBe('unconfirmed');
  });

  it('stays undecided when a cap or a missing before-snapshot leaves absence unproven', () => {
    const older = { ...stored, id: 'older' };
    const arrived = { ...stored, id: 'this-attempt' };
    expect(uploadOutcome(scan([older], false), scan([older, arrived]), input)).toBe('unconfirmed');
    expect(uploadOutcome(scan([older]), scan([older], false), input)).toBe('unconfirmed');
    expect(uploadOutcome(scan([]), scan([], false), input)).toBe('unconfirmed');
  });

  it('compares the name the server would have stored, trimmed and within its character limit', () => {
    const long = `${'a'.repeat(LIMITS.tachoFileNameChars)}-tail.ddd`;
    const storedFile = { ...stored, fileName: long.slice(0, LIMITS.tachoFileNameChars) };
    expect(
      uploadOutcome(scan([]), scan([storedFile]), {
        name: `  ${long}  `,
        size: storedFile.size,
      }),
    ).toBe('arrived');
  });
});
