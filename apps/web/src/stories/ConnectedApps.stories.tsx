// Account's Connected apps as a person sees it and as a key manager sees the whole organisation.
import type { Meta, StoryObj } from '@storybook/react-vite';
import { RowSection } from '@/components/ui/setting-rows';
import { HOUR, MIN } from '@/mock/fixtures/time';
import { m } from '@/paraglide/messages.js';
import { ConnectedAppRows } from '@/screens/account/connectedApps';

function timeAgo(milliseconds: number) {
  return new Date(Date.now() - milliseconds).toISOString();
}

const grants = [
  {
    id: 'storybook-grant-chat',
    clientName: 'Example Chat',
    clientDomain: 'chat.example.com',
    person: { id: 'storybook-kim', name: 'Kim Fleet' },
    access: 'write' as const,
    createdAt: timeAgo(5 * 24 * HOUR),
    lastUsedAt: timeAgo(2 * MIN),
  },
  {
    id: 'storybook-grant-assistant',
    clientName: 'Fleet Assistant',
    clientDomain: 'assistant.example.com',
    person: { id: 'storybook-dana', name: 'Dana Dispatcher' },
    access: 'read' as const,
    createdAt: timeAgo(12 * 24 * HOUR),
    lastUsedAt: null,
  },
];

const meta: Meta<typeof ConnectedAppRows> = {
  title: 'Console/Connected apps',
  component: ConnectedAppRows,
  decorators: [
    (Story) => (
      <RowSection title={m.account_panel_connected_apps()}>
        <Story />
      </RowSection>
    ),
  ],
  args: {
    grants: grants.filter((grant) => grant.person.id === 'storybook-kim'),
    onDisconnect: () => {},
  },
};
export default meta;

type Story = StoryObj<typeof ConnectedAppRows>;

export const Own: Story = {};
export const Everyone: Story = { args: { grants, everyone: true } };
export const Empty: Story = { args: { grants: [] } };
