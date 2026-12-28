// The selected unit floating over the map: its row opens the unit, and the follow tap is the only
// way following starts or stops.
import { View } from 'react-native';
import type { Measurement, Unit } from '@/api/schema';
import { GUTTER, LIFT, RADIUS, SPACE } from '@/theme';
import { Glass, Icon, Tap, UnitRow } from '@/ui';
import { Held } from './FleetUnitLink';

export interface SelectedUnitCardProps {
  unit: Unit;
  measurement: Measurement;
  following: boolean;
  onSelect: (id: string) => void;
  onToggleFollow: () => void;
}

export function SelectedUnitCard({
  unit,
  measurement,
  following,
  onSelect,
  onToggleFollow,
}: SelectedUnitCardProps) {
  return (
    <View
      style={{
        position: 'absolute',
        left: GUTTER,
        right: GUTTER,
        top: SPACE.md,
        ...LIFT,
      }}
    >
      <Glass radius={RADIUS.lg}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            paddingRight: SPACE.sm,
          }}
        >
          <View style={{ flex: 1 }}>
            <Held unit={unit} onSelect={onSelect}>
              <UnitRow unit={unit} units={measurement} chosen />
            </Held>
          </View>
          <Tap
            label={following ? `Stop following ${unit.name}` : `Follow ${unit.name}`}
            onPress={onToggleFollow}
          >
            <Icon name="location.fill" size={19} tone={following ? 'accent' : 'muted'} />
          </Tap>
        </View>
      </Glass>
    </View>
  );
}
