// A unit's surface wherever it appears: a tap opens the unit, a long press offers the rest, and a
// selection is shared with the map without opening Live or Track.
import type { Href } from 'expo-router';
import type { ReactElement } from 'react';
import { Pressable } from 'react-native';
import type { Unit } from '@/api/schema';
import { go } from '@/flows/go';
import { type MenuItem, MenuLink } from '@/ui';

export const unitHref = (id: string): Href => ({ pathname: '/unit/[id]', params: { id } });

const unitMenu = (id: string): MenuItem[] => [
  {
    title: 'Live',
    icon: 'video.fill',
    onPress: go({ pathname: '/unit/[id]/live', params: { id } }),
  },
  {
    title: 'Trips',
    icon: 'point.topleft.down.to.point.bottomright.curvepath',
    onPress: go({ pathname: '/unit/[id]/track', params: { id } }),
  },
  {
    title: 'Find a moment',
    icon: 'scope',
    onPress: go({ pathname: '/find', params: { unit: id } }),
  },
  {
    title: 'Settings',
    icon: 'gearshape',
    onPress: go({ pathname: '/unit/[id]/settings', params: { id } }),
  },
];

/** A unit's surface, whichever it is: the link opens the unit on a tap and offers the rest on a long press. */
export function Held({
  unit,
  onSelect,
  children,
}: {
  unit: Unit;
  onSelect?: (id: string) => void;
  children: ReactElement;
}) {
  return (
    <MenuLink href={unitHref(unit.id)} items={unitMenu(unit.id)}>
      {/* No explicit label here: React Native reads the child row's text, which carries the
          plate, status, camera warning and last-seen figure an explicit label would hide. */}
      <Pressable onPress={onSelect ? () => onSelect(unit.id) : undefined}>{children}</Pressable>
    </MenuLink>
  );
}
