// Picking one of a set: segments when the set is short and fixed, capsules when it is neither.
import { useRef } from 'react';
import {
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  type StyleProp,
  useWindowDimensions,
  View,
  type ViewStyle,
} from 'react-native';
import { feel } from '@/lib/feel';
import { ACCESSIBLE_SCALE, GUTTER, RADIUS, SPACE, THUMB, TOUCH, useTheme } from '@/theme';
import { Txt } from './base';

export interface Choice<T extends string> {
  value: T;
  label: string;
}

/**
 * UISegmentedControl: one choice always stands, and the chosen one is a raised card on a filled
 * track. This is the shape for a short fixed set — a filter with four states, a unit's tabs. At
 * accessibility text sizes a row of four cannot hold its words, so the segments stack instead.
 */
export function Segments<T extends string>({
  choices,
  chosen,
  onChoose,
  label,
  style,
}: {
  choices: Choice<T>[];
  chosen: T;
  onChoose: (value: T) => void;
  label?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { c } = useTheme();
  const stacked = useWindowDimensions().fontScale >= ACCESSIBLE_SCALE;
  return (
    <View
      accessibilityLabel={label}
      style={[
        {
          flexDirection: stacked ? 'column' : 'row',
          backgroundColor: c.subtle,
          borderRadius: RADIUS.sm + 1,
          borderCurve: 'continuous',
          padding: 2,
        },
        style,
      ]}
    >
      {choices.map((choice) => {
        const on = choice.value === chosen;
        return (
          <Pressable
            key={choice.value}
            accessibilityRole="button"
            accessibilityLabel={label ? `${label}, ${choice.label}` : undefined}
            accessibilityState={{ selected: on }}
            hitSlop={{ top: SPACE.sm, bottom: SPACE.sm }}
            onPress={() => {
              if (!on) feel.select();
              onChoose(choice.value);
            }}
            style={({ pressed }) => [
              {
                flex: stacked ? undefined : 1,
                ...(stacked ? { minHeight: TOUCH, paddingVertical: SPACE.xs } : { height: 30 }),
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: RADIUS.sm - 1,
                borderCurve: 'continuous',
                backgroundColor: on ? c.thumb : 'transparent',
                opacity: pressed ? 0.6 : 1,
              },
              on ? THUMB : null,
            ]}
          >
            <Txt face="footnote" weight={on ? '600' : '500'} numberOfLines={stacked ? 0 : 1}>
              {choice.label}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * The scroller and capsules Chips and MultiChips share. A capsule is 32 tall because a row of
 * 44-tall ones reads as a row of buttons; the target is grown back to 44 with hitSlop, which is
 * what the guidelines ask for — the target, not the paint.
 */
function CapsuleRow<T extends string>({
  choices,
  isChosen,
  onPress,
  label,
  scrollToChosen = false,
}: {
  choices: Choice<T>[];
  isChosen: (value: T) => boolean;
  onPress: (value: T, on: boolean) => void;
  label?: string;
  scrollToChosen?: boolean;
}) {
  const { c } = useTheme();
  const row = useRef<ScrollViewInstance>(null);
  const shown = useRef(false);
  return (
    <ScrollView
      ref={row}
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityLabel={label}
      contentContainerStyle={{ gap: SPACE.sm, paddingHorizontal: GUTTER }}
    >
      {choices.map((choice) => {
        const on = isChosen(choice.value);
        return (
          <Pressable
            key={choice.value}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            hitSlop={{ top: SPACE.sm, bottom: SPACE.sm }}
            onLayout={(event) => {
              // A preset choice far along the row starts on screen, once; later taps leave it be.
              if (!scrollToChosen || !on || shown.current) return;
              shown.current = true;
              const x = Math.max(0, event.nativeEvent.layout.x - GUTTER);
              row.current?.scrollTo({ x, animated: false });
            }}
            onPress={() => {
              feel.select();
              onPress(choice.value, on);
            }}
            style={({ pressed }) => ({
              backgroundColor: on ? c.accent : c.subtle,
              borderRadius: RADIUS.pill,
              height: 32,
              justifyContent: 'center',
              paddingHorizontal: SPACE.md,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <Txt
              face="footnote"
              weight="600"
              style={{ color: on ? c.accentForeground : c.foreground }}
            >
              {choice.label}
            </Txt>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/**
 * One scrolling row of capsules, where a second tap on the chosen one clears it. For a set too
 * long or too open-ended to be segments — a fortnight of days, a list of groups.
 */
export function Chips<T extends string>({
  choices,
  chosen,
  onChoose,
  label,
}: {
  choices: Choice<T>[];
  chosen: T | null;
  onChoose: (value: T | null) => void;
  label?: string;
}) {
  return (
    <CapsuleRow
      choices={choices}
      label={label}
      scrollToChosen
      isChosen={(value) => value === chosen}
      onPress={(value, on) => onChoose(on ? null : value)}
    />
  );
}

/**
 * The same row where any number of capsules stand, for the sensors drawn together over one trip.
 * A tap toggles its capsule; several chosen ones can sit side by side.
 */
export function MultiChips<T extends string>({
  choices,
  chosen,
  onToggle,
  label,
}: {
  choices: Choice<T>[];
  chosen: readonly T[];
  onToggle: (value: T) => void;
  label?: string;
}) {
  return (
    <CapsuleRow
      choices={choices}
      label={label}
      isChosen={(value) => chosen.includes(value)}
      onPress={(value) => onToggle(value)}
    />
  );
}
