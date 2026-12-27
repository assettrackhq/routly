// A person's connected chat apps. Key managers read everyone's, with the person on every row;
// disconnecting ends the grant, not just the token that happens to be current.
import { useState } from 'react';
import { can } from '@/access';
import { api, type OAuthGrantInfo, type OAuthGrants, useLoad, useSend } from '@/api';
import { Bot } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/feedback';
import { Confirm } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { type Column, DataTable } from '@/components/ui/table';
import { ago, at } from '@/format';
import { m } from '@/paraglide/messages.js';
import type { AccountProps } from '.';

function accessText(access: OAuthGrantInfo['access']) {
  return access === 'write' ? m.account_badge_read_and_change() : m.account_badge_read_only();
}

export function ConnectedAppRows({
  grants,
  everyone = false,
  loading = false,
  onDisconnect,
}: {
  grants: OAuthGrantInfo[];
  everyone?: boolean;
  loading?: boolean;
  onDisconnect: (grant: OAuthGrantInfo) => void;
}) {
  const columns: Column<OAuthGrantInfo>[] = [
    {
      key: 'name',
      header: m.common_term_name(),
      cell: (grant) => (
        <div className="flex flex-col">
          <span className="font-medium">{grant.clientName}</span>
          <span className="text-caption text-muted-foreground">{grant.clientDomain}</span>
          {everyone ? (
            <span className="text-caption text-muted-foreground sm:hidden">
              {grant.person.name}
            </span>
          ) : null}
          <span className="text-caption text-muted-foreground sm:hidden">
            {accessText(grant.access)}
          </span>
        </div>
      ),
    },
    {
      key: 'access',
      header: m.account_table_access(),
      hide: 'sm',
      cell: (grant) => accessText(grant.access),
    },
    {
      key: 'connected',
      header: m.account_table_connected(),
      hide: 'sm',
      cell: (grant) => (
        <span className="text-muted-foreground" title={at(grant.createdAt)}>
          {ago(grant.createdAt)}
        </span>
      ),
    },
    {
      key: 'used',
      header: m.account_table_last_used(),
      hide: 'sm',
      cell: (grant) => (
        <span
          className="text-muted-foreground"
          title={grant.lastUsedAt ? at(grant.lastUsedAt) : undefined}
        >
          {grant.lastUsedAt ? ago(grant.lastUsedAt) : m.account_text_never()}
        </span>
      ),
    },
    ...(everyone
      ? [
          {
            key: 'person',
            header: m.common_term_person(),
            hide: 'sm',
            cell: (grant: OAuthGrantInfo) => grant.person.name,
          } satisfies Column<OAuthGrantInfo>,
        ]
      : []),
    {
      key: 'disconnect',
      header: '',
      className: 'text-right',
      cell: (grant) => (
        <Button variant="ghost" size="sm" onClick={() => onDisconnect(grant)}>
          {m.account_button_disconnect()}
        </Button>
      ),
    },
  ];
  return (
    <DataTable
      rows={grants}
      loading={loading}
      rowsPerSkeleton={2}
      columns={columns}
      empty={
        <EmptyState
          icon={<Bot className="size-5" />}
          title={m.account_empty_no_connected_apps()}
          text={m.account_empty_connected_apps_text()}
        />
      }
    />
  );
}

export function ConnectedAppsSection({ me }: AccountProps) {
  const everyone = can(me, 'keys.write');
  const {
    data,
    error: loadError,
    loading,
    reload,
  } = useLoad<OAuthGrants>(everyone ? '/oauth/grants/all' : '/oauth/grants');
  const { send, error: sendError } = useSend();
  const [disconnecting, setDisconnecting] = useState<OAuthGrantInfo | null>(null);

  async function disconnect() {
    const grant = disconnecting;
    if (!grant) return;
    setDisconnecting(null);
    const done = await send(
      () => api.del<{ ok: boolean }>(`/oauth/grants/${grant.id}`),
      m.account_receipt_app_disconnected({ name: grant.clientName }),
    );
    if (done) reload();
  }

  return (
    <>
      <Problem error={sendError ?? loadError} />
      {data || !loadError ? (
        <ConnectedAppRows
          grants={data?.grants ?? []}
          everyone={everyone}
          loading={loading}
          onDisconnect={setDisconnecting}
        />
      ) : null}
      <Confirm
        open={disconnecting !== null}
        onClose={() => setDisconnecting(null)}
        onConfirm={() => void disconnect()}
        title={m.account_dialog_disconnect_title({ name: disconnecting?.clientName ?? '' })}
        body={m.account_dialog_disconnect_text()}
        verb={m.account_button_disconnect()}
        danger
      />
    </>
  );
}
