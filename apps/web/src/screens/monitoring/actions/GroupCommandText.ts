// The group window's short words for what the server says at length.
import type { DeviceProtocol } from '@routly/contract';
import { TEMPLATE_REVISION_CONFLICT } from '@routly/contract/plain';
import { m } from '@/paraglide/messages.js';

/** A unit of another device type than the command is for; null when that is not what stops it. */
export function deviceReason(spoken: DeviceProtocol | null, needed: DeviceProtocol): string | null {
  if (spoken === null) return m.commands_text_reason_unknown();
  return spoken === needed ? null : m.commands_text_reason_device();
}

const changedTemplate = 'this template was changed; read its new revision';

/** What to say when a template moved on under the dialog. The refusal's code decides; only an
 *  answer with no code, from a server that predates it, falls back to the old wording. */
export const readable = (text: string, code?: string) =>
  code === TEMPLATE_REVISION_CONFLICT || (code === undefined && text === changedTemplate)
    ? m.commands_error_template_changed()
    : text;
