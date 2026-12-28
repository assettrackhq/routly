import type { Href } from 'expo-router';
import { useAccess } from '@/api/access';
import type { Action } from '@/api/schema';
import { dashboardsHref } from '@/dashboards/nav';
import { go } from '@/flows/go';
import { to } from '@/navigation/routes';
import type { SFSymbol } from '@/ui';
import { Group, ListRow, Page } from '@/ui';

const ENTRIES: {
  name: string;
  title: string;
  subtitle: string;
  icon: SFSymbol;
  href: Href;
  action?: Action;
}[] = [
  {
    name: 'alertRules',
    title: 'Alert rules',
    subtitle: 'Read-only rules and firings; changed in the console',
    icon: 'bell.badge.fill',
    href: to('alertRules'),
    action: 'alerts.read',
  },
  {
    name: 'sensorTemplates',
    title: 'Sensor templates',
    subtitle: 'Read-only templates; changed in the console',
    icon: 'square.stack.3d.up',
    href: to('sensorTemplates'),
  },
  {
    name: 'recordSearch',
    title: 'Search records',
    subtitle: 'Units, events, media, drivers and Saved Reports',
    icon: 'magnifyingglass',
    href: to('recordSearch'),
  },
  {
    name: 'zones',
    title: 'Zones',
    subtitle: 'Geofences, what they cover and who visited',
    icon: 'mappin.and.ellipse',
    href: to('zones'),
  },
  {
    name: 'unitGroups',
    title: 'Unit groups',
    subtitle: 'Members, fleet imports and the lists they cover',
    icon: 'rectangle.3.group',
    href: to('unitGroups'),
  },
  {
    name: 'unitImport',
    title: 'Import units',
    subtitle: 'Preview a spreadsheet before changing the fleet',
    icon: 'square.and.arrow.down',
    href: to('unitImport'),
    action: 'settings.write',
  },
  {
    name: 'deletedUnits',
    title: 'Deleted units',
    subtitle: 'Restore units removed from the fleet',
    icon: 'trash',
    href: to('deletedUnits'),
    action: 'settings.write',
  },
  {
    name: 'walls',
    title: 'Live walls',
    subtitle: 'Open and arrange your saved multi-camera walls',
    icon: 'rectangle.grid.2x2',
    href: to('moreWalls'),
  },
  {
    name: 'drivers',
    title: 'Drivers',
    subtitle: 'People and the vehicles assigned to them',
    icon: 'person.2',
    href: to('drivers'),
  },
  {
    name: 'tachograph',
    title: 'Tachograph',
    subtitle: 'Upcoming vehicle-unit and driver-card downloads',
    icon: 'calendar.badge.clock',
    href: to('tachograph'),
    action: 'tacho.read',
  },
  {
    name: 'tachoFiles',
    title: 'Tachograph files',
    subtitle: 'Originals kept, completeness and signature',
    icon: 'doc.text',
    href: to('tachoFiles'),
    action: 'tacho.read',
  },
  {
    name: 'tachoSync',
    title: 'TachoSync',
    subtitle: 'Import status; linking stays in the console',
    icon: 'arrow.down.circle',
    href: to('tachoSync'),
    action: 'tacho.read',
  },
  {
    name: 'tachoExport',
    title: 'Export tachograph evidence',
    subtitle: 'Originals over a period as one zip, with what is missing',
    icon: 'doc.zipper',
    href: to('tachoExport'),
    action: 'tacho.export',
  },
  {
    name: 'tachoTracking',
    title: 'Unit tracking',
    subtitle: 'Start tracking a vehicle unit from a day, or stop',
    icon: 'calendar.badge.clock',
    href: to('tachoTracking'),
    action: 'tacho.upload',
  },
  {
    name: 'dashboards',
    title: 'Dashboards',
    subtitle: 'Run shared screens with native parameters',
    icon: 'rectangle.grid.2x2',
    href: dashboardsHref,
    action: 'report.run',
  },
  {
    name: 'reports',
    title: 'Reports',
    subtitle: 'Saved reports, periods and exports',
    icon: 'doc.text',
    href: to('reports'),
  },
  {
    name: 'account',
    title: 'Account',
    subtitle: 'Identity, alarm preferences and sign-out',
    icon: 'person.crop.circle',
    href: to('account'),
  },
  {
    name: 'help',
    title: 'Help & About',
    subtitle: 'Documentation, support, version and legal notices',
    icon: 'questionmark.circle',
    href: to('help'),
  },
];

export default function More() {
  const access = useAccess();
  // A row is offered only when the install says the action is allowed; a direct link still checks.
  const entries = ENTRIES.filter((entry) => !entry.action || access.can(entry.action));
  return (
    <Page>
      <Group>
        {entries.map((entry) => (
          <ListRow
            key={entry.name}
            title={entry.title}
            subtitle={entry.subtitle}
            icon={entry.icon}
            onPress={go(entry.href)}
          />
        ))}
      </Group>
    </Page>
  );
}
