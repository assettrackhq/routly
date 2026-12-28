// The install's settings answer for screens that read the event type catalog. Typed from the
// generated contract, so a changed field fails type-check rather than drifting silently.
import type { Settings } from './schema';

export const SETTINGS_FIXTURE: Settings = {
  installName: 'Evidence install',
  fleetName: 'Evidence fleet',
  timezone: 'UTC',
  timezoneSet: true,
  retentionDays: 30,
  sharing: { defaultExpiryDays: 7, whoMayShare: ['operator'] },
  openAiChallenge: 'fixture-challenge',
  assistantEnabled: false,
  camera: {
    host: 'camera.fixture.invalid',
    jt808: 6808,
    teltonika: 5027,
    n9m: 9014,
    attachments: 8081,
    video: 8082,
    ftp: 21,
    ftpPassive: '1024-2048',
  },
  mail: { configured: false },
  eventTypes: ['overspeed', 'fatigue', 'phone_use', 'door', 'ignition_on'],
  unitsLocked: false,
  unitsLeft: 10,
};
