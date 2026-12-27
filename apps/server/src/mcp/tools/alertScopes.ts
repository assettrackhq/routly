import type { Alert } from '@routly/contract';
import { hasAlertDriverScope } from '../../domain/alerts/index.js';
import { agentMay, type Caller, isAgent } from '../caller.js';

/// Personal driver scopes stay out of a key's saved answers.
export const privateDrivers = <T extends Pick<Alert, 'units'>>(alert: T): T => {
  if (!hasAlertDriverScope(alert.units)) return alert;
  const { driverIds: _drivers, driverGroupIds: _groups, ...units } = alert.units;
  return { ...alert, units };
};

/// Outside addresses and webhook URLs belong to whoever may change alerts: a key whose own set
/// holds `alerts.write` within its role, or an app whose grant was approved for write as well as
/// held by a person whose role may change alerts. A read-only grant is refused writes by the
/// guard, yet its alert reads are the same tools and the person's role alone would hand it every
/// destination the alert carries.
export const addressed = (caller: Caller) =>
  isAgent(caller) &&
  agentMay(caller, 'alerts.write') &&
  !(caller.grant && caller.grant.access !== 'write');
