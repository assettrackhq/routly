import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fixtureUnit } from '@/api/navigation.fixture';
import {
  type TripSettings,
  UNIT_COLORS,
  UNIT_ICONS,
  type Unit,
  type VehicleRow,
} from '@/api/schema';
import {
  applyTripPatch,
  applyUnitAnswer,
  type GeneralDraft,
  generalDraft,
  generalPatch,
  INSTALL_DEFAULT,
  mergeGeneralDraft,
  mergeTripDraft,
  pendingAfterRead,
  settingsDirty,
  tripDirty,
  tripDraft,
  tripDraftAfterPatch,
  tripPatch,
  tripProvenance,
  UNIT_SETTING,
  unitPatchBody,
} from './generalDraft';

const makeUnit = (): Unit => ({
  ...fixtureUnit(1),
  trip: {
    settings: {
      detection: 'speed',
      movingKmh: 5,
      stillSeconds: 60,
      minMovingSeconds: 60,
      shortestSeconds: 300,
      leastKm: 0.1,
      idleShortestSeconds: 300,
      gapMinutes: 30,
    },
    own: ['movingKmh'],
    ignitionSensor: true,
  },
});

const rowOf = (unit: Unit): VehicleRow => ({
  ...unit,
});

describe('unit appearance values', () => {
  it('come from the contract UnitPatch icon and color enums', () => {
    const contract = JSON.parse(
      readFileSync(join(import.meta.dirname, '../../../packages/contract/openapi.json'), 'utf8'),
    ) as {
      components: {
        schemas: {
          UnitPatch: {
            properties: {
              icon: { enum: string[] };
              color: { enum: string[] };
            };
          };
        };
      };
    };
    const properties = contract.components.schemas.UnitPatch.properties;
    expect(UNIT_ICONS).toEqual(properties.icon.enum);
    expect(UNIT_COLORS).toEqual(properties.color.enum);
  });
});

describe('exact top-level unit patch', () => {
  it('sends one changed field and nothing else', () => {
    const unit = makeUnit();
    const draft = { ...generalDraft(unit), name: 'New name' };
    expect(unitPatchBody(unit, draft, tripDraft(unit))).toEqual({
      body: { name: 'New name' },
      error: null,
    });
  });

  it('sends several changed fields without the unchanged ones', () => {
    const unit = makeUnit();
    const draft: GeneralDraft = {
      ...generalDraft(unit),
      name: 'New name',
      plate: 'NEW-1',
      vin: 'NEWVIN',
      model: 'New model',
      ident: 'new-ident',
      icon: 'truck',
      color: 'red',
      protocol: 'teltonika',
    };
    expect(generalPatch(unit, draft)).toEqual({
      name: 'New name',
      plate: 'NEW-1',
      vin: 'NEWVIN',
      model: 'New model',
      ident: 'new-ident',
      icon: 'truck',
      color: 'red',
      protocol: 'teltonika',
    });
    expect(unitPatchBody(unit, draft, tripDraft(unit))).toEqual({
      body: {
        name: 'New name',
        plate: 'NEW-1',
        vin: 'NEWVIN',
        model: 'New model',
        ident: 'new-ident',
        icon: 'truck',
        color: 'red',
        protocol: 'teltonika',
      },
      error: null,
    });
  });

  it('sends {} and is not dirty when nothing changed', () => {
    const unit = makeUnit();
    const general = generalDraft(unit);
    const trip = tripDraft(unit);
    expect(generalPatch(unit, general)).toEqual({});
    expect(unitPatchBody(unit, general, trip)).toEqual({ body: {}, error: null });
    expect(settingsDirty(unit, general, trip)).toBe(false);
  });

  it('trims typed text and does not send a whitespace-only change', () => {
    const unit = makeUnit();
    const draft = { ...generalDraft(unit), name: ` ${unit.name} ` };
    expect(generalPatch(unit, draft)).toEqual({});
  });

  it('refuses a blank or whitespace name without emitting it or any other change', () => {
    const unit = makeUnit();
    for (const name of ['', '   ']) {
      const draft = { ...generalDraft(unit), name, plate: 'NEW-1' };
      expect(generalPatch(unit, draft)).toEqual({ plate: 'NEW-1' });
      expect(unitPatchBody(unit, draft, tripDraft(unit))).toEqual({
        body: {},
        error: "Enter the unit's name.",
      });
      expect(settingsDirty(unit, draft, tripDraft(unit))).toBe(true);
    }
  });
});

describe('trip patch, clearing and provenance', () => {
  it('sends only changed trip keys and sends null for a cleared value', () => {
    const unit = makeUnit();
    const draft = tripDraft(unit);
    draft.values.movingKmh = '7';
    draft.values.gapMinutes = '';
    expect(tripPatch(unit, draft)).toEqual({
      trip: { movingKmh: 7, gapMinutes: null },
      error: null,
    });
  });

  it('omits detection when the unit has no ignition sensor, whatever the draft says', () => {
    const unit = makeUnit();
    unit.trip.ignitionSensor = false;
    const draft = tripDraft(unit);
    draft.detection = 'ignition';
    expect(tripPatch(unit, draft)).toEqual({ trip: {}, error: null });
    expect(settingsDirty(unit, generalDraft(unit), draft)).toBe(false);
  });

  it('keeps an ignition detection change when the unit has the sensor', () => {
    const unit = makeUnit();
    const draft = tripDraft(unit);
    draft.detection = 'ignition';
    expect(tripPatch(unit, draft)).toEqual({
      trip: { detection: 'ignition' },
      error: null,
    });
  });

  it('refuses an unparseable number locally without sending other trip changes', () => {
    const unit = makeUnit();
    const draft = tripDraft(unit);
    draft.values.movingKmh = '7';
    draft.values.gapMinutes = 'soon';
    expect(tripPatch(unit, draft)).toEqual({
      trip: {},
      error: 'Gap minutes must be a number.',
    });
    expect(unitPatchBody(unit, { ...generalDraft(unit), name: 'New' }, draft)).toEqual({
      body: {},
      error: 'Gap minutes must be a number.',
    });
  });

  it('marks own values as unit settings and others as install defaults', () => {
    const unit = makeUnit();
    expect(tripProvenance(unit, 'movingKmh')).toBe(UNIT_SETTING);
    expect(tripProvenance(unit, 'gapMinutes')).toBe(INSTALL_DEFAULT);
  });

  it('clearing drops the own mark and a fresh server read restores the install value', () => {
    const unit = makeUnit();
    unit.trip.settings.movingKmh = 9;
    const cleared = applyTripPatch(unit.trip, { movingKmh: null });
    expect(cleared.own).not.toContain('movingKmh');
    expect(cleared.settings.movingKmh).toBe(9);
    const fresh: Unit = {
      ...unit,
      trip: { ...unit.trip, settings: { ...unit.trip.settings, movingKmh: 5 }, own: [] },
    };
    expect(tripDraft(fresh).values.movingKmh).toBe('5');
    expect(tripProvenance(fresh, 'movingKmh')).toBe(INSTALL_DEFAULT);
  });

  it('a new value adds its own mark and keeps other own marks in contract order', () => {
    const unit = makeUnit();
    const updated = applyTripPatch(unit.trip, { gapMinutes: 45, movingKmh: null });
    expect(updated.settings.gapMinutes).toBe(45);
    expect(updated.own).toEqual(['gapMinutes']);
  });
});

describe('accepted server answer', () => {
  it('consumes the exact vehicle row answer and leaves unrelated unit data intact', () => {
    const unit = makeUnit();
    const answer = {
      ...rowOf(unit),
      name: 'Server name',
      plate: 'SERVER',
      icon: 'truck' as const,
      cameraChannels: null,
      position: { ...rowOf(unit).position, latitude: 0 },
    };
    const next = applyUnitAnswer(unit, answer, { name: 'Server name', trip: { movingKmh: 7 } });
    expect(next.name).toBe('Server name');
    expect(next.plate).toBe(unit.plate);
    expect(next.icon).toBe(unit.icon);
    expect(next.position).toEqual(unit.position);
    expect(next.cameraChannels).toBe(unit.cameraChannels);
    expect(next.status).toBe(unit.status);
    expect(next.trip.settings.movingKmh).toBe(7);
    expect(next.trip.own).toContain('movingKmh');
  });

  it('removes camera channels when an accepted protocol change makes a unit a tracker', () => {
    const unit = makeUnit();
    unit.protocol = 'jt808';
    unit.expectedProtocol = 'jt808';
    unit.cameraChannels = 2;
    unit.channels = [
      { name: 'Channel 1', on: true },
      { name: 'Channel 2', on: true },
    ];
    const answer = {
      ...rowOf(unit),
      protocol: 'n9m' as const,
      expectedProtocol: 'n9m' as const,
      ident: 'DERIVED-DEVICE',
      cameraChannels: null,
      channels: [],
    };
    const next = applyUnitAnswer(unit, answer, { protocol: 'n9m' });
    expect(next.expectedProtocol).toBe('n9m');
    expect(next.protocol).toBe('jt808');
    expect(next.ident).toBe('DERIVED-DEVICE');
    expect(next.cameraChannels).toBeNull();
    expect(next.channels).toEqual([]);
    expect(settingsDirty(next, generalDraft(next), tripDraft(next))).toBe(false);
  });

  it('accepts generated camera channels when a protocol change makes a tracker a camera', () => {
    const unit = makeUnit();
    unit.protocol = 'n9m';
    unit.expectedProtocol = 'n9m';
    unit.cameraChannels = null;
    unit.channels = [];
    const channels = [
      { name: 'Channel 1', on: true },
      { name: 'Channel 2', on: false },
    ];
    const answer = {
      ...rowOf(unit),
      protocol: 'n9m' as const,
      expectedProtocol: 'jt808' as const,
      cameraChannels: 2,
      channels,
    };
    const next = applyUnitAnswer(unit, answer, { protocol: 'jt808' });
    expect(next.expectedProtocol).toBe('jt808');
    expect(next.protocol).toBe('n9m');
    expect(next.cameraChannels).toBe(2);
    expect(next.channels).toEqual(channels);
    expect(next.channels).not.toBe(unit.channels);
  });

  it('blanks accepted clears immediately without counting them as unsaved changes', () => {
    const unit = makeUnit();
    unit.trip.settings.movingKmh = 9;
    unit.trip.own = ['detection', 'movingKmh'];
    const patch = { detection: null, movingKmh: null };
    const next = applyUnitAnswer(unit, rowOf(unit), { trip: patch });
    const draft = tripDraftAfterPatch(next, patch);
    expect(draft.detection).toBeNull();
    expect(draft.values.movingKmh).toBe('');
    const pending = new Set<keyof TripSettings>(['detection', 'movingKmh']);
    expect(settingsDirty(next, generalDraft(next), draft, pending)).toBe(false);
    expect(tripDirty(next, draft)).toBe(true);
    const afterOtherSave = tripDraftAfterPatch(next, {}, pending);
    expect(afterOtherSave.detection).toBeNull();
    expect(afterOtherSave.values.movingKmh).toBe('');
  });

  it('omits an accepted clear from a later patch while its reload is pending', () => {
    const unit = makeUnit();
    unit.trip.settings.movingKmh = 9;
    const accepted = new Set<keyof TripSettings>(['detection', 'movingKmh']);
    const draft = tripDraft(unit);
    draft.detection = null;
    draft.values.movingKmh = '';
    draft.values.gapMinutes = '45';
    expect(unitPatchBody(unit, { ...generalDraft(unit), plate: 'NEW' }, draft, accepted)).toEqual({
      body: { plate: 'NEW', trip: { gapMinutes: 45 } },
      error: null,
    });
  });

  it('fills accepted clears from the fresh read while keeping another dirty trip field', () => {
    const unit = makeUnit();
    unit.trip.settings.movingKmh = 9;
    const patch = { movingKmh: null };
    const next = applyUnitAnswer(unit, rowOf(unit), { trip: patch });
    const held = tripDraftAfterPatch(next, patch);
    held.values.gapMinutes = '45';
    const fresh: Unit = {
      ...unit,
      trip: { ...unit.trip, settings: { ...unit.trip.settings, movingKmh: 5 }, own: [] },
    };
    const merged = mergeTripDraft(next, held, fresh, new Set(['movingKmh']));
    expect(merged.values.movingKmh).toBe('5');
    expect(merged.values.gapMinutes).toBe('45');
  });

  it('sends the same own numeric value again after an accepted clear and keeps its own mark', () => {
    const unit = makeUnit();
    unit.trip.settings.movingKmh = 9;
    unit.trip.own = ['movingKmh'];
    const patch = { movingKmh: null };
    const cleared = applyUnitAnswer(unit, rowOf(unit), { trip: patch });
    const pending = new Set<keyof TripSettings>(['movingKmh']);
    const draft = tripDraftAfterPatch(cleared, patch, pending);
    expect(draft.values.movingKmh).toBe('');
    expect(settingsDirty(cleared, generalDraft(cleared), draft, pending)).toBe(false);

    draft.values.movingKmh = '9';
    expect(settingsDirty(cleared, generalDraft(cleared), draft, pending)).toBe(true);
    expect(unitPatchBody(cleared, generalDraft(cleared), draft, pending)).toEqual({
      body: { trip: { movingKmh: 9 } },
      error: null,
    });

    const accepted = applyUnitAnswer(cleared, rowOf(cleared), { trip: { movingKmh: 9 } });
    expect(accepted.trip.settings.movingKmh).toBe(9);
    expect(accepted.trip.own).toContain('movingKmh');
    const afterAnswer = tripDraftAfterPatch(accepted, { movingKmh: 9 }, pending);
    expect(afterAnswer.values.movingKmh).toBe('9');
    expect(unitPatchBody(accepted, generalDraft(accepted), afterAnswer)).toEqual({
      body: {},
      error: null,
    });
  });

  it('keeps an accepted clear suppressed when the field is edited back to blank', () => {
    const unit = makeUnit();
    unit.trip.settings.movingKmh = 9;
    unit.trip.own = ['movingKmh'];
    const patch = { movingKmh: null };
    const cleared = applyUnitAnswer(unit, rowOf(unit), { trip: patch });
    const pending = new Set<keyof TripSettings>(['movingKmh']);
    const draft = tripDraftAfterPatch(cleared, patch, pending);
    draft.values.movingKmh = '9';
    draft.values.movingKmh = '';
    expect(settingsDirty(cleared, generalDraft(cleared), draft, pending)).toBe(false);
    expect(unitPatchBody(cleared, generalDraft(cleared), draft, pending)).toEqual({
      body: {},
      error: null,
    });
    draft.values.gapMinutes = '45';
    expect(unitPatchBody(cleared, generalDraft(cleared), draft, pending)).toEqual({
      body: { trip: { gapMinutes: 45 } },
      error: null,
    });
  });

  it('sends and keeps the same own detection after an accepted clear when fresh install differs', () => {
    const unit = makeUnit();
    unit.trip.settings.detection = 'speed';
    unit.trip.own = ['detection'];
    const patch = { detection: null };
    const cleared = applyUnitAnswer(unit, rowOf(unit), { trip: patch });
    const pending = new Set<keyof TripSettings>(['detection']);
    const held = tripDraftAfterPatch(cleared, patch, pending);
    expect(held.detection).toBeNull();
    expect(settingsDirty(cleared, generalDraft(cleared), held, pending)).toBe(false);

    held.detection = 'speed';
    expect(settingsDirty(cleared, generalDraft(cleared), held, pending)).toBe(true);
    expect(unitPatchBody(cleared, generalDraft(cleared), held, pending)).toEqual({
      body: { trip: { detection: 'speed' } },
      error: null,
    });

    const fresh: Unit = {
      ...unit,
      trip: {
        ...unit.trip,
        settings: { ...unit.trip.settings, detection: 'ignition' },
        own: [],
      },
    };
    const merged = mergeTripDraft(cleared, held, fresh, pending);
    expect(merged.detection).toBe('speed');
    expect(unitPatchBody(fresh, generalDraft(fresh), merged)).toEqual({
      body: { trip: { detection: 'speed' } },
      error: null,
    });
  });

  it('keeps a re-entered own numeric value pending when the fresh install equals it', () => {
    const unit = makeUnit();
    unit.trip.settings.movingKmh = 9;
    unit.trip.own = ['movingKmh'];
    const patch = { movingKmh: null };
    const cleared = applyUnitAnswer(unit, rowOf(unit), { trip: patch });
    const pending = new Set<keyof TripSettings>(['movingKmh']);
    const held = tripDraftAfterPatch(cleared, patch, pending);
    held.values.movingKmh = '9';
    const fresh: Unit = {
      ...unit,
      trip: {
        ...unit.trip,
        settings: { ...unit.trip.settings, movingKmh: 9 },
        own: [],
      },
    };
    const remaining = pendingAfterRead(pending, held);
    expect(remaining.has('movingKmh')).toBe(true);
    const merged = mergeTripDraft(cleared, held, fresh, pending);
    expect(merged.values.movingKmh).toBe('9');
    expect(settingsDirty(fresh, generalDraft(fresh), merged, remaining)).toBe(true);
    expect(unitPatchBody(fresh, generalDraft(fresh), merged, remaining)).toEqual({
      body: { trip: { movingKmh: 9 } },
      error: null,
    });

    const accepted = applyUnitAnswer(fresh, rowOf(fresh), { trip: { movingKmh: 9 } });
    remaining.delete('movingKmh');
    expect(remaining.size).toBe(0);
    const afterAnswer = tripDraftAfterPatch(accepted, { movingKmh: 9 }, remaining);
    expect(afterAnswer.values.movingKmh).toBe('9');
    expect(accepted.trip.own).toContain('movingKmh');
    expect(settingsDirty(accepted, generalDraft(accepted), afterAnswer)).toBe(false);
    expect(unitPatchBody(accepted, generalDraft(accepted), afterAnswer)).toEqual({
      body: {},
      error: null,
    });
  });

  it('keeps a re-entered own detection pending when the fresh install equals it', () => {
    const unit = makeUnit();
    unit.trip.settings.detection = 'ignition';
    unit.trip.own = ['detection'];
    const patch = { detection: null };
    const cleared = applyUnitAnswer(unit, rowOf(unit), { trip: patch });
    const pending = new Set<keyof TripSettings>(['detection']);
    const held = tripDraftAfterPatch(cleared, patch, pending);
    held.detection = 'speed';
    const fresh: Unit = {
      ...unit,
      trip: {
        ...unit.trip,
        settings: { ...unit.trip.settings, detection: 'speed' },
        own: [],
      },
    };
    const remaining = pendingAfterRead(pending, held);
    expect(remaining.has('detection')).toBe(true);
    const merged = mergeTripDraft(cleared, held, fresh, pending);
    expect(merged.detection).toBe('speed');
    expect(settingsDirty(fresh, generalDraft(fresh), merged, remaining)).toBe(true);
    expect(unitPatchBody(fresh, generalDraft(fresh), merged, remaining)).toEqual({
      body: { trip: { detection: 'speed' } },
      error: null,
    });

    const accepted = applyUnitAnswer(fresh, rowOf(fresh), { trip: { detection: 'speed' } });
    remaining.delete('detection');
    expect(remaining.size).toBe(0);
    const afterAnswer = tripDraftAfterPatch(accepted, { detection: 'speed' }, remaining);
    expect(afterAnswer.detection).toBe('speed');
    expect(accepted.trip.own).toContain('detection');
    expect(settingsDirty(accepted, generalDraft(accepted), afterAnswer)).toBe(false);
    expect(unitPatchBody(accepted, generalDraft(accepted), afterAnswer)).toEqual({
      body: {},
      error: null,
    });
  });

  it('resolves a still-blank accepted clear while an explicit post-clear value stays pending', () => {
    const unit = makeUnit();
    unit.trip.settings.movingKmh = 9;
    unit.trip.settings.gapMinutes = 45;
    unit.trip.own = ['movingKmh'];
    const patch = { movingKmh: null, gapMinutes: null };
    const cleared = applyUnitAnswer(unit, rowOf(unit), { trip: patch });
    const pending = new Set<keyof TripSettings>(['movingKmh', 'gapMinutes']);
    const held = tripDraftAfterPatch(cleared, patch, pending);
    held.values.movingKmh = '9';
    const fresh: Unit = {
      ...unit,
      trip: {
        ...unit.trip,
        settings: { ...unit.trip.settings, movingKmh: 9, gapMinutes: 30 },
        own: [],
      },
    };
    const remaining = pendingAfterRead(pending, held);
    expect([...remaining]).toEqual(['movingKmh']);
    const merged = mergeTripDraft(cleared, held, fresh, pending);
    expect(merged.values.movingKmh).toBe('9');
    expect(merged.values.gapMinutes).toBe('30');
    expect(settingsDirty(fresh, generalDraft(fresh), merged, remaining)).toBe(true);
    expect(unitPatchBody(fresh, generalDraft(fresh), merged, remaining)).toEqual({
      body: { trip: { movingKmh: 9 } },
      error: null,
    });
  });

  it('keeps the re-entered own numeric value across a fresh Unit read before save', () => {
    const unit = makeUnit();
    unit.trip.settings.movingKmh = 9;
    unit.trip.own = ['movingKmh'];
    const patch = { movingKmh: null };
    const cleared = applyUnitAnswer(unit, rowOf(unit), { trip: patch });
    const pending = new Set<keyof TripSettings>(['movingKmh']);
    const held = tripDraftAfterPatch(cleared, patch, pending);
    held.values.movingKmh = '9';
    const fresh: Unit = {
      ...unit,
      trip: {
        ...unit.trip,
        settings: { ...unit.trip.settings, movingKmh: 5 },
        own: [],
      },
    };
    const merged = mergeTripDraft(cleared, held, fresh, pending);
    expect(merged.values.movingKmh).toBe('9');
    expect(settingsDirty(fresh, generalDraft(fresh), merged)).toBe(true);
    expect(unitPatchBody(fresh, generalDraft(fresh), merged)).toEqual({
      body: { trip: { movingKmh: 9 } },
      error: null,
    });
  });

  it('still fills an untouched accepted clear from the fresh default', () => {
    const unit = makeUnit();
    unit.trip.settings.movingKmh = 9;
    unit.trip.own = ['movingKmh'];
    const patch = { movingKmh: null };
    const cleared = applyUnitAnswer(unit, rowOf(unit), { trip: patch });
    const pending = new Set<keyof TripSettings>(['movingKmh']);
    const held = tripDraftAfterPatch(cleared, patch, pending);
    const fresh: Unit = {
      ...unit,
      trip: {
        ...unit.trip,
        settings: { ...unit.trip.settings, movingKmh: 5 },
        own: [],
      },
    };
    const merged = mergeTripDraft(cleared, held, fresh, pending);
    expect(merged.values.movingKmh).toBe('5');
    expect(settingsDirty(fresh, generalDraft(fresh), merged)).toBe(false);
  });

  it('drops a pending numeric clear when the fresh unit carries a newer own override', () => {
    const unit = makeUnit();
    unit.trip.settings.movingKmh = 9;
    unit.trip.own = ['movingKmh'];
    const patch = { movingKmh: null };
    const cleared = applyUnitAnswer(unit, rowOf(unit), { trip: patch });
    const pending = new Set<keyof TripSettings>(['movingKmh']);
    const held = tripDraftAfterPatch(cleared, patch, pending);
    held.values.movingKmh = '9';
    const fresh: Unit = {
      ...unit,
      trip: {
        ...unit.trip,
        settings: { ...unit.trip.settings, movingKmh: 11 },
        own: ['movingKmh'],
      },
    };
    const remaining = pendingAfterRead(pending, held, fresh);
    expect(remaining.has('movingKmh')).toBe(false);
    const merged = mergeTripDraft(cleared, held, fresh, pending);
    expect(merged.values.movingKmh).toBe('9');
    merged.values.movingKmh = '';
    expect(settingsDirty(fresh, generalDraft(fresh), merged, remaining)).toBe(true);
    expect(unitPatchBody(fresh, generalDraft(fresh), merged, remaining)).toEqual({
      body: { trip: { movingKmh: null } },
      error: null,
    });
  });

  it('drops a pending detection clear when the fresh unit carries a newer own override', () => {
    const unit = makeUnit();
    unit.trip.settings.detection = 'ignition';
    unit.trip.own = ['detection'];
    const patch = { detection: null };
    const cleared = applyUnitAnswer(unit, rowOf(unit), { trip: patch });
    const pending = new Set<keyof TripSettings>(['detection']);
    const held = tripDraftAfterPatch(cleared, patch, pending);
    held.detection = 'ignition';
    const fresh: Unit = {
      ...unit,
      trip: {
        ...unit.trip,
        settings: { ...unit.trip.settings, detection: 'speed' },
        own: ['detection'],
      },
    };
    const remaining = pendingAfterRead(pending, held, fresh);
    expect(remaining.has('detection')).toBe(false);
    const merged = mergeTripDraft(cleared, held, fresh, pending);
    expect(merged.detection).toBe('ignition');
    merged.detection = null;
    expect(settingsDirty(fresh, generalDraft(fresh), merged, remaining)).toBe(true);
    expect(unitPatchBody(fresh, generalDraft(fresh), merged, remaining)).toEqual({
      body: { trip: { detection: null } },
      error: null,
    });
  });

  it('keeps a dirty general field and accepted server values from the fresh read', () => {
    const unit = makeUnit();
    const previous = applyUnitAnswer(
      unit,
      { ...rowOf(unit), name: 'Accepted name' },
      { name: 'Accepted name' },
    );
    const held = { ...generalDraft(previous), plate: 'Dirty plate' };
    const fresh: Unit = {
      ...previous,
      name: 'Accepted name',
      plate: unit.plate,
      vin: 'FRESHVIN',
    };
    const merged = mergeGeneralDraft(previous, held, fresh);
    expect(merged.name).toBe('Accepted name');
    expect(merged.plate).toBe('Dirty plate');
    expect(merged.vin).toBe('FRESHVIN');
  });
});
