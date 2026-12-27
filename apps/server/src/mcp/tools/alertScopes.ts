import type { Alert } from '@routly/contract';
import { hasAlertDriverScope } from '../../domain/alerts/index.js';
import { agentMay, type Caller, isAgent } from '../caller.js';

/// Personal driver scopes stay out of a key's saved answers.
export const privateDrivers = <T extends Pick<Alert, 'units'>>(alert: T): T => {
  if (!hasAlertDriverScope(alert.units)) return alert;
  const { driverIds: _drivers, driverGroupIds: _groups, ...units } = alert.units;
  return { ...alert, units };
};

export const addressed = (caller: Caller) => isAgent(caller) && agentMay(caller, 'alerts.write');
