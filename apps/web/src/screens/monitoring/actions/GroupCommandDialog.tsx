// The check before a template goes to a group, and its one question. A successful send closes at
// once; a failed or lost one stays here with its feedback so it can be retried.
import type { GroupCommandTemplate } from '@routly/contract';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { m } from '@/paraglide/messages.js';
import { GroupCommandPreflight } from './GroupCommandPreflight';
import { commandTitle } from './GroupCommandText';
import { useGroupCommandCheck } from './useGroupCommandCheck';
import { useGroupCommandRun } from './useGroupCommandRun';

export function GroupCommandDialog({
  group,
  template,
  onClose,
  onStale,
}: {
  group: { id: string; name: string };
  template: Omit<GroupCommandTemplate, 'canTake'>;
  onClose: () => void;
  /** A 409 means the menu's templates or counts may be old; read them again. */
  onStale?: () => void;
}) {
  const { busy, error, lost, send } = useGroupCommandRun({
    group,
    template,
    onStale,
    onClose,
  });
  const { check, checkError } = useGroupCommandCheck({ group, template, active: true, onStale });

  // Kept through every new check, and gone with the window: the group itself never changes.
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const receivers = check ? [...check.receivesNow, ...check.queued].map((one) => one.unitId) : [];
  const excluded = receivers.filter((id) => removed.has(id));

  return (
    <Modal
      open
      onClose={onClose}
      title={commandTitle(template)}
      titleClassName={
        template.command === 'custom' && !template.mixed
          ? 'font-mono whitespace-pre-wrap wrap-anywhere'
          : undefined
      }
      hint={group.name}
      footer={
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
      }
    >
      <div className="grid gap-3 text-body">
        <GroupCommandPreflight
          check={check}
          removed={removed}
          onRemoved={setRemoved}
          busy={busy}
          checkError={checkError}
          lost={lost}
          error={error}
        />
      </div>
    </Modal>
  );
}
