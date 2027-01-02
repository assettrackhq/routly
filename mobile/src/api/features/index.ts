// One reply per feature screen, tried in order before the navigation fixture. A reply answers
// only the exact paths and methods its screen uses (writes included) and returns null otherwise.
import type { FixtureReply } from '../fixtures';
import { commandHistoryReply } from './commandHistory';
import { dashboardsReply } from './dashboards';
import { findSearchReply } from './findSearch';
import { rawTelemetryReply } from './rawTelemetry';
import { sensorHistoryReply } from './sensorHistory';
import { tripSensorsReply } from './tripSensors';
import { unitViewsReply } from './unitViews';

export const FEATURE_REPLIES: readonly FixtureReply[] = [
  findSearchReply,
  commandHistoryReply,
  dashboardsReply,
  rawTelemetryReply,
  sensorHistoryReply,
  tripSensorsReply,
  unitViewsReply,
];
