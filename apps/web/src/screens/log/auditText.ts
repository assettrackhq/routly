import type { AuditEntry } from '@/api';
import type { Tone } from '@/components/ui/tone';
import { m } from '@/paraglide/messages.js';
import { COMMANDS, commandDetail, commandOf } from './auditCommands';
import { type Names, placeHref, placeLabel, templateHref, unnamed } from './auditPlaces';
import type { AuditRow } from './auditRuns';

const ACTIONS: Record<string, string> = {
  'assistant.ask': m.settings_text_audit_assistant_question(),
  'assistant.confirm': m.settings_text_audit_assistant_confirm(),
  'assistant.connect': m.settings_text_audit_assistant_connect(),
  'assistant.disconnect': m.settings_text_audit_assistant_disconnect(),
  'assistant.handoff': m.settings_text_audit_assistant_handoff(),
  'assistant.propose': m.settings_text_audit_assistant_propose(),
  'assistant.read': m.settings_text_audit_assistant_read(),
  'assistant.refuse': m.settings_text_audit_assistant_refuse(),
  'assistant.refused': m.settings_text_audit_assistant_question_refused(),
  'auth.sign-in': m.settings_text_audit_auth_sign_in(),
  'auth.sign-out': m.settings_text_audit_auth_sign_out(),
  'card.open': m.settings_text_audit_card_open(),
  'card.write': m.settings_text_audit_card_write(),
  'commands.template.run': m.settings_text_audit_commands_template_run(),
  'commands.template.write': m.settings_text_audit_commands_template_write(),
  'dashboard.open': m.labels_select_audit_shared_screen_read(),
  'dashboard.refused': m.settings_text_audit_dashboard_refused(),
  'dashboard.share': m.labels_select_audit_screen_shared(),
  'dashboard.share.revoke': m.settings_text_audit_dashboard_share_revoke(),
  'driver-groups.create': m.settings_text_audit_driver_groups_create(),
  'driver-groups.delete': m.settings_text_audit_driver_groups_delete(),
  'driver-groups.update': m.settings_text_audit_driver_groups_update(),
  'driver-groups.restore': m.settings_text_audit_driver_groups_restore(),
  'drivers.assign': m.settings_text_audit_drivers_assign(),
  'drivers.assignment.delete': m.settings_text_audit_drivers_assignment_delete(),
  'drivers.assignment.update': m.settings_text_audit_drivers_assignment_update(),
  'drivers.create': m.settings_text_audit_drivers_create(),
  'drivers.erase': m.settings_text_audit_drivers_erase(),
  'drivers.ident.add': m.settings_text_audit_drivers_ident_add(),
  'drivers.ident.end': m.settings_text_audit_drivers_ident_end(),
  'driver-groups.message': m.settings_text_audit_driver_groups_message(),
  'drivers.message': m.settings_text_audit_drivers_message(),
  'drivers.open': m.settings_text_audit_drivers_open(),
  'drivers.update': m.settings_text_audit_drivers_update(),
  'keys.approve': m.settings_text_audit_keys_approve(),
  'keys.deny': m.settings_text_audit_keys_deny(),
  'keys.mint': m.settings_text_audit_keys_mint(),
  'keys.restrict': m.settings_text_audit_keys_restrict(),
  'keys.revoke': m.settings_text_audit_keys_revoke(),
  'live.record': m.labels_term_live_recording(),
  'live.watch': m.labels_select_audit_live_watched(),
  'media.delete': m.labels_select_audit_clip_deleted(),
  'media.download': m.labels_select_audit_clip_downloaded(),
  'media.event': m.settings_text_audit_media_event(),
  'media.hold': m.settings_text_audit_media_hold(),
  'media.name': m.settings_text_audit_media_name(),
  'media.package': m.settings_text_audit_media_package(),
  'media.release': m.settings_text_audit_media_release(),
  'media.share': m.labels_select_audit_clip_shared(),
  'media.share.revoke': m.settings_text_audit_media_share_revoke(),
  'oauth.allow': m.settings_text_audit_oauth_allow(),
  'oauth.deny': m.settings_text_audit_oauth_deny(),
  'oauth.revoke': m.settings_text_audit_oauth_revoke(),
  'organization.delete': m.settings_text_audit_organization_delete(),
  'organization.restore': m.settings_text_audit_organization_restore(),
  'media.view': m.settings_text_audit_media_view(),
  'report.schedule.retry': m.reports_text_schedule_audit_retry(),
  'report.schedule.run': m.reports_text_schedule_audit_run(),
  'report.schedule.zone': m.reports_text_schedule_audit_zone(),
  'report.save': m.settings_text_audit_report_save(),
  'sd.remove': m.settings_text_audit_sd_remove(),
  'sd.request': m.labels_select_audit_footage_pulled(),
  'sd.retry': m.settings_text_audit_sd_retry(),
  'sensors.write': m.settings_text_audit_sensors_write(),
  'settings.write': m.labels_select_audit_settings_changed(),
  'share.open': m.settings_text_audit_share_open(),
  'share.refused': m.settings_text_audit_share_refused(),
  'trip.comment': m.settings_text_audit_trip_comment(),
  'trip.note': m.settings_text_audit_trip_note(),
  'unit-groups.create': m.settings_text_audit_unit_groups_create(),
  'unit-groups.delete': m.settings_text_audit_unit_groups_delete(),
  'unit-groups.update': m.settings_text_audit_unit_groups_update(),
  'unit-views.write': m.settings_text_audit_unit_views_write(),
  'users.appearance': m.settings_text_audit_users_appearance(),
  'users.email': m.settings_text_audit_users_email(),
  'users.email.request': m.settings_text_audit_users_email_request(),
  'users.invite': m.settings_text_audit_users_invite(),
  'users.invite.relink': m.settings_text_audit_users_invite_relink(),
  'users.join': m.settings_text_audit_users_join(),
  'users.measurement': m.settings_text_audit_users_measurement(),
  'users.notifying': m.settings_text_audit_users_notifying(),
  'users.passkey.add': m.settings_text_audit_users_passkey_add(),
  'users.passkey.remove': m.settings_text_audit_users_passkey_remove(),
  'users.password': m.settings_text_audit_users_password(),
  'users.password.reset': m.settings_text_audit_users_password_reset(),
  'users.twofactor.off': m.settings_text_audit_users_twofactor_off(),
  'users.twofactor.on': m.settings_text_audit_users_twofactor_on(),
  'zone-groups.create': m.settings_text_audit_zone_groups_create(),
  'zone-groups.delete': m.settings_text_audit_zone_groups_delete(),
  'zone-groups.update': m.settings_text_audit_zone_groups_update(),
  'tacho.assign': m.settings_text_audit_tacho_assign(),
  'tacho.compliance': m.settings_text_audit_tacho_compliance(),
  'tacho.export': m.settings_text_audit_tacho_export(),
  'tacho.open': m.settings_text_audit_tacho_open(),
  'tacho.original': m.settings_text_audit_tacho_original(),
  'tacho.sync.link': m.settings_text_audit_tacho_sync_link(),
  'tacho.sync.run': m.settings_text_audit_tacho_sync_run(),
  'tacho.sync.unlink': m.settings_text_audit_tacho_sync_unlink(),
  'tacho.track': m.settings_text_audit_tacho_track(),
  'tacho.untrack': m.settings_text_audit_tacho_untrack(),
  'tacho.upload': m.settings_text_audit_tacho_upload(),
  'alerts.create': m.settings_text_audit_alerts_create(),
  'alerts.delete': m.settings_text_audit_alerts_delete(),
  'alerts.replace': m.settings_text_audit_alerts_replace(),
  'time.alert.create': m.timealerts_text_audit_create(),
  'time.alert.replace': m.timealerts_text_audit_replace(),
  'time.alert.retry': m.timealerts_text_audit_retry(),
  'time.alert.dispatch': m.timealerts_text_audit_dispatch(),
  'layout.delete': m.settings_text_audit_layout_delete(),
  'layout.save': m.settings_text_audit_layout_save(),
  'trash.restore': m.settings_text_audit_trash_restore(),
  'trash.drop': m.settings_text_audit_trash_drop(),
  'video.watch': m.settings_text_audit_video_watch(),
  'push.subscribe': m.settings_text_audit_push_subscribe(),
  'push.unsubscribe': m.settings_text_audit_push_unsubscribe(),
  'unit.command': m.settings_text_audit_unit_command(),
  'unit.command.cancel': m.settings_text_audit_unit_command_cancel(),
  'unit.command.dropped': m.settings_text_audit_unit_command_dropped(),
  'users.invite.withdraw': m.settings_text_audit_users_invite_withdraw(),
  'users.remove': m.settings_text_audit_users_remove(),
  'users.update': m.settings_text_audit_users_update(),
  'webhooks.reveal': m.settings_text_audit_webhooks_reveal(),
  'webhooks.roll': m.settings_text_audit_webhooks_roll(),
  'zones.create': m.settings_text_audit_zones_create(),
  'zones.delete': m.settings_text_audit_zones_delete(),
  'zones.replace': m.settings_text_audit_zones_replace(),
};

/** What an action's target is, by the family the action belongs to. */
const KINDS: Record<string, string> = {
  alerts: m.settings_term_alert_rule(),
  layout: m.common_term_layout(),
  push: m.common_term_person(),
  unit: m.common_term_unit(),
  webhooks: m.settings_term_webhook(),
  zones: m.settings_term_zone(),
  time: m.timealerts_nav_title(),
  card: m.common_term_event(),
  dashboard: m.settings_term_screen(),
  'driver-groups': m.driverGroups_tab_groups(),
  drivers: m.common_term_driver(),
  keys: m.settings_term_key(),
  oauth: m.settings_term_connected_app(),
  live: m.common_term_unit(),
  media: m.common_term_clip(),
  report: m.common_term_report(),
  sd: m.common_term_unit(),
  sensors: m.common_term_unit(),
  tacho: m.settings_term_tacho_file(),
  share: m.common_term_link(),
  trip: m.common_term_trip(),
  'unit-groups': m.settings_term_group(),
  'unit-views': m.settings_term_unit_view(),
  users: m.common_term_person(),
  'zone-groups': m.settings_term_zone_group(),
};

/// An agent's read names an event or a unit; the tool's own name says which.
const agentKind = (action: string) =>
  /event/.test(action) ? m.common_term_event() : m.common_term_unit();

const sentence = (text: string) => {
  const spaced = text.replace(/[._-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
};

const AGENT = 'agent.';

export function actionLabel(action: string): string {
  if (action === AGENT) return m.settings_text_audit_agent_reads();
  if (action === COMMANDS) return m.commands_tab_commands();
  if (action.startsWith(AGENT)) return m.settings_text_audit_agent_read({ tool: action.slice(6) });
  return ACTIONS[action] ?? sentence(action);
}

/** What this row did, where its detail says more than its action. */
export const entryLabel = (entry: AuditRow): string =>
  commandOf(entry)?.label ?? actionLabel(entry.action);

/** Every action the page has words for, by its words, for the filter; all commands before them. */
export const KNOWN_ACTIONS = [
  { value: COMMANDS, label: actionLabel(COMMANDS) },
  ...[
    ...Object.entries(ACTIONS).map(([value, label]) => ({ value, label })),
    { value: AGENT, label: m.settings_text_audit_agent_reads() },
  ].sort((a, b) => a.label.localeCompare(b.label)),
];

/** Something was lost or a stranger was turned away. */
const DANGER = new Set([
  'alerts.delete',
  'dashboard.refused',
  'driver-groups.delete',
  'drivers.assignment.delete',
  'drivers.erase',
  'media.delete',
  'sd.remove',
  'share.refused',
  'unit-groups.delete',
  'users.remove',
  'users.twofactor.off',
  'zone-groups.delete',
  'zones.delete',
]);

/** Footage left the building, or who may do what changed. */
const WARNING = new Set([
  'dashboard.share',
  'dashboard.share.revoke',
  'keys.approve',
  'keys.mint',
  'keys.restrict',
  'keys.revoke',
  'media.download',
  'media.package',
  'media.release',
  'media.share',
  'media.share.revoke',
  'oauth.allow',
  'oauth.revoke',
  'settings.write',
  'users.email',
  'users.invite',
  'users.passkey.add',
  'users.passkey.remove',
  'users.password.reset',
  'users.update',
  'webhooks.reveal',
  'webhooks.roll',
]);

export const IMPORTANT_ACTIONS = [...DANGER, ...WARNING];

export function actionTone(action: string): Tone {
  return DANGER.has(action) ? 'danger' : WARNING.has(action) ? 'warning' : 'neutral';
}

/** The target's name when something here knows it, else its kind and the start of its id. */
export function targetLabel(entry: AuditRow, names: Names): string {
  const { target, action } = entry;
  if (!target) return '—';
  const place = placeLabel(entry, names) ?? commandOf(entry)?.template?.name;
  if (place) return place;
  if (target === 'settings') return m.settings_text_install_settings();
  const found = names.units.get(target) ?? names.groups.get(target) ?? names.people.get(target);
  if (found) return found;
  // A connection's target is the client URL or the grant id, and the app's name is beside it.
  const named = parseDetail(entry.detail).find(
    ([key]) => key === 'Name' || (key === 'App' && action.startsWith('oauth.')),
  );
  if (named) return named[1];
  const kind = action.startsWith(AGENT)
    ? agentKind(action)
    : (KINDS[action.split('.')[0] ?? ''] ?? m.settings_term_item());
  return unnamed(kind, target);
}

const SKIPPED = new Set(['keyId', 'cursor', 'limit']);

const show = (value: unknown): string =>
  Array.isArray(value)
    ? value.map(show).join(', ')
    : typeof value === 'object' && value !== null
      ? JSON.stringify(value)
      : typeof value === 'boolean'
        ? value
          ? m.common_badge_yes()
          : m.common_badge_no()
        : String(value);

/** The detail JSON as label and value pairs; anything that is not an object is shown whole, under no label. */
export function parseDetail(detail: string | null): [string, string][] {
  if (!detail) return [];
  try {
    const parsed: unknown = JSON.parse(detail);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
      return [['', show(parsed)]];
    return Object.entries(parsed)
      .filter(([key]) => !SKIPPED.has(key))
      .map(([key, value]) => [sentence(key), show(value)]);
  } catch {
    return [['', detail]];
  }
}

/** What the row holds besides who, when and where: a command in words, anything else as written. */
export function detailOf(entry: AuditRow): [string, string][] {
  const command = commandOf(entry);
  return command ? commandDetail(command) : parseDetail(entry.detail);
}

const unitHref = (target: string, unitIds: Map<string, string>) => {
  const unit = unitIds.get(target);
  return unit ? `/units/${encodeURIComponent(unit)}` : null;
};

const PAGES: Record<string, string> = {
  alerts: '/settings/templates/alerts',
  drivers: '/objects/drivers',
  'driver-groups': '/objects/drivers/groups',
  keys: '/settings/access',
  'unit-groups': '/objects/units/groups',
  users: '/settings/users',
  'zone-groups': '/objects/zones/groups',
  zones: '/objects/zones',
};

/** Where a row's target lives in the console, or null when it has no page of its own. */
export function targetHref(
  entry: AuditRow,
  unitIds: Map<string, string>,
  names: Names,
): string | null {
  const { target, action } = entry;
  if (!target || target === 'settings') return null;
  const command = commandOf(entry);
  if (command?.place) return placeHref(entry, names);
  if (command?.template) return templateHref(entry);
  const id = encodeURIComponent(target);
  if (action.startsWith(AGENT))
    return unitHref(target, unitIds) ?? (/event/.test(action) ? `/events/${id}` : null);
  const family = action.split('.')[0] ?? '';
  // `media.event` names the event an upload was filed under, not a clip.
  if (action === 'media.event' || family === 'card') return `/events/${id}`;
  if (family === 'media') return action === 'media.delete' ? null : `/video/library?open=${id}`;
  if (family === 'dashboard') return `/dashboards/${id}`;
  if (family === 'driver-groups') return `/objects/drivers/groups?group=${id}`;
  if (action === 'report.save') return reportHref(entry, id);
  if (family === 'live' || family === 'sd' || family === 'unit') return unitHref(target, unitIds);
  return PAGES[family] ?? null;
}

/** `report.save` is written for reports and dashboards alike; the detail says which and what. */
function reportHref(entry: AuditEntry, id: string): string | null {
  const detail = new Map(parseDetail(entry.detail));
  if (detail.get('Report') === 'deleted' || detail.get('Dashboard') === 'deleted') return null;
  return detail.has('Dashboard') ? `/dashboards/${id}` : `/reports/${id}`;
}
