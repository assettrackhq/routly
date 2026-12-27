// The unit's commands: the saved ones that fit it, each asked about before it is sent, then what was
// sent.

import type { CommandTemplate } from '@routly/contract';
import { useState } from 'react';
import type { Me, Unit } from '@/api';
import { FlatHost } from '@/components/layout/ContentContext';
import { Card, CardHead } from '@/components/ui/card';
import { m } from '@/paraglide/messages.js';
import { useCommandLog } from '@/screens/unit/commands/log';
import { useSavedCommands } from '@/screens/unit/commands/templates';
import { CommandList } from '../actions/CommandList';
import { SavedCommand } from '../actions/SavedCommand';

export function CommandsModule({ unit, me }: { unit: Unit; me: Me }) {
  const { saved, error, reload } = useSavedCommands(unit, me);
  const { history, refresh } = useCommandLog(unit, me, { title: m.commands_panel_history() });
  const [asked, setAsked] = useState<{ template: CommandTemplate; from: HTMLElement } | null>(null);
  // One refused because it was changed meanwhile is read again, so the next try sends it as it is.
  const ran = () => {
    refresh();
    reload();
  };
  return (
    <FlatHost.Provider value>
      <div className="grid gap-5 px-4 py-3">
        <Card>
          <CardHead title={m.commands_panel_send()} />
          <CommandList
            saved={saved}
            error={error}
            verb={unit.connected ? m.commands_button_send() : m.commands_button_queue()}
            onPick={(template, from) => setAsked({ template, from })}
          />
        </Card>
        <div className="min-w-0">{history}</div>
      </div>
      {asked ? (
        <SavedCommand {...asked} unit={unit} onRun={ran} onClose={() => setAsked(null)} />
      ) : null}
    </FlatHost.Provider>
  );
}
