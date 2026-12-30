// The question before a saved command goes to one unit, and what became of it. Closed while the
// command is on its way, it tells the outcome in a receipt.
import type { CommandTemplate } from '@routly/contract';
import { useEffect, useRef } from 'react';
import { say, type Unit, useSend } from '@/api';
import { Warning } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';
import { COMMAND_LABEL, carried } from '@/screens/unit/commands/meta';
import { OutputDialog } from '@/screens/unit/commands/outputs';
import { QueueWarning, removalsNamed, useQueue } from '@/screens/unit/commands/QueueWarning';
import { CommandCheck } from './CommandCheck';
import { runSaved } from './run';

export function SavedCommand({
  unit,
  template,
  from,
  onRun,
  onClose,
}: {
  unit: Unit;
  template: CommandTemplate;
  /** The button it was asked from, which gets the focus back. */
  from: HTMLElement | null;
  /** The server has answered, whatever it said: the history may hold a new row. */
  onRun: () => void;
  onClose: () => void;
}) {
  const { send, busy, error } = useSend();
  const next = { name: template.command, properties: template.properties ?? {} };
  const { queue, error: queueError, refresh } = useQueue(unit.id);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  /** What is said once the question is closed, when nothing on screen tells which command it was. */
  const named = (text: string) => `${template.name}, ${unit.name}: ${text}`;
  const close = () => {
    onClose();
    // After the dialog has left, since the page behind it takes no focus until then.
    requestAnimationFrame(() => from?.focus());
  };
  const confirm = async () => {
    if (!queue) return false;
    const state = await send(async () => {
      try {
        return await runSaved(unit.id, template, removalsNamed(queue, next));
      } catch (failed) {
        // Closed meanwhile: there is no dialog left to say it in, and it was asked for.
        if (!open.current) say(named((failed as Error).message), { failed: true });
        throw failed;
      } finally {
        refresh();
        onRun();
      }
    });
    if (state === undefined) return false;
    const text = state === 'queued' ? m.commands_receipt_queued() : m.commands_receipt_sent();
    say(open.current ? text : named(text));
    return open.current;
  };
  const finish = async () => {
    if (await confirm()) close();
  };
  const ask = {
    busy,
    error,
    ready: queue !== null,
    onSend: () => void finish(),
    onClose: close,
  };
  const warning = <QueueWarning queue={queue} error={queueError} next={next} />;

  if (template.command === 'output.set')
    // An output can stop a vehicle, saved or not: it asks for the unit's name, as its page does.
    return (
      <OutputDialog
        name={unit.name}
        connected={unit.connected}
        movingSpeed={unit.position.speed ?? 0}
        {...(template.properties as { index: number; on: boolean })}
        {...ask}
      >
        {warning}
      </OutputDialog>
    );
  const values = carried(next);
  const same = template.command === 'custom' && values === template.name;
  return (
    <CommandCheck
      title={m.commands_dialog_confirm({
        command: same ? COMMAND_LABEL.custom() : template.name,
        name: unit.name,
      })}
      text={same ? '' : COMMAND_LABEL[template.command]()}
      values={values}
      verb={unit.connected ? m.commands_button_send() : m.commands_button_queue()}
      {...ask}
    >
      {unit.connected ? null : <Warning>{m.commands_dialog_offline({ name: unit.name })}</Warning>}
      {warning}
    </CommandCheck>
  );
}
