// What the console says about a command: its name, its status, what it carried and what came of it.
import type { CommandName, CommandState, UnitCommand } from '@/api';
import type { Meta } from '@/domain/meta';
import { m } from '@/paraglide/messages.js';

export const COMMAND_LABEL: Record<CommandName, () => string> = {
  'device.message': m.commands_term_driver_message,
  'position.request': m.commands_term_position_request,
  reboot: m.commands_term_reboot,
  'config.get': m.commands_term_config_get,
  'config.set': m.commands_term_config_set,
  'output.set': m.commands_term_output_set,
  custom: m.commands_term_custom,
};

export const STATE_META: Record<CommandState, Meta> = {
  queued: { label: m.commands_badge_queued(), tone: 'neutral' },
  sent: { label: m.commands_badge_sending(), tone: 'info' },
  answered: { label: m.commands_badge_delivered(), tone: 'success' },
  failed: { label: m.commands_badge_failed(), tone: 'danger' },
  expired: { label: m.commands_badge_expired(), tone: 'warning' },
  cancelled: { label: m.commands_badge_removed(), tone: 'warning' },
};

/** Still waiting on the device: the list is asked again often while one of these is in it. */
export const isOpen = (c: UnitCommand) => c.state === 'queued' || c.state === 'sent';

/** What a history row says back: the answer if there is one, the failure otherwise. */
export function replyOf(c: UnitCommand): { text: string; failed: boolean } | null {
  const text = c.reply || (c.state === 'cancelled' ? null : c.error);
  if (!text) return null;
  return { text, failed: !c.reply };
}

/** Who took a command out of the queue, or why the queue did. */
export const removalOf = (c: Pick<UnitCommand, 'state' | 'removedBy' | 'error'>): string | null =>
  c.state !== 'cancelled'
    ? null
    : c.removedBy
      ? m.commands_text_by({ name: c.removedBy })
      : c.error;

/** The kind of command and what it carried: "Switch output: Output 1 on". */
export function kindOf(c: Pick<UnitCommand, 'name' | 'properties'>): string {
  const values = carried(c);
  const kind = COMMAND_LABEL[c.name]();
  return values ? m.commands_text_kind({ kind, values }) : kind;
}

/** What people call it: the template it was sent from, or else the kind of command. */
export const nameOf = (c: Pick<UnitCommand, 'name' | 'template'>): string =>
  c.template?.name ?? COMMAND_LABEL[c.name]();

/** A template edited between two sends keeps its name, so the values tell its commands apart. */
export function fullNameOf(c: Pick<UnitCommand, 'name' | 'template' | 'properties'>): string {
  const values = carried(c);
  return values ? m.commands_text_kind({ kind: nameOf(c), values }) : nameOf(c);
}

/** The one line a history row says about what the command carried. */
export function carried(c: Pick<UnitCommand, 'name' | 'properties'>): string {
  const p = c.properties;
  switch (c.name) {
    case 'output.set':
      return p.on
        ? m.commands_text_output_on({ index: String(p.index) })
        : m.commands_text_output_off({ index: String(p.index) });
    case 'config.get':
      return Array.isArray(p.keys) ? p.keys.join(', ') : '';
    case 'config.set':
      return Object.entries((p.values ?? {}) as Record<string, string>)
        .map(([k, v]) => `${k}=${v}`)
        .join(', ');
    case 'custom':
      return String(p.text ?? '');
    default:
      return '';
  }
}
