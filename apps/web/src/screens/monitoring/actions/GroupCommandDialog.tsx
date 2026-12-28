// The check before a template goes to a group, and what became of each unit after it did. The
// lifecycle lives in its hooks; this only chooses the question and its footer.
import type { CommandTemplate } from '@routly/contract';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { m } from '@/paraglide/messages.js';
import { OutputDialog } from '@/screens/unit/commands/outputs';
import { GroupCommandOutputPreflight, GroupCommandPreflight } from './GroupCommandPreflight';
import { GroupCommandSent } from './GroupCommandSent';
import { useGroupCommandCheck } from './useGroupCommandCheck';
import { useGroupCommandRun } from './useGroupCommandRun';

export function GroupCommandDialog({
  group,
  template,
  onClose,
  onStale,
}: {
  group: { id: string; name: string };
  template: CommandTemplate;
  onClose: () => void;
  /** A 409 means the menu's templates or counts may be old; read them again. */
  onStale?: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const hadRun = useRef(false);
  const { run, freshError, busy, removing, error, lost, queued, settled, send, removeQueued } =
    useGroupCommandRun({ group, template, onStale, closeRef });
  const { check, checkError } = useGroupCommandCheck({
    group,
    template,
    active: run === null && !lost,
    onStale,
  });

  useEffect(() => {
    if (!run || hadRun.current) return;
    hadRun.current = true;
    closeRef.current?.focus();
  }, [run]);

  const sends = check ? check.receivesNow.length + check.queued.length : 0;
  const sendLabel = check ? m.commands_button_send_to({ count: sends }) : m.commands_button_send();
  const title = run
    ? m.commands_title_group_sent({ command: template.name, group: group.name })
    : m.commands_dialog_group_title({ command: template.name, group: group.name });

  if (!run && template.command === 'output.set') {
    const properties = template.properties as { index: number; on: boolean };
    const say = { command: template.name, group: group.name, index: String(properties.index) };
    return (
      <OutputDialog
        name={group.name}
        title={
          properties.on
            ? m.commands_dialog_group_output_on(say)
            : m.commands_dialog_group_output_off(say)
        }
        index={properties.index}
        on={properties.on}
        verb={sendLabel}
        busy={busy}
        ready={Boolean(check) && sends > 0 && !lost}
        error={error}
        onSend={() => void send(check)}
        onClose={onClose}
      >
        <GroupCommandOutputPreflight check={check} checkError={checkError} lost={lost} />
      </OutputDialog>
    );
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      footer={
        run ? (
          <>
            <Button ref={closeRef} variant="ghost" onClick={onClose} data-autofocus>
              {m.common_button_close()}
            </Button>
            {queued.length ? (
              <Button variant="outline" disabled={removing} onClick={() => void removeQueued()}>
                {removing
                  ? m.common_badge_working()
                  : m.commands_button_remove_queued({ count: queued.length })}
              </Button>
            ) : null}
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose} data-autofocus>
              {m.common_button_cancel()}
            </Button>
            <Button
              variant="primary"
              disabled={!check || sends === 0 || busy || lost}
              onClick={() => void send(check)}
            >
              {busy ? m.common_badge_working() : sendLabel}
            </Button>
          </>
        )
      }
    >
      <div className="grid gap-3 text-body">
        {run ? (
          <GroupCommandSent
            template={template}
            run={run}
            lost={lost}
            settled={settled}
            error={error}
            freshError={freshError}
          />
        ) : (
          <GroupCommandPreflight
            template={template}
            check={check}
            checkError={checkError}
            lost={lost}
            error={error}
          />
        )}
      </div>
    </Modal>
  );
}
