import { useState } from 'react';
import { Switch } from 'react-native';
import { ListRow } from '@/ui';
import type { SharePreferences } from './share';

/** Rows a group spreads directly so each keeps its own separator. */
export function useShareOptions({
  busy,
  onShare,
}: {
  busy: boolean;
  onShare: (preferences: SharePreferences) => void;
}) {
  const [map, setMap] = useState(false);
  const [sensors, setSensors] = useState(false);
  return [
    <ListRow
      key="route"
      title="Share route"
      subtitle="Include the unit's route over the files' time"
      trailing={
        <Switch
          accessibilityLabel="Share route"
          value={map}
          onValueChange={setMap}
          disabled={busy}
        />
      }
      chevron={false}
    />,
    <ListRow
      key="sensors"
      title="Share sensor charts"
      subtitle="Include the sensor charts over the files' time"
      trailing={
        <Switch
          accessibilityLabel="Share sensor charts"
          value={sensors}
          onValueChange={setSensors}
          disabled={busy}
        />
      }
      chevron={false}
    />,
    <ListRow
      key="link"
      title="Share a link"
      subtitle="Choose how long the link stays open"
      icon="link"
      iconTone="info"
      onPress={busy ? undefined : () => onShare({ map, sensors })}
    />,
  ];
}
