// The system document picker gives a temporary readable copy; the bytes are read into memory and
// sent unchanged. The picker's own copy belongs to the OS and is not deleted here.
import { File } from 'expo-file-system';

export interface PickedTachoFile {
  name: string;
  bytes: Uint8Array;
}

export async function pickTachoFile(): Promise<PickedTachoFile | null> {
  const picked = await File.pickFileAsync({ mimeTypes: '*/*' });
  if (picked.canceled) return null;
  const bytes = await picked.result.bytes();
  return { name: picked.result.name, bytes };
}
