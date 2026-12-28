// A live recording owns its typed server row as well as the camera command. Its owner retains the
// cookie that created it: changing channels, leaving or signing out must not discard a newer install.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAccess } from '@/api/access';
import { ApiError, call, refusal, send } from '@/api/client';
import type { Recording, StoredEvent } from '@/api/schema';
import { useSession } from '@/api/session';
import { feel } from '@/lib/feel';
import { openLive } from './liveRequest';
import { holdRecording } from './recordHold';

type RecordingAction = 'stop' | 'event' | 'discard';
type Phase = 'idle' | 'starting' | 'recording' | 'stopped';
interface Owner {
  key: string;
  cancelled: boolean;
  row: Recording | null;
  control: AbortController;
  cookie: string;
  phase: Phase;
  busy: boolean;
  armed: boolean;
  deviceStopped: boolean;
  finalized: boolean;
  queue: Promise<void>;
  stopping: Promise<void> | null;
  cleanup: Promise<void> | null;
  release: () => void;
  cancel: () => Promise<void>;
}
interface State {
  key: string;
  phase: Phase;
  recording: Recording | null;
  since: number | null;
  busy: boolean;
  error: string | null;
}

const idle = (key: string): State => ({
  key,
  phase: 'idle',
  recording: null,
  since: null,
  busy: false,
  error: null,
});
const text = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason));

// Even a synchronous second tap cannot start a second action before React renders its busy state.
// Cancellation joins this same queue behind a device stop or final action instead of racing it.
const commit = <T>(entry: Owner, action: () => Promise<T>): Promise<T> => {
  const answer = entry.queue.then(action);
  entry.queue = answer.then(
    () => undefined,
    () => undefined,
  );
  return answer;
};

export function useRecord(vehicleId: string, channel: number) {
  const { base, headers, lost } = useSession();
  const access = useAccess();
  const allowed = access.can('video.record');
  const cookie = headers.Cookie ?? '';
  // The install and cookie are ownership boundaries, not just request parameters.
  const key = `${base}:${cookie}:${vehicleId}:${channel}`;
  const [held, setHeld] = useState<State>(() => idle(key));
  const currentRef = useRef<Owner | null>(null);
  const at = allowed && held.key === key ? held : idle(key);

  const withdraw = useCallback((owner: Owner) => {
    // A retired row may finish its own request, but cannot clear its replacement's owner or state.
    if (currentRef.current !== owner) return;
    currentRef.current = null;
    setHeld((was) => (was.key === owner.key ? idle(owner.key) : was));
  }, []);

  const settle = useCallback(
    (owner: Owner, patch: Partial<State>) => {
      if (currentRef.current !== owner || owner.cancelled) return;
      setHeld((was) => ({ ...(was.key === key ? was : idle(key)), ...patch, key }));
    },
    [key],
  );

  const stopDevice = useCallback(
    async (entry: Owner) => {
      // Once accepted, this phase is never repeated by a row-stop retry or cancellation.
      if (entry.deviceStopped) return;
      const answer = await send(base, 'post', '/v1/live/{vehicleId}/record', {
        params: { vehicleId },
        body: { channel, stop: true },
        cookie: entry.cookie,
        independent: true,
      });
      if (!answer.ok) throw new ApiError(answer.status, await refusal(answer));
      entry.deviceStopped = true;
    },
    [base, channel, vehicleId],
  );

  const ending = useCallback(
    async (
      entry: Owner,
      action: RecordingAction,
    ): Promise<Recording | StoredEvent | { removed: number }> => {
      if (action === 'stop') await stopDevice(entry);
      if (!entry.row) throw new Error('The recording row was not returned.');
      return await call(base, 'post', '/v1/live/{vehicleId}/recordings/{id}/{what}', {
        params: { vehicleId, id: entry.row.id, what: action },
        cookie: entry.cookie,
        independent: true,
      });
    },
    [base, stopDevice, vehicleId],
  );

  const discard = useCallback(
    (entry: Owner): Promise<void> => {
      // A response whose row ID was lost cannot be reconciled through the existing recording API.
      const row = entry.row;
      if (!row || row.eventId || row.discarded || entry.finalized) return Promise.resolve();
      entry.cleanup ??= (async () => {
        try {
          if (entry.armed) await stopDevice(entry);
          await ending(entry, 'discard');
          // The memoized promise, not mutation of a caller-owned row, makes cleanup idempotent.
        } catch {
          // Cleanup remains scoped to its captured owner; a later row cannot be guessed.
        }
      })();
      return entry.cleanup;
    },
    [ending, stopDevice],
  );

  const cancel = useCallback(
    (entry: Owner): Promise<void> => {
      if (entry.cancelled) return entry.stopping ?? entry.queue;
      entry.cancelled = true;
      entry.control.abort();
      withdraw(entry);
      entry.stopping = commit(entry, async () => {
        await discard(entry);
        entry.release();
      });
      return entry.stopping;
    },
    [discard, withdraw],
  );

  useEffect(() => {
    const retire = () => {
      const entry = currentRef.current;
      // A delayed passive cleanup for an earlier channel cannot retire its keyed replacement.
      if (entry?.key === key) void cancel(entry);
    };
    if (!allowed) retire();
    return retire;
  }, [key, allowed, cancel]);

  const toggle = useCallback(async () => {
    if (!allowed || at.busy) return;
    if (at.phase === 'recording' && at.recording) {
      const entry = currentRef.current;
      if (!entry || entry.cancelled || entry.busy || entry.phase !== 'recording') return;
      entry.busy = true;
      settle(entry, { busy: true, error: null });
      await commit(entry, async () => {
        try {
          const row = await ending(entry, 'stop');
          entry.row = row as Recording;
          entry.phase = 'stopped';
          entry.busy = false;
          settle(entry, { phase: 'stopped', recording: entry.row, busy: false, since: null });
          feel.done();
        } catch (reason) {
          entry.busy = false;
          if (entry.cancelled) return;
          if (reason instanceof ApiError && reason.status === 401) lost();
          feel.refused();
          settle(entry, { busy: false, error: text(reason) });
        }
      });
      return;
    }
    if (at.phase !== 'idle' || currentRef.current) return;
    const entry: Owner = {
      key,
      cancelled: false,
      row: null,
      control: new AbortController(),
      cookie,
      phase: 'starting' as Phase,
      busy: true,
      armed: false,
      deviceStopped: false,
      finalized: false,
      queue: Promise.resolve(),
      stopping: null,
      cleanup: null,
      release: () => {},
      cancel: () => Promise.resolve(),
    };
    entry.cancel = () => cancel(entry);
    entry.release = holdRecording(base, cookie, entry.cancel);
    currentRef.current = entry;
    setHeld({ ...idle(key), phase: 'starting', busy: true });
    await commit(entry, async () => {
      try {
        // The typed row exists before any wait for the camera's recording arm.
        entry.row = await call(base, 'post', '/v1/live/{vehicleId}/recordings', {
          params: { vehicleId },
          signal: entry.control.signal,
          cookie: entry.cookie,
        });
        if (entry.cancelled) return;
        entry.armed = true;
        await openLive(
          base,
          vehicleId,
          { channel, record: true },
          entry.control.signal,
          entry.cookie,
        );
        if (entry.cancelled) return;
        const since = Date.parse(entry.row.startedAt);
        entry.phase = 'recording';
        entry.busy = false;
        settle(entry, {
          phase: 'recording',
          recording: entry.row,
          since: Number.isFinite(since) ? since : Date.now(),
          busy: false,
        });
        feel.done();
      } catch (reason) {
        entry.busy = false;
        if (entry.cancelled) return;
        // An arm can be accepted before its response fails; compensate both owned sides, once.
        if (entry.row) await discard(entry);
        if (entry.cancelled) return;
        if (reason instanceof ApiError && reason.status === 401) lost();
        feel.refused();
        settle(entry, { ...idle(key), error: text(reason) });
        // A failed start has no remaining action; its next tap may create a fresh recording.
        entry.cancelled = true;
        // Retain this error, but never withdraw a replacement if ownership changed meanwhile.
        if (currentRef.current === entry) currentRef.current = null;
        entry.release();
      }
    });
  }, [allowed, at, cookie, base, vehicleId, channel, key, settle, ending, discard, cancel, lost]);

  const finish = async (action: 'event' | 'discard') => {
    const entry = currentRef.current;
    if (!allowed || at.phase !== 'stopped' || at.busy || !entry || entry.cancelled) return null;
    if (entry.phase !== 'stopped' || entry.busy) return null;
    entry.busy = true;
    settle(entry, { busy: true, error: null });
    return await commit(entry, async () => {
      try {
        const answer = await ending(entry, action);
        // Even if departure already queued compensation, this row now has one final disposition.
        entry.finalized = true;
        entry.cancelled = true;
        withdraw(entry);
        entry.release();
        feel.done();
        return answer;
      } catch (reason) {
        entry.busy = false;
        if (entry.cancelled) return null;
        if (reason instanceof ApiError && reason.status === 401) lost();
        feel.refused();
        settle(entry, { busy: false, error: text(reason) });
        return null;
      }
    });
  };

  return {
    since: at.since,
    recording: at.recording,
    phase: at.phase,
    busy: at.busy,
    granted: allowed,
    error: at.error ?? access.error,
    toggle,
    event: () => finish('event'),
    discard: () => finish('discard'),
  };
}
