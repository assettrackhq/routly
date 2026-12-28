// Reads and sizes on the disk store: only an absent file answers null, while a store that cannot
// read answers with its own error.

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

const faults = vi.hoisted(() => new Map<string, Error & { code: string }>());

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const failWhenFaulted = (path: string) => {
    const fault = faults.get(path);
    if (fault) throw fault;
  };
  return {
    ...actual,
    stat: async (path: string) => {
      failWhenFaulted(path);
      return await actual.stat(path);
    },
    readFile: async (path: string) => {
      failWhenFaulted(path);
      return await actual.readFile(path);
    },
  };
});

// The suite setup already loaded the disk adapter with the real fs; load a fresh copy under mocks.
vi.resetModules();
const { diskMedia } = await import('./disk.js');

const root = mkdtempSync(join(tmpdir(), 'routly-disk-reads-'));
const media = diskMedia(root);

it('reads and sizes a file that is there', async () => {
  const bytes = Buffer.from([1, 2, 3, 4]);
  writeFileSync(join(root, 'present.bin'), bytes);

  expect(await media.size('present.bin')).toBe(bytes.length);
  expect(await media.read('present.bin')).toEqual(bytes);
});

it('reads an absent file as null', async () => {
  expect(await media.size('absent.bin')).toBeNull();
  expect(await media.read('absent.bin')).toBeNull();
});

it.each(['EIO', 'EACCES'])('propagates %s from size and read', async (code) => {
  const key = `${code.toLowerCase()}.bin`;
  const abs = join(root, key);
  writeFileSync(abs, 'x');
  const cause = new Error(`the disk refused ${code}`);
  const fault = Object.assign(new Error(`${code}: simulated`), { code, cause });
  faults.set(abs, fault);
  try {
    await expect(media.size(key)).rejects.toBe(fault);
    await expect(media.read(key)).rejects.toBe(fault);
    await expect(media.size(key)).rejects.toMatchObject({ code, cause });
  } finally {
    faults.delete(abs);
  }
});
