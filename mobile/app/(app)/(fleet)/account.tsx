// Who is signed in, where to change their alarm choices, and the way out.

import { AccountSecurity } from '@/account/AccountSecurity';
import { useSession } from '@/api/session';
import { ROLE_LABEL } from '@/domain/meta';
import { go } from '@/flows/go';
import { to } from '@/navigation/routes';
import { ask, Group, ListRow, Page } from '@/ui';

export default function Account() {
  const { me, base, signOut } = useSession();
  const theme = me?.appearance?.theme ?? 'system';
  const themeLabel = theme === 'system' ? 'System' : theme === 'dark' ? 'Dark' : 'Light';

  const leave = () =>
    ask('Sign out of this install?', [{ label: 'Sign out', destructive: true }], (at) => {
      if (at === 0) void signOut();
    });

  return (
    <Page>
      <Group>
        <ListRow
          title={me?.name ?? 'Signed in'}
          subtitle={me?.email}
          icon="person.crop.circle.fill"
          iconTone="info"
          value={me ? ROLE_LABEL[me.role] : undefined}
          chevron={false}
        />
        <ListRow
          title="Install"
          value={base.replace(/^https?:\/\//, '')}
          chevron={false}
          lines={1}
        />
      </Group>
      <Group title="You">
        <ListRow
          title="Profile"
          subtitle="First and last name"
          icon="person"
          onPress={go(to('profile'))}
        />
        <ListRow
          title="Password"
          subtitle="Change the password you sign in with"
          icon="lock"
          onPress={go(to('password'))}
        />
        <ListRow
          title="Email address"
          subtitle="Change the address you sign in with"
          icon="envelope"
          onPress={go(to('email'))}
        />
        <ListRow
          title="Units"
          subtitle="Speed, distance, volume and temperature"
          icon="ruler"
          onPress={go(to('units'))}
        />
        <ListRow
          title="Appearance"
          value={themeLabel}
          icon="paintbrush"
          onPress={go(to('appearance'))}
        />
      </Group>
      <Group title="Alarms">
        <ListRow
          title="Notifications"
          subtitle="Severity, event types, groups, quiet hours and mutes"
          icon="bell"
          onPress={go(to('notifications'))}
        />
      </Group>
      <AccountSecurity />
      <Group>
        <ListRow title="Sign out" tone="danger" onPress={leave} chevron={false} />
      </Group>
    </Page>
  );
}
