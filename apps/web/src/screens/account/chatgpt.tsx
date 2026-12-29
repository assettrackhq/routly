// A person's own ChatGPT plan, as Account shows it: whether it is connected, the account and
// workspace it belongs to, a link to the plan's usage settings, and Disconnect with OpenAI's
// answer. Tokens never reach this screen.
import { useState } from 'react';
import {
  api,
  type ChatGptConnection,
  type ChatGptDisconnected,
  say,
  useLoad,
  useSend,
} from '@/api';
import { POLL_MS } from '@/api/rhythm';
import { Bot, Plug, Power, SquareArrowOutUpRight } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Confirm } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { ActionRow, RowSection, ValueRow } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';
import type { AccountProps } from '.';

export function ChatGptSection(_: AccountProps) {
  /// Polling picks up a CLI connection the person completes in another window, and a disconnect
  /// made elsewhere, without having to reopen settings.
  const {
    data,
    error: loadError,
    loading,
    reload,
  } = useLoad<ChatGptConnection>('/ask-panel/connection', POLL_MS.live);
  const { send, error: sendError, clear } = useSend();
  const [confirming, setConfirming] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);

  async function disconnect() {
    setConfirming(false);
    clear();
    setUnconfirmed(false);
    const done = await send(() => api.del<ChatGptDisconnected>('/ask-panel/connection'));
    if (!done) return;
    setUnconfirmed(!done.revoked);
    say(
      done.revoked
        ? m.assistant_receipt_disconnected()
        : m.assistant_receipt_disconnected_unconfirmed(),
    );
    reload();
  }

  const connected = data?.connected === true;
  return (
    <RowSection title={m.assistant_panel_connection()}>
      <Problem error={sendError ?? loadError} />
      {loading ? (
        <p role="status" className="px-4 pb-2 text-label text-muted-foreground">
          {m.assistant_text_connection_loading()}
        </p>
      ) : null}
      {data && !connected ? (
        <p className="px-4 pb-2 text-label text-muted-foreground">
          {data.canConnect
            ? m.assistant_text_connect_hint({ command: 'routly chatgpt connect' })
            : m.assistant_text_connect_unavailable()}
        </p>
      ) : null}
      {data ? (
        <>
          <ValueRow
            icon={Bot}
            label={m.common_term_status()}
            value={
              connected ? (
                <Badge tone="success">{m.assistant_badge_connected()}</Badge>
              ) : (
                <Badge>{m.assistant_badge_not_connected()}</Badge>
              )
            }
          />
          {connected && data.account ? (
            <ValueRow icon={Plug} label={m.common_term_account()} value={data.account} />
          ) : null}
          {connected && data.workspace ? (
            <ValueRow icon={Plug} label={m.assistant_term_workspace()} value={data.workspace} />
          ) : null}
          {connected && data.model ? (
            <ValueRow icon={Plug} label={m.common_term_model()} value={data.model} />
          ) : null}
          {connected ? (
            <>
              <ValueRow
                icon={SquareArrowOutUpRight}
                label={m.assistant_term_plan_usage()}
                value={
                  <a
                    href={data.usageUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-accent hover:underline"
                  >
                    {m.assistant_button_view_usage()}
                    <SquareArrowOutUpRight className="size-3.5" />
                  </a>
                }
              />
              <ActionRow
                icon={Power}
                label={m.account_button_disconnect()}
                onClick={() => setConfirming(true)}
                danger
              />
            </>
          ) : null}
        </>
      ) : null}
      {unconfirmed ? (
        <p role="status" className="px-4 pb-2 text-label text-muted-foreground">
          {m.assistant_receipt_disconnected_unconfirmed()}
        </p>
      ) : null}
      <Confirm
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => void disconnect()}
        title={m.assistant_dialog_disconnect_title()}
        body={m.assistant_dialog_disconnect_text()}
        verb={m.account_button_disconnect()}
        danger
      />
    </RowSection>
  );
}
