// The group window's short words for what the server says at length.
import type { CommandTemplate, GroupCommandTemplate } from '@routly/contract';
import { TEMPLATE_REVISION_CONFLICT } from '@routly/contract/plain';
import { m } from '@/paraglide/messages.js';

/** What a custom command carries is its raw text; every other command is known by its name. */
export const rawCommandText = (
  template: Pick<CommandTemplate, 'command' | 'properties'>,
): string =>
  template.command === 'custom' && typeof template.properties?.text === 'string'
    ? template.properties.text
    : '';

/** The title a command is known by in the group window and its menu. */
export const commandTitle = (
  template: Pick<GroupCommandTemplate, 'command' | 'name' | 'properties' | 'mixed'>,
): string => (template.mixed ? template.name : rawCommandText(template) || template.name);

const changedTemplate = 'this template was changed; read its new revision';

/** What to say when a template moved on under the dialog. The refusal's code decides; only an
 *  answer with no code, from a server that predates it, falls back to the old wording. */
export const readable = (text: string, code?: string) =>
  code === TEMPLATE_REVISION_CONFLICT || (code === undefined && text === changedTemplate)
    ? m.commands_error_template_changed()
    : text;
