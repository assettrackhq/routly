import * as shared from '@routly/shared';
import * as engine from 'fleet-telematics-engine';
import { expect, it } from 'vitest';

// The web app cannot import the engine, so @routly/shared keeps its own copy.
it('keeps the engine sensor catalogue identical to the shared one', () => {
  expect(engine.SENSOR_GROUPS).toEqual(shared.SENSOR_GROUPS);
  expect(engine.SENSOR_TYPES).toEqual(shared.SENSOR_TYPES);
  expect(engine.CHANNEL_TYPES).toEqual(shared.CHANNEL_TYPES);
  expect(engine.CHANNEL_NAMES).toEqual(shared.CHANNEL_NAMES);
});
