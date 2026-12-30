// The check before a template goes to a group, and its one question. A successful send closes at
// once; a failed or lost one stays here with its feedback so it can be retried.
import type { GroupCommandTemplate } from '@routly/contract';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Check } from '@/components/ui/field';
import { Modal } from '@/components/ui/modal';
import { m } from '@/paraglide/messages.js';
import { GroupCommandPreflight } from './GroupCommandPreflight';
import { commandTitle } from './GroupCommandText';
import { useGroupCommandCheck } from './useGroupCommandCheck';
import { queuedRemovals, useGroupCommandRun } from './useGroupCommandRun';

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
  const receivers = check ? [...check.receivesNow, ...check.queued] : [];
  const members = [...receivers, ...(check?.refused ?? [])];
  const excluded = members.filter((one) => removed.has(one.unitId)).map((one) => one.unitId);
  const included = receivers.filter((one) => !removed.has(one.unitId));
  const effects = new Map(included.map((one) => [one.unitId, queuedRemovals(one)]));
  const affected = included.filter((one) => effects.get(one.unitId)?.length);
  const count = Array.from(effects.values()).reduce((sum, ids) => sum + ids.length, 0);
  // A refresh may swap one queued command for another without changing the count.
  const signature = JSON.stringify(affected.map((one) => [one.unitId, effects.get(one.unitId)]));
  const [approval, setApproval] = useState<string | null>(null);
  if (approval !== null && approval !== signature) setApproval(null);
  const disabled = !included.length || busy || (count > 0 && approval !== signature);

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
            disabled={disabled}
            onClick={() => {
              if (disabled) return;
              const expected = Object.fromEntries(
                members.map((one) => [one.unitId, effects.get(one.unitId) ?? []]),
              );
              void send(check, excluded, expected);
            }}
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
        {count > 0 && (
          <Check
            checked={approval === signature}
            disabled={busy}
            onChange={(next) => setApproval(next ? signature : null)}
            label={
              <span className="min-w-0 wrap-anywhere">
                {m.commands_field_confirm_queue({
                  count,
                  units: affected.map((one) => one.unitName).join(', '),
                })}
              </span>
            }
          />
        )}
      </div>
    </Modal>
  );
}
