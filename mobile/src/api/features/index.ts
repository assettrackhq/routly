// One reply per feature screen, tried in order before the navigation fixture. A reply answers
// only the paths its screen reads and returns null for everything else.
import type { FixtureReply } from '../fixtures';
import { tripSensorsReply } from './tripSensors';

export const FEATURE_REPLIES: readonly FixtureReply[] = [tripSensorsReply];
