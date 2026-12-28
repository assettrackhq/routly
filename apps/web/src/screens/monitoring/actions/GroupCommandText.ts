// The server's words for a template that moved on under the dialog, said as what to do about it.
import { m } from '@/paraglide/messages.js';

const changedTemplate = 'this template was changed; read its new revision';

export const readable = (text: string) =>
  text === changedTemplate ? m.commands_error_template_changed() : text;
