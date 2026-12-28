// A camera played over the install's HLS playlist, live or from its SD card. The gateway closes a
// stream nobody asks about, so it is asked again on a beat for as long as a view holds it.
import type { PlayerError } from 'expo-video';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, type StyleProp, View, type ViewStyle } from 'react-native';
import { ApiError, endpoint, send } from '@/api/client';
import { useWatching } from '@/api/hooks';
import type { LiveBody } from '@/api/schema';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { FIXED, SPACE } from '@/theme';
import { Icon, Tap, Txt } from '@/ui';
import { Player } from './livePlayer';
import { openLive } from './liveRequest';
import { holdLive } from './liveStop';
import { liveFailure, playerFailure } from './liveText';

export { openLive } from './liveRequest';

export interface Stream {
  vehicleId: string;
  channel: number;
  hd?: boolean;
  /** An ISO moment: the SD card played from then, in the same playlist. */
  from?: string | null;
}

export type LivePhase =
  | { state: 'asking'; uri?: string }
  | { state: 'playing' | 'stalled'; uri: string }
  | { state: 'stopped' }
  | { state: 'offline' | 'busy' | 'failed'; error: string };

// The stop names a channel, not a viewer: the grid, the unit's header and the live screen may hold
// the same channel in turn, and the one let go must not cut off the one that took it. A stop waits
// out a grace period and is dropped if anyone holds the channel again by then.
function useLive({ vehicleId, channel, hd = false, from = null }: Stream, on = true) {
  const { base, lost, phase: session, headers } = useSession();
  const watching = useWatching();
  const [phase, setPhase] = useState<LivePhase>({ state: 'asking' });
  const [turn, setTurn] = useState(0);
  const cookie = headers.Cookie ?? null;
  const live = on && watching && session === 'in' && base !== '';
  const fail = useCallback(
    (error: string, expired = false) => {
      setPhase({ state: 'failed', error });
      if (expired) lost();
    },
    [lost],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: bumping turn is what retry() does
  useEffect(() => {
    if (!live) {
      setPhase({ state: 'stopped' });
      return;
    }
    const gone = new AbortController();
    const stop = () =>
      send(base, 'post', '/v1/live/{vehicleId}', {
        params: { vehicleId },
        body: { channel, stop: true },
        cookie,
        independent: true,
      }).then(
        () => undefined,
        () => undefined,
      );
    const release = holdLive(base, cookie, vehicleId, channel, stop);
    // A late open uses only the shared graceful path; cleanup already covers a departed channel.
    const stray = () => {
      if (gone.signal.aborted) void release();
    };
    const body: LiveBody = from ? { channel, sub: !hd, from } : { channel, sub: !hd };
    let connected = false;
    const uri = endpoint(
      base,
      '/v1/live/{vehicleId}/{channel}/{file}',
      { vehicleId, channel, file: 'index.m3u8' },
      { q: hd ? 'hd' : 'sd', from: from ?? undefined },
    );
    setPhase({ state: 'asking' });
    openLive(base, vehicleId, body, gone.signal).then(
      () => {
        if (gone.signal.aborted) return stray();
        connected = true;
        setPhase({ state: 'asking', uri });
      },
      (reason: unknown) => {
        // An abort mid-flight may still have reached the server and started the stream.
        if (gone.signal.aborted) return stray();
        if (reason instanceof ApiError && reason.status === 401) {
          return fail(reason.message, true);
        }
        const error = reason instanceof Error ? reason.message : String(reason);
        if (
          reason instanceof ApiError &&
          reason.status === 409 &&
          reason.message === liveFailure(409, 'offline')
        ) {
          setPhase({ state: 'offline', error });
        } else if (reason instanceof ApiError && reason.status === 429) {
          setPhase({ state: 'busy', error });
        } else {
          setPhase({ state: 'failed', error });
        }
      },
    );
    const beat = setInterval(() => {
      if (!connected) return;
      void openLive(base, vehicleId, body, gone.signal).then(
        () => stray(),
        (reason: unknown) => {
          if (gone.signal.aborted) return stray();
          if (reason instanceof ApiError) {
            connected = false;
            fail(reason.message, reason.status === 401);
          }
        },
      );
    }, LIMITS.keepaliveMs);
    return () => {
      gone.abort();
      clearInterval(beat);
      void release();
    };
  }, [base, vehicleId, channel, hd, from, live, cookie, fail, turn]);

  return {
    phase,
    retry: useCallback(() => setTurn((n) => n + 1), []),
    played: useCallback((uri: string) => setPhase({ state: 'playing', uri }), []),
    stalled: useCallback((uri: string) => setPhase({ state: 'stalled', uri }), []),
    playerFailed: useCallback(
      (error: PlayerError) => {
        const next = playerFailure(error.message);
        fail(next.error, next.expired);
      },
      [fail],
    ),
  };
}

export interface LiveViewProps {
  stream: Stream;
  /** Off when the view is on screen but should not cost the camera's SIM anything. */
  on?: boolean;
  muted?: boolean;
  /** The system's own transport bar, for the full-screen view; a tile has none. */
  controls?: boolean;
  /** Drawn while the stream is off: a tile's status, a header's name. */
  idle?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

function Cover({ children, over = false }: { children: React.ReactNode; over?: boolean }) {
  return (
    <View
      style={{
        ...(over
          ? { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }
          : { flex: 1 }),
        alignItems: 'center',
        justifyContent: 'center',
        gap: SPACE.sm,
        backgroundColor: over ? '#00000066' : undefined,
        padding: SPACE.md,
      }}
    >
      {children}
    </View>
  );
}

function Retry({ reason, retry }: { reason: string; retry: () => void }) {
  return (
    <Tap onPress={retry} label="Try the camera again">
      <View style={{ alignItems: 'center', gap: SPACE.xs }}>
        <Icon name="video.slash.fill" size={22} colour={FIXED.inkDim} />
        <Txt face="footnote" align="center" style={{ color: FIXED.inkDim }} numberOfLines={4}>
          {reason}
        </Txt>
        <Txt face="footnote" weight="600" style={{ color: FIXED.ink }}>
          Try again
        </Txt>
      </View>
    </Tap>
  );
}

export function LiveView({
  stream,
  on = true,
  muted = true,
  controls = false,
  idle,
  style,
}: LiveViewProps) {
  const { phase, retry, played, stalled, playerFailed } = useLive(stream, on);
  const video = on && 'uri' in phase && phase.uri !== undefined;
  const playing = phase.state === 'playing';
  return (
    <View
      style={[{ backgroundColor: playing ? FIXED.ground : FIXED.still, overflow: 'hidden' }, style]}
    >
      {on &&
      phase.state !== 'stopped' &&
      phase.state !== 'failed' &&
      phase.state !== 'offline' &&
      phase.state !== 'busy' &&
      'uri' in phase &&
      phase.uri !== undefined ? (
        <Player
          uri={phase.uri}
          muted={muted}
          controls={controls}
          onPlaying={() => played(phase.uri!)}
          onStalled={() => stalled(phase.uri!)}
          onFailed={playerFailed}
        />
      ) : null}
      {!on ? <Cover>{idle}</Cover> : null}
      {on && phase.state === 'asking' ? (
        <Cover over={video}>
          <ActivityIndicator color={FIXED.ink} />
          <Txt face="footnote" style={{ color: FIXED.ink }}>
            Asking the camera…
          </Txt>
        </Cover>
      ) : null}
      {on && phase.state === 'playing' ? (
        <View
          style={{
            position: 'absolute',
            right: SPACE.sm,
            bottom: SPACE.sm,
            paddingHorizontal: SPACE.sm,
            paddingVertical: SPACE.xs,
            borderRadius: SPACE.xs,
            backgroundColor: '#00000088',
          }}
        >
          <Txt face="caption" style={{ color: FIXED.ink }}>
            Playing
          </Txt>
        </View>
      ) : null}
      {on && phase.state === 'stalled' ? (
        <Cover over>
          <Retry reason="Stalled. The camera stopped sending video." retry={retry} />
        </Cover>
      ) : null}
      {on && phase.state === 'stopped' ? (
        <Cover>
          <Txt face="footnote" style={{ color: FIXED.inkDim }}>
            Stopped
          </Txt>
        </Cover>
      ) : null}
      {on && (phase.state === 'failed' || phase.state === 'offline' || phase.state === 'busy') ? (
        <Cover>
          <Retry reason={phase.error} retry={retry} />
        </Cover>
      ) : null}
    </View>
  );
}
