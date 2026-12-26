// A unit's commands: one button that sends a saved one, and one table of what was sent.
import type { CommandTemplate } from '@routly/contract';
import { useRef, useState } from 'react';
import { can } from '@/access';
import type { Me, Unit } from '@/api';
import { Send, Sliders } from '@/components/icons';
import { Link } from '@/components/nav';
import { Dot } from '@/components/ui/badge';
import { Button, buttonStyles } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/feedback';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { ago } from '@/format';
import { m } from '@/paraglide/messages.js';
import { CommandList } from '@/screens/monitoring/actions/CommandList';
import { SavedCommand } from '@/screens/monitoring/actions/SavedCommand';
import { useCommandLog } from './log';
import { useSavedCommands } from './templates';

export function UnitCommands({ unit, me }: { unit: Unit; me: Me }) {
  // A different unit starts from the first page with every dialog and error closed.
  return <CommandsForUnit key={unit.id} unit={unit} me={me} />;
}

function CommandsForUnit({ unit, me }: { unit: Unit; me: Me }) {
  const { saved, error, reload } = useSavedCommands(unit, me);
  const [picking, setPicking] = useState(false);
  const [asked, setAsked] = useState<CommandTemplate | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const nothingFits = saved?.length === 0;
  const { history, refresh } = useCommandLog(unit, me, {
    title: m.commands_tab_commands(),
    action: can(me, 'unit.control') ? (
      <span className="grid" title={nothingFits ? m.commands_empty_unit_text() : undefined}>
        <Button
          ref={button}
          variant="primary"
          size="sm"
          className="justify-center"
          disabled={!saved?.length}
          onClick={() => setPicking(true)}
        >
          <Send className="size-4" />
          {m.commands_button_send_command()}
        </Button>
      </span>
    ) : undefined,
    empty: nothingFits ? (
      <EmptyState title={m.commands_empty_unit()} text={m.commands_empty_unit_text()} />
    ) : undefined,
  });

  return (
    <div className="flex flex-col gap-3">
      <p className="text-body text-muted-foreground">
        <Dot tone={unit.connected ? 'success' : 'neutral'} className="mr-2 align-middle" />
        {unit.connected
          ? m.commands_text_online()
          : unit.lastSeenAt
            ? m.commands_text_offline({ ago: ago(unit.lastSeenAt) })
            : m.commands_text_never()}
      </p>
      <Problem error={error} />
      {history}
      <Modal
        open={picking}
        onClose={() => {
          setPicking(false);
          requestAnimationFrame(() => button.current?.focus());
        }}
        title={m.commands_button_send_command()}
        hint={unit.name}
      >
        <CommandList
          saved={saved}
          verb={unit.connected ? m.commands_button_send() : m.commands_button_queue()}
          onPick={(template) => {
            setPicking(false);
            setAsked(template);
          }}
        />
        {can(me, 'commands.template.write') ? (
          <div className="mt-2 border-t border-border pt-2">
            <Link to="/settings/templates/commands" className={buttonStyles('ghost')}>
              <Sliders className="size-4" />
              {m.commands_button_manage()}
            </Link>
          </div>
        ) : null}
      </Modal>
      {asked ? (
        <SavedCommand
          unit={unit}
          template={asked}
          from={button.current}
          // One refused because it was changed meanwhile is read again, so the next try sends it as
          // it is.
          onRun={() => {
            refresh();
            reload();
          }}
          onClose={() => setAsked(null)}
        />
      ) : null}
    </div>
  );
}
