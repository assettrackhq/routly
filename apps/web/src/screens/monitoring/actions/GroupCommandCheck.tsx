// One group check: what each unit would do with the command, split into the three lists.
import type { CommandTemplateCheck, CommandTemplateCheckUnit } from '@routly/contract';
import { Warning } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';
import { queueSaid } from '@/screens/unit/commands/QueueWarning';

function CheckUnit({ one }: { one: CommandTemplateCheckUnit }) {
  const warn = one.removed.length > 0 || one.replaced.length > 0;
  return (
    <li className="grid gap-1 border-b border-border/60 py-2 last:border-b-0">
      <p className="text-body text-foreground">{one.unitName}</p>
      {one.refusal ? <p className="text-label text-danger">{one.refusal}</p> : null}
      {warn ? (
        <Warning className="mt-1">
          {one.removed.length ? <p className="font-medium">{m.commands_dialog_full()}</p> : null}
          {one.removed.map((c) => (
            <p key={c.id}>{m.commands_dialog_dropped(queueSaid(c))}</p>
          ))}
          {one.replaced.map((c) => (
            <p key={c.id}>{m.commands_dialog_replaced(queueSaid(c))}</p>
          ))}
        </Warning>
      ) : null}
    </li>
  );
}

function CheckList({ title, units }: { title: string; units: CommandTemplateCheckUnit[] }) {
  if (!units.length) return null;
  return (
    <section className="grid gap-1">
      <h3 className="text-label font-semibold text-foreground">{title}</h3>
      <ul>
        {units.map((one) => (
          <CheckUnit key={one.unitId} one={one} />
        ))}
      </ul>
    </section>
  );
}

export function GroupCommandCheck({ check }: { check: CommandTemplateCheck }) {
  return (
    <>
      <CheckList title={m.commands_text_receives_now()} units={check.receivesNow} />
      <CheckList title={m.commands_text_queued()} units={check.queued} />
      <CheckList title={m.commands_text_will_not_receive()} units={check.refused} />
    </>
  );
}
