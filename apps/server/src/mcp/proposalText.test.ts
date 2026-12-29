import type { AssistantProposalTarget } from '@routly/contract';
import { expect, it } from 'vitest';
import { proposalSummary } from './proposalText.js';

it('caps a group summary whose arguments add no change preview', () => {
  const targets: AssistantProposalTarget[] = Array.from({ length: 45 }, (_, index) => ({
    kind: 'unit',
    id: `unit-${index}`,
    name: `Long named unit number ${index} of the yard`,
  }));
  const summary = proposalSummary('Make or change a unit group', targets, {
    groupId: 'grp-1',
    unitIds: targets.map((one) => one.id),
  });
  expect(summary.length).toBeLessThanOrEqual(320);
  expect(summary.endsWith('…')).toBe(true);
});

it('sanitizes nested keys in the change preview', () => {
  const summary = proposalSummary('Update a unit', [], {
    trip: { 'moving\u202e': 12, 'least\u0007': 3 },
  });
  expect(summary).toContain('trip.moving: 12');
  expect(summary).toContain('trip.least: 3');
  expect(summary).not.toMatch(/[\p{Cc}\p{Cf}]/u);
});

it('shows explicit empty strings and arrays in the preview', () => {
  const sharing = proposalSummary('Change the settings', [], {
    sharing: { defaultExpiryDays: 7, whoMayShare: [] },
  });
  expect(sharing).toContain('whoMayShare: []');
  const plate = proposalSummary('Update a unit', [], { plate: '' });
  expect(plate).toContain('plate: ""');
  const absent = proposalSummary('Update a unit', [], { name: 'Van' });
  expect(absent).not.toContain('plate');
});
