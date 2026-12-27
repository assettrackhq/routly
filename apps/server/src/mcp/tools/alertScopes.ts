import type { Alert } from '@routly/contract';
import { hasAlertDriverScope } from '../../domain/alerts/index.js';
import { agentMay, type Caller, isAgent } from '../caller.js';

/// Personal driver scopes stay out of an agent's saved answers.
export const privateDrivers = <T extends Pick<Alert, 'units'>>(alert: T): T => {
  if (!hasAlertDriverScope(alert.units)) return alert;
  const { driverIds: _drivers, driverGroupIds: _groups, ...units } = alert.units;
  return { ...alert, units };
};

/// Addresses require alerts.write within an agent's approved access. The console assistant never
/// receives them, even when the signed-in person is an owner. Read-only grants use the same tools
/// as write grants, so the person's role alone cannot disclose these destinations.
export const addressed = (caller: Caller) =>
  isAgent(caller) &&
  agentMay(caller, 'alerts.write') &&
  !caller.person &&
  !(caller.grant && caller.grant.access !== 'write');
