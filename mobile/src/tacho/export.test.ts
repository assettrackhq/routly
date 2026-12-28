import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import { createHandoffFile, handoffFile, removeHandoffFile } from '@/media/handoff';
import { exportTacho, MISSING_NOTE, tachoExportFailure } from './export';

const fake = vi.hoisted(() => ({
  download: vi.fn(),
  write: vi.fn(),
  handoffFile: vi.fn(),
  removeHandoffFile: vi.fn(),
  chunks: [] as number[][],
  size: 0,
  destination: null as { uri: string; readonly size: number; write: unknown } | null,
}));

vi.mock('@/api/download', () => ({ download: fake.download }));
vi.mock('@/media/handoff', () => ({
  HandoffError: class HandoffError extends Error {},
  createHandoffFile: vi.fn((extension: string) => {
    fake.chunks = [];
    fake.size = 0;
    const destination = {
      uri: `file:///cache/routly-shared/routly-1${extension}`,
      get size() {
        return fake.size;
      },
      write: fake.write,
    };
    fake.destination = destination;
    return destination;
  }),
  handoffFile: fake.handoffFile,
  removeHandoffFile: fake.removeHandoffFile,
}));

const BASE = 'https://fleet.test';
const QUERY = { from: '2026-12-01', to: '2026-12-28' };

beforeEach(() => {
  vi.clearAllMocks();
  fake.chunks = [];
  fake.size = 0;
  fake.write.mockImplementation(async (chunk: Uint8Array, options?: { append?: boolean }) => {
    if (!options?.append) throw new Error('The handoff file must be appended to.');
    fake.chunks.push([...chunk]);
    fake.size += chunk.byteLength;
  });
  fake.download.mockImplementation(
    async (
      _base: string,
      _path: string,
      options: {
        write: (bytes: Uint8Array) => void | Promise<void>;
        progress?: (received: number, total: number | null) => void;
      },
    ) => {
      await options.write(new Uint8Array([0x50, 0x4b, 0x03, 0x04]));
      options.progress?.(4, 8);
      await options.write(new Uint8Array([1, 2, 3, 4]));
      options.progress?.(8, 8);
      return { received: 8, total: 8 };
    },
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('tachograph export download and handoff', () => {
  it('streams the whole zip into the handoff file unchanged and hands it over', async () => {
    const progress = vi.fn();
    const phases: string[] = [];
    const result = await exportTacho(
      BASE,
      { ...QUERY, vehicleId: 'vehicle-1', driverId: 'driver-1' },
      { progress, onPhase: (phase) => phases.push(phase) },
    );
    expect(phases).toEqual(['download', 'handoff']);

    expect(fake.download).toHaveBeenCalledOnce();
    const [base, path, options] = fake.download.mock.calls[0] as unknown as [
      string,
      string,
      { query: Record<string, string | undefined>; write: unknown; progress: unknown },
    ];
    expect(base).toBe(BASE);
    expect(path).toBe('/v1/tacho/export');
    expect(options.query).toEqual({
      from: '2026-12-01',
      to: '2026-12-28',
      vehicleId: 'vehicle-1',
      driverId: 'driver-1',
    });
    expect(progress.mock.calls).toEqual([
      [4, 8],
      [8, 8],
    ]);

    expect(result).toEqual({
      filename: 'tachograph_2026-12-01_2026-12-28.zip',
      received: 8,
      total: 8,
    });
    expect(fake.chunks).toEqual([
      [0x50, 0x4b, 0x03, 0x04],
      [1, 2, 3, 4],
    ]);
    expect(fake.write).toHaveBeenCalledTimes(2);
    expect(fake.write.mock.calls[0]?.[1]).toEqual({ append: true });
    expect(fake.write.mock.calls[1]?.[1]).toEqual({ append: true });
    expect(fake.destination?.size).toBe(8);
    expect(fake.removeHandoffFile).not.toHaveBeenCalled();
    expect(handoffFile).toHaveBeenCalledWith(
      expect.objectContaining({ uri: 'file:///cache/routly-shared/routly-1.zip' }),
      'application/zip',
      'tachograph_2026-12-01_2026-12-28.zip',
      undefined,
    );
  });

  it('leaves scope out when only the period is chosen', async () => {
    await exportTacho(BASE, QUERY);
    const options = fake.download.mock.calls[0]?.[2] as {
      query: Record<string, string | undefined>;
    };
    expect(options.query).toEqual({
      from: '2026-12-01',
      to: '2026-12-28',
      vehicleId: undefined,
      driverId: undefined,
    });
  });

  it('explains MISSING.txt lists uncovered days and originals the server no longer holds', () => {
    expect(MISSING_NOTE).toContain('MISSING.txt');
    expect(MISSING_NOTE).toContain('uncovered days');
    expect(MISSING_NOTE).toContain('originals the server no longer holds');
  });

  it.each([
    [400, 'To is on or after from'],
    [403, 'Forbidden'],
    [413, 'This export is over 4 GB: ask for a shorter period'],
    [500, 'The install could not make the archive'],
  ])('leaves no file and shows the server reason for a %i refusal', async (status, message) => {
    fake.download.mockRejectedValue(new ApiError(status, message));
    await expect(exportTacho(BASE, QUERY)).rejects.toMatchObject({ status, message });
    expect(createHandoffFile).toHaveBeenCalledOnce();
    expect(handoffFile).not.toHaveBeenCalled();
    expect(fake.removeHandoffFile).toHaveBeenCalledOnce();
    expect(tachoExportFailure(new ApiError(status, message))).toBe(
      `${message} Nothing was saved or shared.`,
    );
  });

  it('leaves no file and says the connection ended when the download is cut short', async () => {
    const lost = new Error('The connection ended before the whole file arrived.');
    fake.download.mockRejectedValue(lost);
    await expect(exportTacho(BASE, QUERY)).rejects.toBe(lost);
    expect(handoffFile).not.toHaveBeenCalled();
    expect(fake.removeHandoffFile).toHaveBeenCalledOnce();
    expect(tachoExportFailure(lost)).toBe(
      'The connection ended before the whole file arrived. Nothing was saved or shared.',
    );
  });

  it('leaves no file and says why when the download is cancelled', async () => {
    const owner = new AbortController();
    owner.abort();
    const cancelled = new ApiError(0, 'The request was cancelled.', true);
    fake.download.mockRejectedValue(cancelled);
    await expect(exportTacho(BASE, QUERY, { signal: owner.signal })).rejects.toBe(cancelled);
    expect(handoffFile).not.toHaveBeenCalled();
    expect(fake.removeHandoffFile).toHaveBeenCalledOnce();
    expect(tachoExportFailure(cancelled)).toBe('Export cancelled. Nothing was saved or shared.');
  });

  it('removes the handoff file when cancellation lands before the sheet opens', async () => {
    const owner = new AbortController();
    fake.write.mockImplementation(async () => owner.abort());
    await expect(exportTacho(BASE, QUERY, { signal: owner.signal })).rejects.toMatchObject({
      status: 0,
      cancelled: true,
    });
    expect(handoffFile).not.toHaveBeenCalled();
    expect(removeHandoffFile).toHaveBeenCalledOnce();
    expect(fake.removeHandoffFile).toHaveBeenCalledWith(
      expect.objectContaining({ uri: 'file:///cache/routly-shared/routly-1.zip' }),
    );
  });

  it('keeps the handoff file when an abort lands while the system sheet is open', async () => {
    const owner = new AbortController();
    let finish: () => void = () => {};
    fake.handoffFile.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const pending = exportTacho(BASE, QUERY, { signal: owner.signal });
    await vi.waitFor(() => expect(handoffFile).toHaveBeenCalledOnce());
    owner.abort();
    finish();
    await expect(pending).resolves.toMatchObject({
      filename: 'tachograph_2026-12-01_2026-12-28.zip',
      received: 8,
      total: 8,
    });
    // The shared copy stays for retention; an abort past shareAsync cannot withdraw it.
    expect(fake.removeHandoffFile).not.toHaveBeenCalled();
  });

  it('removes the handoff file and shows the handoff failure when the sheet refuses', async () => {
    const { HandoffError } = await import('@/media/handoff');
    const failed = new HandoffError('The system save or share sheet is unavailable.');
    fake.handoffFile.mockRejectedValue(failed);
    await expect(exportTacho(BASE, QUERY)).rejects.toBe(failed);
    expect(removeHandoffFile).toHaveBeenCalledOnce();
    expect(tachoExportFailure(failed)).toBe(
      'The system save or share sheet is unavailable. Nothing was saved or shared.',
    );
  });
});
