import { useEventListener } from 'expo';
import { type PlayerError, useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useMemo, useRef } from 'react';
import { useSession } from '@/api/session';

interface PlayerProps {
  uri: string;
  muted: boolean;
  controls: boolean;
  onPlaying: () => void;
  onStalled: () => void;
  onFailed: (error: PlayerError) => void;
}

export function Player({ uri, muted, controls, onPlaying, onStalled, onFailed }: PlayerProps) {
  const { headers } = useSession();
  const source = useMemo(() => ({ uri, headers }), [uri, headers]);
  const framed = useRef(false);
  const player = useVideoPlayer(source, (ready) => {
    ready.muted = muted;
    ready.play();
  });
  useEffect(() => {
    player.muted = muted;
  }, [player, muted]);
  useEventListener(player, 'statusChange', (change) => {
    if (change.status === 'error') onFailed(change.error ?? { message: '' });
    else if (change.status === 'loading' && framed.current) onStalled();
    else if (change.status === 'readyToPlay' && framed.current) onPlaying();
  });
  useEventListener(player, 'playingChange', ({ isPlaying }) => {
    if (isPlaying && framed.current) onPlaying();
  });
  return (
    <VideoView
      player={player}
      style={{ flex: 1 }}
      nativeControls={controls}
      contentFit={controls ? 'contain' : 'cover'}
      allowsPictureInPicture={controls}
      fullscreenOptions={{ enable: controls }}
      onFirstFrameRender={() => {
        framed.current = true;
        onPlaying();
      }}
    />
  );
}
