// The system document picker gives a temporary readable copy; the bytes are read into memory and
// sent unchanged. The picker's own copy belongs to the OS and is not deleted here.
import { File } from 'expo-file-system';
import { LIMITS } from '@/config/limits';

export interface PickedTachoFile {
  name: string;
  bytes: Uint8Array;
}

export const PICKED_TOO_LARGE =
  'That file is larger than the install accepts for a tachograph file.';

/** Thrown before reading bytes when the picked file is already past the server's size limit. */
export class PickedFileTooLarge extends Error {
  readonly size: number;

  constructor(size: number) {
    super(PICKED_TOO_LARGE);
    this.name = 'PickedFileTooLarge';
    this.size = size;
  }
}

export async function pickTachoFile(): Promise<PickedTachoFile | null> {
  const picked = await File.pickFileAsync({ mimeTypes: '*/*' });
  if (picked.canceled) return null;
  const size = picked.result.size;
  if (typeof size === 'number' && size > LIMITS.tachoUploadBytes) {
    throw new PickedFileTooLarge(size);
  }
  const bytes = await picked.result.bytes();
  return { name: picked.result.name, bytes };
}
