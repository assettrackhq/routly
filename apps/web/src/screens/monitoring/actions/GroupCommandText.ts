// What to say when a template moved on under the dialog. The refusal's code decides; only an
// answer with no code, from a server that predates it, falls back to the old wording.
import { TEMPLATE_REVISION_CONFLICT } from '@routly/contract/plain';
import { m } from '@/paraglide/messages.js';

const changedTemplate = 'this template was changed; read its new revision';

export const readable = (text: string, code?: string) =>
  code === TEMPLATE_REVISION_CONFLICT || (code === undefined && text === changedTemplate)
    ? m.commands_error_template_changed()
    : text;
