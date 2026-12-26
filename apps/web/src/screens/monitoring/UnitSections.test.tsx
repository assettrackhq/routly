// Which lines a poll or a change of units draws again: each draws its unit's vehicle once a render.
import { act } from 'react';
import TestRenderer from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Sensor, Unit } from '@/api';
import { share } from '@/api/share';
import { adoptMeasurement, forgetMeasurement } from '@/app/measurement';
import { unit } from '@/mock/fixtures/units';

const drawn = vi.hoisted(() => [] as string[]);
vi.mock('@/components/domain/vehicle-icon', () => ({
  UnitVehicle: (props: { unit: Unit }) => {
    drawn.push(props.unit.id);
    return null;
  },
}));

import { chosenChips } from './badges';
import { UnitSections } from './UnitSections';

const speed = { key: 's', label: 'Speed', value: '100 km/h', raw: 100, unit: 'km/h', state: null };
const readings = new Map([['v2', [{ ...speed, at: '2026-01-01T00:00:00Z' } as Sensor]]]);
const UNITS = ['v1', 'v2', 'v3'].map((id) => unit(id, `Van ${id}`, id, 'offline', {}));
const chips = chosenChips(['sensor:speed'], []);
const scroller = { current: null };
/** As a poll draws it: the handlers and the lines' settings are new each time. */
const list = (units: Unit[]) => (
  <UnitSections
    units={units}
    skipEmpty={false}
    finding={false}
    chosen={null}
    onPick={() => {}}
    lines={{ chips, readings, error: null, onSensor: () => {} }}
    scroller={scroller}
  />
);

let tree: TestRenderer.ReactTestRenderer;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  act(() => {
    tree = TestRenderer.create(list(UNITS));
  });
  drawn.length = 0;
});
afterEach(() => {
  act(() => tree.unmount());
  vi.unstubAllGlobals();
});

it('draws no line again for an unchanged poll, and only its own for a changed unit', () => {
  const next = structuredClone(UNITS);
  act(() => tree.update(list(share(UNITS, next))));
  expect(drawn).toEqual([]);
  next[1]!.name = 'Renamed';
  act(() => tree.update(list(share(UNITS, next))));
  expect(drawn).toEqual(['v2']);
});

it('turns a reading into the units just picked, on a line nothing else changed', () => {
  const badges = (title: string) => tree.root.findAllByProps({ title });
  expect(badges('speed: 100 km/h')).toHaveLength(1);
  act(() => adoptMeasurement({ speed: 'mph', distance: 'mi', volume: 'gal', temperature: 'f' }));
  expect(badges('speed: 62.1 mph')).toHaveLength(1);
  act(forgetMeasurement);
});
