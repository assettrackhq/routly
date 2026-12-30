// Units a cluster cannot zoom apart, listed so each one is readable and opens its own screen.
import { useEffect, useMemo } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Measurement, Unit } from '@/api/schema';
import { unitsForIds } from '@/map/cluster';
import { GUTTER, RADIUS, SPACE, useTheme } from '@/theme';
import { Tap, Txt, UnitRow } from '@/ui';

export interface ClusterSheetProps {
  ids: string[] | null;
  units: Unit[];
  measurement: Measurement;
  onOpen: (id: string) => void;
  onClose: () => void;
}

export function ClusterSheet({ ids, units, measurement, onOpen, onClose }: ClusterSheetProps) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const members = useMemo(() => (ids ? unitsForIds(ids, units) : []), [ids, units]);
  const empty = Boolean(ids) && members.length === 0;
  useEffect(() => {
    if (empty) onClose();
  }, [empty, onClose]);
  if (!ids || members.length === 0) return null;
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: '#00000055' }}>
        <Pressable
          accessibilityLabel="Close units"
          accessibilityRole="button"
          onPress={onClose}
          style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
        />
        <View
          accessibilityViewIsModal
          style={{
            maxHeight: '80%',
            paddingTop: SPACE.md,
            paddingBottom: SPACE.md + insets.bottom,
            backgroundColor: c.background,
            borderTopLeftRadius: RADIUS.lg,
            borderTopRightRadius: RADIUS.lg,
          }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingHorizontal: GUTTER,
              paddingBottom: SPACE.sm,
            }}
          >
            <Txt face="headline" heading>
              Units together here
            </Txt>
            <Tap label="Close cluster" onPress={onClose}>
              <Txt tone="accent">Close</Txt>
            </Tap>
          </View>
          <ScrollView style={{ flexGrow: 0 }}>
            {members.map((unit) => (
              <UnitRow
                key={unit.id}
                unit={unit}
                units={measurement}
                onPress={() => onOpen(unit.id)}
              />
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
