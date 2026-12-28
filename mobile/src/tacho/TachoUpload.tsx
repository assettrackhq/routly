// Picks one DDD file, sends its bytes unchanged, and never claims a result it did not hear:
// a cancelled or lost upload re-reads the list and says whether the file arrived.
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '@/api/client';
import type { TachoFile } from '@/api/schema';
import { useSession } from '@/api/session';
import { Busy, Group, ListRow, Refusal } from '@/ui';
import { scanTachoFiles, type TachoListScan, uploadOutcome, uploadTachoFile } from './files';
import { PICKED_TOO_LARGE, PickedFileTooLarge, pickTachoFile } from './picker';

export const UPLOAD_EMPTY = 'That file is empty. Choose a tachograph file that has data in it.';
export const UPLOAD_TOO_LARGE =
  'That file is larger than this install accepts (413). Nothing was uploaded.';
export const UPLOAD_FORBIDDEN = 'Your role does not allow uploading tachograph files.';
export const UPLOAD_SESSION_ENDED =
  'Your session has ended. Sign in again to upload tachograph files.';
export const UPLOAD_SERVER_ERROR =
  'The install could not read that file because of a server error (500). Nothing was uploaded.';
export const UPLOAD_READ_FAILED = 'That file could not be read on this phone.';
export const UPLOAD_DUPLICATE = 'The install already had this file.';
export const UPLOAD_ARRIVED = 'The file arrived on the install.';
export const UPLOAD_ABSENT_CANCELLED = 'The upload was cancelled and the file did not arrive.';
export const UPLOAD_ABSENT_LOST = 'The answer was lost and the file did not arrive.';
export const UPLOAD_CHECK_FAILED =
  'The upload ended without an answer, and the file list could not be re-read. Reload to see whether the file arrived.';
export const UPLOAD_UNCONFIRMED =
  'The upload ended without an answer, and whether the file arrived could not be confirmed. Reload the list to see whether it is there.';

type Why = 'cancelled' | 'lost';
type UploadState =
  | { kind: 'idle' }
  | { kind: 'uploading'; name: string }
  | { kind: 'checking'; name: string }
  | { kind: 'duplicate'; file: TachoFile }
  | { kind: 'arrived'; name: string }
  | { kind: 'absent'; name: string; why: Why }
  | { kind: 'failed'; message: string };

export function TachoUpload({
  onReload,
  onOpen,
}: {
  onReload: () => void;
  onOpen: (file: TachoFile) => void;
}) {
  const { base, lost } = useSession();
  const [state, setState] = useState<UploadState>({ kind: 'idle' });
  const active = useRef<AbortController | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      active.current?.abort();
    };
  }, []);

  const reconcile = async (name: string, size: number, why: Why, before: TachoListScan | null) => {
    if (!alive.current) return;
    setState({ kind: 'checking', name });
    try {
      const after = await scanTachoFiles(base);
      if (!alive.current) return;
      const outcome = uploadOutcome(before, after, { name, size });
      if (outcome === 'arrived') setState({ kind: 'arrived', name });
      else if (outcome === 'absent') setState({ kind: 'absent', name, why });
      else setState({ kind: 'failed', message: UPLOAD_UNCONFIRMED });
    } catch {
      if (alive.current) setState({ kind: 'failed', message: UPLOAD_CHECK_FAILED });
    } finally {
      if (alive.current) onReload();
    }
  };

  const start = async () => {
    if (state.kind === 'uploading' || state.kind === 'checking') return;
    let picked: Awaited<ReturnType<typeof pickTachoFile>>;
    try {
      picked = await pickTachoFile();
    } catch (reason) {
      if (!alive.current) return;
      setState({
        kind: 'failed',
        message: reason instanceof PickedFileTooLarge ? PICKED_TOO_LARGE : UPLOAD_READ_FAILED,
      });
      return;
    }
    if (!alive.current) return;
    if (picked === null) return;
    if (picked.bytes.byteLength === 0) {
      setState({ kind: 'failed', message: UPLOAD_EMPTY });
      return;
    }
    const { name, bytes } = picked;
    const mine = new AbortController();
    active.current = mine;
    setState({ kind: 'uploading', name });
    // The before-snapshot must finish before the bytes are sent: an older same-name/same-size
    // row retrieved after the fact cannot show whether this attempt stored anything.
    let before: TachoListScan | null = null;
    try {
      before = await scanTachoFiles(base, mine.signal);
    } catch (reason) {
      if (!alive.current) return;
      if (mine.signal.aborted || (reason instanceof ApiError && reason.cancelled)) {
        if (active.current === mine) active.current = null;
        setState({ kind: 'absent', name, why: 'cancelled' });
        onReload();
        return;
      }
      before = null;
    }
    if (!alive.current) return;
    try {
      const result = await uploadTachoFile(base, { name, bytes }, mine.signal);
      if (!alive.current) return;
      if (result.status === 201) {
        setState({ kind: 'idle' });
        onReload();
        onOpen(result.file);
      } else {
        setState({ kind: 'duplicate', file: result.file });
        onReload();
      }
    } catch (reason) {
      if (!alive.current) return;
      if (reason instanceof ApiError) {
        if (reason.cancelled || mine.signal.aborted) {
          await reconcile(name, bytes.byteLength, 'cancelled', before);
          return;
        }
        if (reason.status === 0) {
          await reconcile(name, bytes.byteLength, 'lost', before);
          return;
        }
        if (reason.status === 400) {
          setState({ kind: 'failed', message: UPLOAD_EMPTY });
          return;
        }
        if (reason.status === 413) {
          setState({ kind: 'failed', message: UPLOAD_TOO_LARGE });
          return;
        }
        if (reason.status === 401) {
          lost();
          setState({ kind: 'failed', message: UPLOAD_SESSION_ENDED });
          return;
        }
        if (reason.status === 403) {
          setState({ kind: 'failed', message: UPLOAD_FORBIDDEN });
          return;
        }
        setState({ kind: 'failed', message: UPLOAD_SERVER_ERROR });
        return;
      }
      // The answer may have been lost after the server stored the bytes: ask the list.
      await reconcile(name, bytes.byteLength, 'lost', before);
    } finally {
      if (active.current === mine) active.current = null;
    }
  };

  const cancel = () => {
    active.current?.abort();
  };

  const uploading = state.kind === 'uploading';
  const checking = state.kind === 'checking';

  return (
    <Group title="Add a file">
      <ListRow
        title={uploading ? 'Uploading tachograph file…' : 'Upload tachograph file'}
        subtitle={
          state.kind === 'uploading'
            ? `${state.name} is being sent unchanged.`
            : 'Pick a .ddd file kept on this phone.'
        }
        icon="square.and.arrow.up"
        iconTone="info"
        chevron={!uploading}
        onPress={uploading ? undefined : () => void start()}
      />
      {uploading ? <ListRow title="Cancel upload" onPress={cancel} chevron={false} /> : null}
      {checking ? <Busy label="Re-reading the file list to see whether the file arrived…" /> : null}
      {state.kind === 'duplicate' ? (
        <ListRow
          title={UPLOAD_DUPLICATE}
          subtitle={state.file.fileName ?? 'The stored file kept its earlier copy.'}
          icon="checkmark.circle.fill"
          iconTone="success"
          chevron={false}
        />
      ) : null}
      {state.kind === 'arrived' ? (
        <ListRow
          title={UPLOAD_ARRIVED}
          subtitle={state.name}
          icon="checkmark.circle.fill"
          iconTone="success"
          chevron={false}
        />
      ) : null}
      {state.kind === 'absent' ? (
        <Refusal>
          {state.why === 'cancelled' ? UPLOAD_ABSENT_CANCELLED : UPLOAD_ABSENT_LOST}
        </Refusal>
      ) : null}
      {state.kind === 'failed' ? <Refusal>{state.message}</Refusal> : null}
    </Group>
  );
}
