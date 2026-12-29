// What the assistant may put in front of the model and what a person's assistant may call at all.
import { KEY_ACTIONS } from '../access/apikey.js';
import { type Action, can } from '../access/rbac.js';
import type { PersonCaller } from './caller.js';

const ASSISTANT_DENIED = new Set<string>(['audit.read', 'deployment.read', 'users.read']);
export const NOT_FOR_PROVIDER = new Set(
  'list_people get_settings show_player media_resources get_event list_trips list_events get_trip_thread list_commands list_alerts list_saved_reports read_device_log'.split(
    ' ',
  ),
);

/// Writes whose input schema cannot be expressed in the strict OpenAI function schema: the
/// dashboard definition carries a free-form `only` record (`additionalProperties: {}`) that strict
/// mode refuses, and closing it would drop the narrowing keys it exists for. They stay out of the
/// offered catalog rather than making every request invalid.
const OPEN_SCHEMA = new Set<string>(['save_dashboard', 'update_dashboard']);

/// What the assistant may put in front of the person as a change to confirm: a write tool whose
/// action is in KEY_ACTIONS and that the person's role holds. Offering one runs nothing; the
/// write waits for the person's confirmation.
export function assistantProposes(
  tool: { name: string; action: Action | null; writes: boolean },
  person: PersonCaller,
) {
  const action = tool.action;
  return (
    tool.writes &&
    action !== null &&
    KEY_ACTIONS.includes(action) &&
    !NOT_FOR_PROVIDER.has(tool.name) &&
    !OPEN_SCHEMA.has(tool.name) &&
    !ASSISTANT_DENIED.has(action) &&
    can(person.role, action)
  );
}

/// Whether a person's assistant may call a tool at all. A write is allowed only with `confirmed`,
/// which only the confirmation route sets after the person pressed the button.
export function assistantAllowed(
  tool: { name: string; action: Action | null; writes: boolean },
  person: PersonCaller,
  confirmed = false,
) {
  if (tool.writes) return confirmed && assistantProposes(tool, person);
  const action = tool.action;
  return (
    !NOT_FOR_PROVIDER.has(tool.name) &&
    !(action && ASSISTANT_DENIED.has(action)) &&
    (!action || can(person.role, action))
  );
}
