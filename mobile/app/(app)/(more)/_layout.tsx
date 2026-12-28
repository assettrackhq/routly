import { Stack } from 'expo-router';
import { ColdLinkBack } from '@/navigation/ColdLinkBack';
import { to } from '@/navigation/routes';
import { useTheme } from '@/theme';
import { stackLook } from '@/ui/stack';

const back = () => <ColdLinkBack fallback={to('more')} />;

export default function MoreStack() {
  const { c } = useTheme();
  return (
    <Stack screenOptions={stackLook(c)}>
      <Stack.Screen name="more/index" options={{ title: 'More', headerLargeTitle: true }} />
      <Stack.Screen name="more/walls" options={{ title: 'Live walls', headerLeft: back }} />
      <Stack.Screen name="more/zones" options={{ title: 'Zones', headerLeft: back }} />
      <Stack.Screen name="more/zone/[id]" options={{ title: 'Zone', headerLeft: back }} />
      <Stack.Screen name="more/zone/new" options={{ title: 'New zone', headerLeft: back }} />
      <Stack.Screen
        name="more/zone-group/new"
        options={{ title: 'New zone group', headerLeft: back }}
      />
      <Stack.Screen
        name="more/zone-group/[id]"
        options={{ title: 'Zone group', headerLeft: back }}
      />
      <Stack.Screen name="more/unit-groups" options={{ title: 'Unit groups', headerLeft: back }} />
      <Stack.Screen
        name="more/unit-group/[id]"
        options={{ title: 'Unit group', headerLeft: back }}
      />
      <Stack.Screen name="more/unit-import" options={{ title: 'Import units', headerLeft: back }} />
      <Stack.Screen
        name="more/deleted-units"
        options={{ title: 'Deleted units', headerLeft: back }}
      />
      <Stack.Screen name="more/drivers" options={{ title: 'Drivers', headerLeft: back }} />
      <Stack.Screen name="more/alert-rules" options={{ title: 'Alert rules', headerLeft: back }} />
      <Stack.Screen
        name="more/alert-rule/[id]"
        options={{ title: 'Alert rule', headerLeft: back }}
      />
      <Stack.Screen
        name="more/sensor-templates"
        options={{ title: 'Sensor templates', headerLeft: back }}
      />
      <Stack.Screen
        name="more/sensor-template/[id]"
        options={{ title: 'Sensor template', headerLeft: back }}
      />
      <Stack.Screen name="more/driver/[id]" options={{ title: 'Driver', headerLeft: back }} />
      <Stack.Screen name="more/finding" options={{ title: 'Search records', headerLeft: back }} />
      <Stack.Screen name="more/help" options={{ title: 'Help & About', headerLeft: back }} />
      <Stack.Screen name="more/about" options={{ title: 'Legal notice', headerLeft: back }} />
      <Stack.Screen name="more/tacho" options={{ title: 'Tachograph', headerLeft: back }} />
      <Stack.Screen
        name="more/tacho-due/[subject]/[id]"
        options={{ title: 'Download due', headerLeft: back }}
      />
      <Stack.Screen
        name="more/tacho-files"
        options={{ title: 'Tachograph files', headerLeft: back }}
      />
      <Stack.Screen
        name="more/tacho-file/[id]"
        options={{ title: 'Tachograph file', headerLeft: back }}
      />
      <Stack.Screen
        name="more/tacho-compliance/[id]"
        options={{ title: 'Compliance', headerLeft: back }}
      />
      <Stack.Screen name="more/tacho-sync" options={{ title: 'TachoSync', headerLeft: back }} />
      <Stack.Screen
        name="more/export"
        options={{ title: 'Export tachograph evidence', headerLeft: back }}
      />
      <Stack.Screen name="more/track" options={{ title: 'Unit tracking', headerLeft: back }} />
      <Stack.Screen name="more/reports" options={{ title: 'Reports', headerLeft: back }} />
      <Stack.Screen name="more/report/[id]" options={{ title: 'Report', headerLeft: back }} />
      <Stack.Screen name="more/dashboards" options={{ title: 'Dashboards', headerLeft: back }} />
      <Stack.Screen name="more/dashboard/[id]" options={{ title: 'Dashboard', headerLeft: back }} />
      <Stack.Screen name="more/account" options={{ title: 'Account', headerLeft: back }} />
      <Stack.Screen
        name="more/notifications"
        options={{ title: 'Notifications', headerLeft: back }}
      />
      <Stack.Screen name="more/profile" options={{ title: 'Profile', headerLeft: back }} />
      <Stack.Screen name="more/password" options={{ title: 'Password', headerLeft: back }} />
      <Stack.Screen name="more/email" options={{ title: 'Email', headerLeft: back }} />
      <Stack.Screen name="more/units" options={{ title: 'Units', headerLeft: back }} />
      <Stack.Screen name="more/appearance" options={{ title: 'Appearance', headerLeft: back }} />
    </Stack>
  );
}
