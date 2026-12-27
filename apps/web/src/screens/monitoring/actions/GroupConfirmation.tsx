import type { CommandTemplate, CommandTemplateGroupPreview } from '@routly/contract';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Check } from '@/components/ui/field';
import { Input } from '@/components/ui/field/text';
import { m } from '@/paraglide/messages.js';
import { QueueWarning } from '@/screens/unit/commands/QueueWarning';
import { CommandCheck } from './CommandCheck';
import type { CommandTarget } from './GroupSaved';

/** Each target keeps its own queue, identifiers, and typed-name proof. */
export function GroupConfirmation({
  template,
  preview,
  targets,
  busy,
  error,
  onSend,
  onBack,
  onClose,
}: {
  template: CommandTemplate;
  preview: CommandTemplateGroupPreview;
  targets: CommandTarget[];
  busy: boolean;
  error: string | null;
  onSend: (removals: Record<string, string[]>) => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [confirmed, setConfirmed] = useState<Record<string, boolean>>({});
  const next = { name: template.command, properties: template.properties ?? {} };
  const named = targets.every((one) => typed[one.unitId]?.trim() === one.unitName.trim());
  const ready =
    (template.command !== 'output.set' || named) &&
    targets.every((one) => one.removalIds.length === 0 || confirmed[one.unitId] === true);
  return (
    <CommandCheck
      title={m.commands_dialog_confirm({ command: template.name, name: preview.group })}
      verb={m.commands_dialog_group_write({ count: targets.length })}
      ready={ready}
      busy={busy}
      error={error}
      onSend={() => onSend(Object.fromEntries(targets.map((one) => [one.unitId, one.removalIds])))}
      onClose={onClose}
    >
      <p>{m.commands_dialog_group_removals()}</p>
      <ul className="grid gap-3">
        {targets.map((one) => (
          <li key={one.unitId} className="grid gap-2">
            <p className="font-medium text-foreground">{one.unitName}</p>
            <QueueWarning queue={one.queue} error={null} next={next} displaced={one.removalIds} />
            <Check
              label={m.commands_field_queue_removal_agreement()}
              checked={one.removalIds.length === 0 || confirmed[one.unitId] === true}
              disabled={one.removalIds.length === 0}
              onChange={(value) => setConfirmed({ ...confirmed, [one.unitId]: value })}
            />
            {template.command === 'output.set' ? (
              <Input
                aria-label={m.commands_field_type_name({ name: one.unitName })}
                value={typed[one.unitId] ?? ''}
                onChange={(e) => setTyped({ ...typed, [one.unitId]: e.currentTarget.value })}
                autoComplete="off"
                spellCheck={false}
              />
            ) : null}
          </li>
        ))}
      </ul>
      <Button variant="ghost" size="sm" onClick={onBack}>
        {m.common_button_back()}
      </Button>
    </CommandCheck>
  );
}
