// One raw message as the device sent it. Every field the contract carries is visible: device and
// server times, kind, position and why it cannot be placed, alarms, parameters and sensor values.
import { memo } from 'react';
import { Pressable, View } from 'react-native';
import type { Message } from '@/api/schema';
import { timeSeconds } from '@/lib/readerTime';
import { GUTTER, SPACE, useTheme } from '@/theme';
import { Txt } from '@/ui';
import { pairsText, positionNote, positionState, positionText } from './model';

export const MessageRow = memo(function MessageRow({
  message,
  zone,
  onOpen,
}: {
  message: Message;
  zone?: string;
  onOpen: (message: Message) => void;
}) {
  const { c } = useTheme();
  const note = positionNote(positionState(message));
  const label = [
    `Message at ${message.timestamp}`,
    `${timeSeconds(message.timestamp, zone)} · ${message.kind ?? 'unknown kind'}`,
    note,
    `Device ${message.timestamp} · Server ${message.receivedAt ?? 'not recorded'}`,
    `Position: ${positionText(message)}`,
    `Alarms: ${message.alarms.length > 0 ? message.alarms.join(', ') : 'None'}`,
    `Parameters: ${pairsText(message.params)}`,
    `Sensors: ${pairsText(message.sensors)}`,
  ]
    .filter(Boolean)
    .join('. ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Open replay at this time"
      onPress={() => onOpen(message)}
      style={({ pressed }) => ({
        marginHorizontal: GUTTER,
        padding: SPACE.md,
        gap: SPACE.xs,
        backgroundColor: pressed ? c.subtle : 'transparent',
        borderRadius: 8,
      })}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: SPACE.sm }}>
        <Txt face="subhead" weight="600" tabular>
          {`${timeSeconds(message.timestamp, zone)} · ${message.kind ?? 'unknown kind'}`}
        </Txt>
        {note ? (
          <Txt face="caption" tone="muted" numberOfLines={1}>
            {note}
          </Txt>
        ) : null}
      </View>
      <Txt face="caption" tone="muted" tabular>
        {`Device ${message.timestamp} · Server ${message.receivedAt ?? 'not recorded'}`}
      </Txt>
      <Txt face="footnote" tone={note ? 'muted' : undefined}>
        {`Position: ${positionText(message)}`}
      </Txt>
      <Txt face="footnote" tone="muted">
        {`Alarms: ${message.alarms.length > 0 ? message.alarms.join(', ') : 'None'}`}
      </Txt>
      <Txt face="footnote" tone="muted">
        {`Parameters: ${pairsText(message.params)}`}
      </Txt>
      <Txt face="footnote" tone="muted">
        {`Sensors: ${pairsText(message.sensors)}`}
      </Txt>
    </Pressable>
  );
});
