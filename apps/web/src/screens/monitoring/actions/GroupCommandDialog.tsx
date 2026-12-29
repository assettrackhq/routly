// The check before a template goes to a group, and what became of each unit after it did. The
// lifecycle lives in its hooks; this only chooses the question and its footer.
import type { CommandTemplate } from '@routly/contract';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { m } from '@/paraglide/messages.js';
import { GroupCommandPreflight } from './GroupCommandPreflight';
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
    active: run === null,
    onStale,
  });

  useEffect(() => {
    if (!run || hadRun.current) return;
    hadRun.current = true;
    closeRef.current?.focus();
  }, [run]);

  // Kept through every new check, and gone with the window: the group itself never changes.
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const receivers = check ? [...check.receivesNow, ...check.queued].map((one) => one.unitId) : [];
  const excluded = receivers.filter((id) => removed.has(id));

  return (
    <Modal
      open
      onClose={onClose}
      title={
        run
          ? m.commands_title_group_sent({ command: template.name, group: group.name })
          : template.name
      }
      hint={run ? undefined : group.name}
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
              disabled={receivers.length === excluded.length || busy}
              onClick={() => void send(check, excluded)}
            >
              {busy ? m.common_badge_working() : m.commands_button_send()}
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
            check={check}
            removed={removed}
            onRemoved={setRemoved}
            busy={busy}
            checkError={checkError}
            lost={lost}
            error={error}
          />
        )}
      </div>
    </Modal>
  );
}
