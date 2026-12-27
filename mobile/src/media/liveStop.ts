// A local stop can outlive its view, but must not outlive the session that authenticates it.
import { LIMITS } from '@/config/limits';

interface Holder {
  claims: Set<object>;
  base: string;
  cookie: string | null;
  stop: () => Promise<void>;
  timer?: ReturnType<typeof setTimeout>;
  stopping?: Promise<void>;
  finish?: () => void;
}

const holders = new Map<string, Holder>();
// In-flight detached generations remain reachable when sign-out must drain their cookie too.
const generations = new Map<Holder, string>();

function release(key: string, held: Holder): Promise<void> {
  if (held.stopping) return held.stopping;
  // Keep the grace period even for sign-out: the session stays authenticated until the stop answers.
  let done!: () => void;
  held.stopping = new Promise<void>((resolve) => {
    done = resolve;
  });
  const finish = () => {
    done();
    held.stopping = undefined;
    held.timer = undefined;
    held.finish = undefined;
    if (held.claims.size === 0) {
      generations.delete(held);
      if (holders.get(key) === held) holders.delete(key);
    }
  };
  held.finish = finish;
  held.timer = setTimeout(() => {
    held.timer = undefined;
    if (held.claims.size > 0) return finish();
    void held.stop().then(finish, finish);
  }, LIMITS.stopGraceMs);
  return held.stopping;
}

export function holdLive(
  base: string,
  cookie: string | null,
  vehicleId: string,
  channel: number,
  stop: () => Promise<void>,
): () => Promise<void> {
  // The install is part of the key: a same-ID unit elsewhere cannot cancel this channel's stop.
  const key = `${base}:${vehicleId}:${channel}`;
  const previous = holders.get(key);
  // A stop already on the wire cannot be recalled. The replacement gets its own generation, so
  // its eventual stop cannot coalesce onto the old request; the old finish checks map identity.
  const held =
    previous?.stopping !== undefined && previous.timer === undefined
      ? { claims: new Set<object>(), base, cookie, stop }
      : (previous ?? { claims: new Set<object>(), base, cookie, stop });
  // The newest viewer owns the channel: its cookie must authenticate the eventual stop.
  held.cookie = cookie;
  held.stop = stop;
  if (held.timer !== undefined) {
    clearTimeout(held.timer);
    held.finish?.();
  }
  // A claim token survives a forced ownership reset: its stale release cannot release a reclaim.
  const claim = {};
  held.claims.add(claim);
  generations.set(held, key);
  holders.set(key, held);
  let stopping: Promise<void> | undefined;
  return () => {
    if (stopping) return stopping;
    if (!held.claims.delete(claim)) return Promise.resolve();
    stopping = held.claims.size === 0 ? release(key, held) : Promise.resolve();
    return stopping;
  };
}

export function liveHeld(base: string, vehicleId: string, channel: number): boolean {
  return (holders.get(`${base}:${vehicleId}:${channel}`)?.claims.size ?? 0) > 0;
}

/** Explicit revocation waits only for this cookie's live cleanup, never somebody else's session. */
export function stopLiveFor(base: string, cookie: string | null): Promise<void> {
  // The stored session is raw; media requests carry its cookie-header representation.
  const header = cookie === null ? null : `fs_session=${cookie}`;
  return Promise.all(
    [...generations].map(([held, key]) => {
      if (held.base !== base || held.cookie !== header) return Promise.resolve();
      held.claims.clear();
      return release(key, held);
    }),
  ).then(() => undefined);
}
