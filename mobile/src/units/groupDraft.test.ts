import { describe, expect, it } from 'vitest';
import { groupPatch, sameMembers, unitMatches } from './groupDraft';

const original = { name: 'Northern fleet', unitIds: ['u1', 'u2'] };

describe('unit group drafts', () => {
  it('sends the full member list only when membership really changed', () => {
    expect(sameMembers(original.unitIds, ['u2', 'u1'])).toBe(true);
    expect(groupPatch(original, { name: original.name, unitIds: ['u2', 'u1'] })).toEqual({
      patch: null,
      error: null,
    });
    expect(groupPatch(original, { name: original.name, unitIds: ['u2', 'u3'] }).patch).toEqual({
      unitIds: ['u2', 'u3'],
    });
    expect(groupPatch(original, { name: original.name, unitIds: [] }).patch).toEqual({
      unitIds: [],
    });
  });

  it('trims a rename and can send it together with membership', () => {
    expect(groupPatch(original, { name: '  North  ', unitIds: ['u1'] }).patch).toEqual({
      name: 'North',
      unitIds: ['u1'],
    });
    expect(groupPatch(original, { ...original, name: ' ' })).toEqual({
      patch: null,
      error: 'Enter a group name.',
    });
  });

  it('searches names, idents, plates and models without case sensitivity', () => {
    const unit = { name: 'Северный', ident: '007', plate: 'AB123', model: 'Volvo FH' };
    expect(unitMatches(unit, 'сев')).toBe(true);
    expect(unitMatches(unit, 'ab1')).toBe(true);
    expect(unitMatches(unit, 'volvo')).toBe(true);
    expect(unitMatches(unit, 'missing')).toBe(false);
  });
});
