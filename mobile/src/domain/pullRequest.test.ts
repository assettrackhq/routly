import { describe, expect, it } from 'vitest';
import {
  defaultPullDraft,
  type PullDraft,
  pullProgress,
  pullRequestBody,
  pullStateDetail,
  pullWindow,
} from './pullRequest';

const zone = 'Europe/Berlin';
const draft = (over: Partial<PullDraft> = {}): PullDraft => ({
  vehicleId: 'unit-7',
  channels: [2, 1, 2],
  fromDay: '2026-12-24',
  fromClock: '10:00',
  toDay: '2026-12-24',
  toClock: '10:05',
  mode: 'now',
  quality: 'hd',
  cardNote: '',
  ...over,
});
const limits = { longestMinutes: 5, zone, cardNoteAllowed: false };

describe('SD pull request body', () => {
  it('sends one exact body with all six fields and only real channels', () => {
    const checked = pullRequestBody(draft(), limits);
    expect(checked).toEqual({
      error: null,
      body: {
        vehicleId: 'unit-7',
        channels: [1, 2],
        from: '2026-12-24T09:00:00.000Z',
        to: '2026-12-24T09:05:00.000Z',
        mode: 'now',
        quality: 'hd',
      },
    });
  });

  it('adds the card note only when card.write allows it and a note was typed', () => {
    const note = draft({ cardNote: '  Check the tail lift  ' });
    expect(pullRequestBody(note, limits).body).not.toHaveProperty('card');
    expect(pullRequestBody(note, { ...limits, cardNoteAllowed: true }).body?.card).toEqual({
      at: '2026-12-24T09:00:00.000Z',
      note: 'Check the tail lift',
    });
    expect(pullRequestBody(draft(), { ...limits, cardNoteAllowed: true }).body).not.toHaveProperty(
      'card',
    );
  });

  it('refuses a missing unit, missing channels, impossible local times and reversed periods', () => {
    expect(pullRequestBody(draft({ vehicleId: '' }), limits).error).toBe('Choose a unit.');
    expect(pullRequestBody(draft({ channels: [] }), limits).error).toBe(
      'Choose one or more channels.',
    );
    expect(pullRequestBody(draft({ fromDay: '2026-02-30' }), limits).error).toContain(
      'real local day',
    );
    expect(pullRequestBody(draft({ fromClock: '24:00' }), limits).error).toContain(
      'real local day',
    );
    expect(pullRequestBody(draft({ toClock: '09:59', toDay: '2026-12-24' }), limits).error).toBe(
      'The period must end after it starts.',
    );
    expect(pullRequestBody(draft({ toDay: '2026-12-24', toClock: '10:06' }), limits).error).toBe(
      'At most 5 minutes in one pull.',
    );
  });

  it('uses the reader limits for the maximum, not a hard-coded duration', () => {
    const long = draft({ toClock: '12:00' });
    expect(pullRequestBody(long, { ...limits, longestMinutes: 120 }).error).toBeNull();
    expect(pullRequestBody(long, { ...limits, longestMinutes: 119 }).error).toBe(
      'At most 119 minutes in one pull.',
    );
  });

  it('measures a period in elapsed time across a spring-forward clock change', () => {
    // Berlin skips 02:00 to 03:00: 01:55 to 03:05 is 70 minutes on the wall, 10 elapsed.
    const spring = draft({
      fromDay: '2026-03-29',
      fromClock: '01:55',
      toDay: '2026-03-29',
      toClock: '03:05',
    });
    const checked = pullRequestBody(spring, { ...limits, longestMinutes: 15 });
    expect(checked).toEqual({
      error: null,
      body: expect.objectContaining({
        from: '2026-03-29T00:55:00.000Z',
        to: '2026-03-29T01:05:00.000Z',
      }),
    });
    expect(pullWindow(spring, zone)).toEqual({
      fromMs: Date.parse('2026-03-29T00:55:00.000Z'),
      toMs: Date.parse('2026-03-29T01:05:00.000Z'),
    });
  });

  it('measures a period in elapsed time across a fall-back clock change', () => {
    // Berlin repeats 02:00 to 03:00: 02:55 (first, summer) to 03:05 (winter) is 10 minutes on the
    // wall and 70 elapsed, so the server would refuse the longer window and so does the form.
    const autumn = draft({
      fromDay: '2026-10-25',
      fromClock: '02:55',
      toDay: '2026-10-25',
      toClock: '03:05',
    });
    expect(pullRequestBody(autumn, { ...limits, longestMinutes: 60 }).error).toBe(
      'At most 60 minutes in one pull.',
    );
    expect(pullRequestBody(autumn, { ...limits, longestMinutes: 70 }).body).toEqual(
      expect.objectContaining({
        from: '2026-10-25T00:55:00.000Z',
        to: '2026-10-25T02:05:00.000Z',
      }),
    );
  });

  it('refuses a wall time the clocks skip instead of silently moving it', () => {
    const skipped = draft({
      fromDay: '2026-03-29',
      fromClock: '02:30',
      toDay: '2026-03-29',
      toClock: '03:00',
    });
    expect(pullRequestBody(skipped, { ...limits, longestMinutes: 60 }).error).toContain(
      'clock change does not exist',
    );
  });

  it('keeps the same local window distinct in another zone', () => {
    const spring = draft({
      fromDay: '2026-03-29',
      fromClock: '01:55',
      toDay: '2026-03-29',
      toClock: '03:05',
    });
    expect(pullRequestBody(spring, { ...limits, longestMinutes: 70, zone: 'UTC' }).body).toEqual(
      expect.objectContaining({
        from: '2026-03-29T01:55:00.000Z',
        to: '2026-03-29T03:05:00.000Z',
      }),
    );
  });
});

describe('SD pull draft defaults', () => {
  it('ends on the current minute and spans no longer than the limit allows', () => {
    const now = new Date('2026-06-16T08:30:45.000Z');
    expect(defaultPullDraft(now, zone, 2)).toEqual({
      vehicleId: '',
      channels: [],
      fromDay: '2026-06-16',
      fromClock: '10:28',
      toDay: '2026-06-16',
      toClock: '10:30',
      mode: 'when_online',
      quality: 'sd',
      cardNote: '',
    });
    expect(defaultPullDraft(now, zone, 60).fromClock).toBe('10:25');
  });
});

describe('SD pull queue explanations', () => {
  const facts = {
    status: 'queued' as const,
    mode: 'now' as const,
    mediaIds: [] as string[],
    error: null,
    attempts: 0,
    progress: 0,
  };

  it('says the server progress as a bounded percentage while running', () => {
    expect(pullProgress(-1)).toBe(0);
    expect(pullProgress(0.42)).toBe(0.42);
    expect(pullProgress(2)).toBe(1);
    expect(pullProgress(Number.NaN)).toBe(0);
    expect(pullStateDetail({ ...facts, status: 'running', progress: 0.42 })).toContain('42%');
  });

  it('shows error and attempts for a failed pull and media presence for a done one', () => {
    expect(
      pullStateDetail({
        ...facts,
        status: 'failed',
        error: 'the camera never sent it',
        attempts: 3,
      }),
    ).toBe('Failed after 3 attempts: the camera never sent it');
    expect(pullStateDetail({ ...facts, status: 'failed', attempts: 1 })).toBe(
      'Failed after 1 attempt.',
    );
    expect(pullStateDetail({ ...facts, status: 'done', mediaIds: ['m1'] })).toContain(
      '1 file is in the library',
    );
    expect(pullStateDetail({ ...facts, status: 'done', mediaIds: [] })).toBe(
      'Pulled, but no stored media is attached yet.',
    );
  });

  it('gives every state its own explanation', () => {
    const details = (
      Object.keys({ ...facts, status: 'queued' }) &&
      (['queued', 'waiting', 'running', 'done', 'failed'] as const)
    ).map((status) => pullStateDetail({ ...facts, status }));
    expect(new Set(details).size).toBe(details.length);
    expect(details.every((text) => text.length > 0)).toBe(true);
  });
});
