import {
  type CommandState,
  type DriverMessageResult,
  driverMessageHistory,
} from '@routly/contract';
import { m } from '@/paraglide/messages.js';

type Result = Pick<DriverMessageResult, 'driverId' | 'outcome' | 'error' | 'delivery'>;
type Outcome = DriverMessageResult['outcome'];
export type DriverDelivery = Result & { key: string };

/** Repeated assignment paths in old audit payloads name one command only once. */
export function driverDeliveries(detail: string | null): DriverDelivery[] {
  const parsed = driverMessageHistory.safeParse(parse(detail));
  if (!parsed.success) return [];
  const unique = new Map<string, DriverDelivery>();
  for (const result of parsed.data.results) {
    const key = result.delivery?.commandId ?? result.driverId;
    if (!unique.has(key)) unique.set(key, { ...result, key });
  }
  return [...unique.values()];
}

const parse = (detail: string | null): unknown => {
  try {
    return detail ? JSON.parse(detail) : null;
  } catch {
    return null;
  }
};

function outcomeLabel(outcome: Outcome): string | null {
  switch (outcome) {
    case 'unknown':
      return m.parts_badge_unknown();
    case 'left':
      return m.objects_badge_driver_left();
    case 'erased':
      return m.objects_badge_driver_erased();
    case 'no_assignment':
      return m.settings_badge_driver_delivery_no_assignment();
    case 'unsupported':
      return m.settings_badge_driver_delivery_unsupported();
    case 'send_failed':
      return m.settings_badge_driver_delivery_failed();
    default:
      return null;
  }
}

export function deliveryFailed(
  state: CommandState | null,
  error: string | null,
  outcome?: Outcome,
): boolean {
  if (state === null) return error !== null || outcome === 'send_failed';
  return ['failed', 'expired', 'cancelled'].includes(state);
}

export function deliveryLabel(
  state: CommandState | null,
  error: string | null,
  outcome?: Outcome,
): string {
  if (state === null) {
    if (error) return m.settings_badge_driver_delivery_failed();
    const leftOut = outcome ? outcomeLabel(outcome) : null;
    return leftOut ?? m.settings_badge_driver_delivery_awaiting();
  }
  return {
    queued: m.settings_badge_driver_delivery_awaiting(),
    sent: m.settings_badge_driver_delivery_accepted(),
    answered: m.settings_badge_driver_delivery_replied(),
    failed: m.settings_badge_driver_delivery_failed(),
    expired: m.settings_badge_driver_delivery_failed(),
    cancelled: m.settings_badge_driver_delivery_failed(),
  }[state];
}
