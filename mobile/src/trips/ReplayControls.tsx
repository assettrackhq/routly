// The replay controls: play, pause, seek, 1×/2×, follow and step, above the cursor's own facts.
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import type { Measurement } from '@/api/schema';
import { timeSeconds } from '@/lib/readerTime';
import { GUTTER, RADIUS, SPACE, TOUCH, useTheme } from '@/theme';
import { Button, Card, Segments, Txt } from '@/ui';
import {
  atFraction,
  fractionAt,
  type ReplayClock,
  type ReplayFrame,
  type ReplayReading,
  type ReplaySpeed,
  type ReplayWindow,
  windowRange,
} from './replay';
import { pointFacts } from './replayText';

const SPEEDS: Array<{ value: '1' | '2'; label: string }> = [
  { value: '1', label: '1×' },
  { value: '2', label: '2×' },
];

function SeekBar({
  fraction,
  valueText,
  onSeek,
  onStep,
}: {
  fraction: number;
  valueText: string;
  onSeek: (fraction: number) => void;
  onStep: (direction: -1 | 1) => void;
}) {
  const { c } = useTheme();
  const [width, setWidth] = useState(0);
  const pick = (x: number) => {
    if (width > 0) onSeek(Math.min(Math.max(x / width, 0), 1));
  };
  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="Replay position"
      accessibilityValue={{ text: valueText }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(event) =>
        onStep(event.nativeEvent.actionName === 'increment' ? 1 : -1)
      }
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={{ minHeight: TOUCH, justifyContent: 'center' }}
    >
      <Pressable
        onPress={(event) => pick(event.nativeEvent.locationX)}
        style={{ minHeight: TOUCH, justifyContent: 'center' }}
      >
        <View
          style={{
            height: 4,
            borderRadius: RADIUS.pill,
            backgroundColor: c.subtle,
            overflow: 'hidden',
          }}
        >
          <View
            style={{
              width: `${Math.round(Math.min(Math.max(fraction, 0), 1) * 100)}%`,
              height: 4,
              backgroundColor: c.accent,
            }}
          />
        </View>
      </Pressable>
    </View>
  );
}

export interface ReplayControlsProps {
  window: ReplayWindow;
  zone?: string;
  units: Measurement;
  clock: ReplayClock;
  frames: ReplayFrame[];
  reading: ReplayReading;
  follow: boolean;
  onToggle: () => void;
  onSeek: (at: number) => void;
  onSpeed: (speed: ReplaySpeed) => void;
  onSkip: (direction: -1 | 1) => void;
  onFollow: (on: boolean) => void;
}

export function ReplayControls({
  window,
  zone,
  units,
  clock,
  frames,
  reading,
  follow,
  onToggle,
  onSeek,
  onSpeed,
  onSkip,
  onFollow,
}: ReplayControlsProps) {
  const empty = frames.length === 0;
  const clockText = timeSeconds(new Date(clock.at).toISOString(), zone);
  const facts = reading.point ? pointFacts(reading.point, zone, units) : null;
  const noReading = `No reading at ${clockText}.`;
  return (
    <View style={{ paddingHorizontal: GUTTER, gap: SPACE.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}>
        <Button
          label={clock.playing ? 'Pause' : 'Play'}
          kind="tinted"
          disabled={empty}
          onPress={onToggle}
        />
        <Button label="Previous point" kind="plain" disabled={empty} onPress={() => onSkip(-1)} />
        <Button label="Next point" kind="plain" disabled={empty} onPress={() => onSkip(1)} />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}>
        <Segments
          label="Speed"
          choices={SPEEDS}
          chosen={clock.speed === 2 ? '2' : '1'}
          onChoose={(value) => onSpeed(value === '2' ? 2 : 1)}
        />
        <Button
          label={follow ? 'Following' : 'Follow'}
          kind={follow ? 'tinted' : 'plain'}
          onPress={() => onFollow(!follow)}
        />
      </View>
      <SeekBar
        fraction={fractionAt(window, clock.at)}
        valueText={clockText}
        onSeek={(picked) => onSeek(atFraction(window, picked))}
        onStep={onSkip}
      />
      <Txt face="caption" tone="muted" tabular align="center">
        {windowRange(window, zone)}
      </Txt>
      <Card>
        {facts ? (
          <View accessible accessibilityLabel={`${facts.time}, ${facts.position}, ${facts.speed}`}>
            <Txt face="headline" tabular>
              {facts.time}
            </Txt>
            <Txt face="footnote" tone="muted" tabular>
              {facts.position}
            </Txt>
            <Txt face="footnote" tone="muted" tabular>
              {facts.speed}
            </Txt>
          </View>
        ) : (
          <View
            accessible
            accessibilityLabel={reading.gap ? `${noReading} Gap in the record.` : noReading}
          >
            <Txt face="subhead">{noReading}</Txt>
            <Txt face="footnote" tone="muted">
              {reading.gap ? 'Gap in the record.' : 'No returned position at this moment.'}
            </Txt>
          </View>
        )}
      </Card>
    </View>
  );
}
