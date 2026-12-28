// One sent group command: what it carries, a lost-answer warning while a unit still waits, and
// each unit's outcome in the status table.
import type { CommandTemplate, CommandTemplateRun } from '@routly/contract';
import { Problem, Warning } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';
import { CommandFacts } from './GroupCommandFacts';
import { GroupCommandStatus } from './GroupCommandStatus';
import { readable } from './GroupCommandText';

export function GroupCommandSent({
  template,
  run,
  lost,
  settled,
  error,
  freshError,
}: {
  template: CommandTemplate;
  run: CommandTemplateRun;
  lost: boolean;
  settled: boolean;
  error: string | null;
  freshError: string | null;
}) {
  return (
    <>
      <CommandFacts template={template} />
      {lost && !settled ? <Warning>{m.commands_error_lost()}</Warning> : null}
      <Problem error={error ?? (freshError ? readable(freshError) : null)} />
      <GroupCommandStatus run={run} />
    </>
  );
}
